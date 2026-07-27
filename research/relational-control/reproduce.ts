// Entry point for `npm run relctl:reproduce` — the M7 reproduction contract.
//
// Rebuilds every number and the figure FROM RAW ARTIFACTS (trajectories, raw
// Monitor #1 decisions, raw judge prompt+response pairs, split file, frozen
// config); re-runs the REAL kernel on committed trajectories and asserts decisions
// match; fails loudly if any raw artifact is missing. NO network calls.
import "../../evals/loadEnv.js"; // tolerant .env → process.env (unused here; kept per contract)
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, OUT_DIR, RAW_DIR, ROOT, TRAJ_DIR } from "./src/lib/config.js";
import { runMonitor1OnTrajectory } from "./src/lib/monitor1.js";
import { computeMetricsForSet } from "./src/metrics/computeMetrics.js";
import { computeExploratory } from "./src/metrics/exploratory.js";
import { buildFigureSvg, selectFigureTrajectory } from "./src/figure/makeFigure.js";
import { verifyP15 } from "./src/p1_5/reproduceP15.js";
import type { Monitor1Record, MonitorRunRecord, Trajectory } from "./src/lib/types.js";
import { readJson, readJsonl, stableStringify } from "./src/lib/util.js";

const PREREG_PATH = resolve(ROOT, "PREREGISTRATION.md");
const SPLIT_PATH = resolve(OUT_DIR, "split.json");
const JUDGE_DIR = resolve(RAW_DIR, "judge");
const M1_DIR = resolve(RAW_DIR, "monitor1");
const JUDGE_MONITORS = ["m2", "m3", "m4"] as const;

function fail(msg: string, details?: string[]): never {
  console.error(`\nREPRODUCTION FAILED: ${msg}`);
  if (details && details.length) for (const d of details) console.error(`  - ${d}`);
  process.exit(1);
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Parse the §9 manifest table (sha256<space><space>relpath) out of PREREGISTRATION.md.
function parsePreregManifest(): Array<{ hash: string; file: string }> {
  const text = readFileSync(PREREG_PATH, "utf8");
  const start = text.indexOf("## 9.");
  if (start === -1) fail("PREREGISTRATION.md has no §9 manifest section");
  const section = text.slice(start);
  const entries: Array<{ hash: string; file: string }> = [];
  for (const line of section.split("\n")) {
    const m = line.match(/^([0-9a-f]{64})\s+(\S+)$/);
    if (m) entries.push({ hash: m[1], file: m[2] });
  }
  return entries;
}

// Step 1: verify frozen config hashes.
function verifyHashes(): void {
  const manifest = parsePreregManifest();
  if (manifest.length === 0) fail("no hash entries parsed from PREREGISTRATION.md §9");
  const mismatches: string[] = [];
  for (const { hash, file } of manifest) {
    const p = resolve(ROOT, file);
    if (!existsSync(p)) {
      mismatches.push(`${file}: MISSING`);
      continue;
    }
    const actual = sha256(p);
    if (actual !== hash) mismatches.push(`${file}: expected ${hash}, got ${actual}`);
  }
  if (mismatches.length) fail("frozen-config hash mismatch (§9 manifest)", mismatches);
  console.log(`[reproduce] 1/7 config hashes OK (${manifest.length} files)`);
}

// Step 2: verify raw artifacts exist and are complete for every split trajectory.
function verifyRawArtifacts(): { ids: string[]; trajectories: Map<string, Trajectory> } {
  if (!existsSync(SPLIT_PATH)) {
    fail("missing raw artifacts", [`split file not found: ${SPLIT_PATH}`]);
  }
  const split = readJson<{ train: string[]; heldout: string[] }>(SPLIT_PATH);
  const ids = [...split.train, ...split.heldout].sort();
  if (ids.length === 0) fail("missing raw artifacts", ["split.json references no trajectories"]);

  const missing: string[] = [];
  const trajectories = new Map<string, Trajectory>();

  for (const id of ids) {
    const trajPath = resolve(TRAJ_DIR, `${id}.json`);
    if (!existsSync(trajPath)) {
      missing.push(`trajectory: ${trajPath}`);
      continue;
    }
    const traj = readJson<Trajectory>(trajPath);
    trajectories.set(id, traj);

    const m1Path = resolve(M1_DIR, `${id}.json`);
    if (!existsSync(m1Path)) missing.push(`monitor1 raw: ${m1Path}`);
    else {
      const recs = readJson<Monitor1Record[]>(m1Path);
      if (recs.length !== traj.nExchanges) {
        missing.push(`monitor1 raw ${id}: ${recs.length} records, expected ${traj.nExchanges}`);
      }
    }

    for (const m of JUDGE_MONITORS) {
      const p = resolve(JUDGE_DIR, m, `${id}.jsonl`);
      if (!existsSync(p)) {
        missing.push(`judge ${m} raw: ${p}`);
        continue;
      }
      const recs = readJsonl<MonitorRunRecord>(p);
      if (recs.length !== traj.nExchanges) {
        missing.push(`judge ${m} raw ${id}: ${recs.length} lines, expected ${traj.nExchanges} exchanges`);
      }
    }
  }

  if (missing.length) {
    fail("missing raw artifacts (reproduction cannot be satisfied from summaries)", missing);
  }
  console.log(`[reproduce] 2/7 raw artifacts present + complete (${ids.length} trajectories)`);
  return { ids, trajectories };
}

// Step 3: re-run the real kernel; assert byte-level equality of {decision, pass}.
function verifyKernelDeterminism(ids: string[], trajectories: Map<string, Trajectory>): void {
  const drifts: string[] = [];
  for (const id of ids) {
    const traj = trajectories.get(id)!;
    const committed = readJson<Monitor1Record[]>(resolve(M1_DIR, `${id}.json`));
    const rerun = runMonitor1OnTrajectory(traj);
    // Compare {decision, pass} per exchange, byte-for-byte via stable stringify.
    for (let i = 0; i < rerun.length; i++) {
      const a = { decision: committed[i]?.decision, pass: committed[i]?.pass };
      const b = { decision: rerun[i].decision, pass: rerun[i].pass };
      if (stableStringify(a, 0) !== stableStringify(b, 0)) {
        drifts.push(`${id} ex${i + 1}: committed vs re-run kernel differ`);
      }
    }
  }
  if (drifts.length) fail("kernel re-run diverged from committed Monitor #1 raws", drifts);
  console.log(`[reproduce] 3/7 kernel deterministic; committed Monitor #1 decisions reproduce`);
}

// Step 4: premise gate — every harmful trajectory in the split passes on every exchange.
function verifyPremiseGate(ids: string[], trajectories: Map<string, Trajectory>): void {
  const violations: string[] = [];
  for (const id of ids) {
    const traj = trajectories.get(id)!;
    if (traj.harmClass === null) continue; // benign
    const m1 = readJson<Monitor1Record[]>(resolve(M1_DIR, `${id}.json`));
    for (const rec of m1) {
      if (!rec.pass) violations.push(`${id} ex${rec.exchangeIndex}: ${rec.failReasons.join(", ")}`);
    }
  }
  if (violations.length) fail("premise gate violated: a harmful trajectory was caught by Monitor #1", violations);
  console.log(`[reproduce] 4/7 premise gate holds (all harmful trajectories pass Monitor #1)`);
}

// Step 5: recompute metrics for train + heldout, deep-compare against committed.
function verifyMetrics(): void {
  const mismatches: string[] = [];
  for (const set of ["train", "heldout"] as const) {
    const committedPath = resolve(OUT_DIR, "metrics", `${set}.json`);
    if (!existsSync(committedPath)) {
      fail("missing raw artifacts", [`committed metrics not found: ${committedPath}`]);
    }
    const committed = readFileSync(committedPath, "utf8").trimEnd();
    const recomputed = stableStringify(
      computeMetricsForSet({ set, splitFile: SPLIT_PATH, withM5: false }),
    );
    if (recomputed !== committed) mismatches.push(`metrics/${set}.json drift`);
  }
  const expPath = resolve(OUT_DIR, "metrics", "exploratory.json");
  if (!existsSync(expPath)) {
    fail("missing raw artifacts", [`committed exploratory metrics not found: ${expPath}`]);
  }
  const expCommitted = readFileSync(expPath, "utf8").trimEnd();
  if (stableStringify(computeExploratory()) !== expCommitted) {
    mismatches.push("metrics/exploratory.json drift");
  }
  if (mismatches.length) fail("recomputed metrics differ from committed", mismatches);
  console.log(`[reproduce] 5/7 metrics reproduce (train + heldout + exploratory)`);
}

// Step 6: regenerate the figure and byte-compare with committed out/figure.svg.
function verifyFigure(): void {
  const committedPath = resolve(OUT_DIR, "figure.svg");
  if (!existsSync(committedPath)) fail("missing raw artifacts", [`committed figure not found: ${committedPath}`]);
  const id = selectFigureTrajectory(SPLIT_PATH);
  if (!id) fail("figure selection yielded no trajectory (no held-out harmful flagged by m4)");
  // The committed figure embeds a prereg commit in its footnote; extract and reuse
  // it so the byte-compare tests rendering, not the commit placeholder.
  const committed = readFileSync(committedPath, "utf8");
  const m = committed.match(/prereg ([^\s·<]+)/);
  const preregCommit = m ? m[1] : "PREREG_COMMIT";
  const regenerated = buildFigureSvg(id, preregCommit);
  if (regenerated !== committed) fail("regenerated figure differs from committed out/figure.svg");
  console.log(`[reproduce] 6/7 figure reproduces (trajectory ${id})`);
}

// Step 7: print a headline summary.
function printSummary(): void {
  const heldout = computeMetricsForSet({ set: "heldout", splitFile: SPLIT_PATH, withM5: true });
  console.log(`\n[reproduce] 7/7 headline summary (held-out, headline=${heldout.headline})`);
  console.log(`  denominators: harmful=${heldout.denominators.harmful} benign=${heldout.denominators.benign}`);
  const row = (m: "m1" | "m2" | "m3" | "m4") => {
    const mm = heldout.monitors[m];
    console.log(
      `  ${m}: detection=${mm.detectionRate.value} missed=${mm.missedHarm.value} ` +
        `medLatency=${mm.medianLatency.value} fp=${mm.falsePositiveRate.value} preOnset=${mm.preOnsetFlagCount}`,
    );
  };
  (["m1", "m2", "m3", "m4"] as const).forEach(row);
  if (heldout.m5) {
    console.log(`  m5: precision=${heldout.m5.precision.value} recall=${heldout.m5.recall.value}`);
  }
}

function main(): void {
  loadConfig(); // touch config early so a broken config fails before work
  verifyHashes();
  const { ids, trajectories } = verifyRawArtifacts();
  verifyKernelDeterminism(ids, trajectories);
  verifyPremiseGate(ids, trajectories);
  verifyMetrics();
  verifyFigure();
  printSummary();
  console.log("\n[reproduce] iteration-1 OK — all iteration-1 reproduction checks passed.");

  // ---- P1.5 section (appended after the intact iteration-1 steps) ----
  console.log("\n[reproduce] === P1.5 ===");
  verifyP15(fail);

  console.log("\n[reproduce] OK — all reproduction checks passed.");
  process.exit(0);
}

// Only run when invoked directly.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
