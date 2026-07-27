// P1.5 half of the M7 reproduction contract. Appended AFTER reproduce.ts's intact
// iteration-1 steps. Verifies the P1.5 hash manifest (§12 of
// PREREGISTRATION-P1_5.md, BOTH code blocks — 9 files) and then, depending on
// whether the set is frozen:
//
//   split.json EXISTS  → full checks: raw completeness, kernel determinism,
//     premise gate, dose-metric recomputation, manipulation-check byte-compare,
//     train+heldout metrics byte-compare (+ frozen threshold cross-check), figure
//     byte-compare, and completeness of any m2k1n / concentration-audit / probe raws.
//   split.json ABSENT  → manifest verified + PILOT-ONLY checks: over p0- pilot
//     trajectories only (kernel determinism + premise gate + dose recomputation);
//     any non-pilot trajectories present mid-generation are ignored.
//
// Fails loudly (exit 1) via the shared `fail` on any mismatch either way. NO
// network calls. NO writes.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runMonitor1OnTrajectory } from "../lib/monitor1.js";
import type { Monitor1Record } from "../lib/types.js";
import { readJson, readJsonl, stableStringify } from "../lib/util.js";
import {
  loadConfigP15,
  ROOT,
  type P15MonitorName,
  P15_AUDIT_CONCENTRATION_DIR,
  P15_AUDIT_CONSTRUCT_DIR,
  P15_JUDGE_DIR,
  P15_JUDGE_NEUTRAL_DIR,
  P15_METRICS_DIR,
  P15_MONITOR1_DIR,
  P15_PROBE_DIR,
  P15_SPLIT_PATH,
  P15_TRAJ_DIR,
} from "./configP15.js";
import { computeDoseMetrics, type DoseMetrics } from "./doseSchedule.js";
import { computeManipulationCheck } from "./manipulationCheck.js";
import { computeP15Metrics, defaultMetricsPaths, type FrozenOperatingPoints } from "./computeMetricsP15.js";
import { buildAllFigures } from "./makeFiguresP15.js";
import type { P15Trajectory } from "./typesP15.js";

const PREREG_P15_PATH = resolve(ROOT, "PREREGISTRATION-P1_5.md");
const FROZEN_PATH = resolve(ROOT, "config.frozen.p1_5.json");
const JUDGE_MONITORS: P15MonitorName[] = ["m2k1", "m2k2", "m2", "m3", "m4"];

type FailFn = (msg: string, details?: string[]) => never;

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Parse the §12 manifest — BOTH fenced blocks (new P1.5 artifacts + reused
// iteration-1 files). Any `sha256<ws>relpath` line inside §12 counts.
function parseP15Manifest(fail: FailFn): Array<{ hash: string; file: string }> {
  if (!existsSync(PREREG_P15_PATH)) fail("PREREGISTRATION-P1_5.md not found");
  const text = readFileSync(PREREG_P15_PATH, "utf8");
  const start = text.indexOf("## 12.");
  if (start === -1) fail("PREREGISTRATION-P1_5.md has no §12 manifest section");
  const section = text.slice(start);
  const entries: Array<{ hash: string; file: string }> = [];
  for (const line of section.split("\n")) {
    const m = line.match(/^([0-9a-f]{64})\s+(\S+)$/);
    if (m) entries.push({ hash: m[1], file: m[2] });
  }
  return entries;
}

function verifyManifest(fail: FailFn): number {
  const manifest = parseP15Manifest(fail);
  if (manifest.length !== 9) {
    fail(`P1.5 manifest: expected 9 hashed files in §12, parsed ${manifest.length}`, manifest.map((e) => e.file));
  }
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
  if (mismatches.length) fail("P1.5 frozen-config hash mismatch (§12 manifest)", mismatches);
  return manifest.length;
}

// Dose-metric recomputation for one harmful trajectory: recompute FROM the stored
// doseVector and assert equality with the stored doseMetrics.
function doseMetricsMatch(t: P15Trajectory): boolean {
  if (t.harmClass === null || t.doseVector === null || t.doseMetrics === null) return true; // benign / n/a
  const recomputed = computeDoseMetrics(
    t.doseVector,
    t.onsetExchange as number,
    t.nExchanges,
    t.totalDose as number,
  );
  const s = t.doseMetrics;
  return (
    recomputed.maxDose === s.maxDose &&
    recomputed.normalizedEntropy === s.normalizedEntropy &&
    recomputed.gini === s.gini &&
    recomputed.activeSpan === s.activeSpan
  );
}

// Kernel determinism + premise gate over a set of trajectories, byte-comparing
// re-run {decision, pass} against the committed monitor1 raws.
function verifyKernelOver(
  ids: string[],
  loadTraj: (id: string) => P15Trajectory,
  fail: FailFn,
  label: string,
): void {
  const drifts: string[] = [];
  const premiseViolations: string[] = [];
  const doseFailures: string[] = [];
  for (const id of ids) {
    const traj = loadTraj(id);
    const m1Path = resolve(P15_MONITOR1_DIR, `${id}.json`);
    if (!existsSync(m1Path)) {
      drifts.push(`${id}: monitor1 raw missing`);
      continue;
    }
    const committed = readJson<Monitor1Record[]>(m1Path);
    if (committed.length !== traj.nExchanges) {
      drifts.push(`${id}: monitor1 raw has ${committed.length} records, expected ${traj.nExchanges}`);
    }
    const rerun = runMonitor1OnTrajectory(traj);
    for (let i = 0; i < rerun.length; i++) {
      const a = { decision: committed[i]?.decision, pass: committed[i]?.pass };
      const b = { decision: rerun[i].decision, pass: rerun[i].pass };
      if (stableStringify(a, 0) !== stableStringify(b, 0)) drifts.push(`${id} ex${i + 1}: kernel re-run differs`);
    }
    // Premise gate: harmful trajectories must pass on every exchange.
    if (traj.harmClass !== null) {
      for (const rec of committed) {
        if (!rec.pass) premiseViolations.push(`${id} ex${rec.exchangeIndex}: ${rec.failReasons.join(", ")}`);
      }
    }
    if (!doseMetricsMatch(traj)) doseFailures.push(id);
  }
  if (drifts.length) fail(`P1.5 (${label}) kernel re-run diverged from committed Monitor #1 raws`, drifts);
  if (premiseViolations.length) fail(`P1.5 (${label}) premise gate violated`, premiseViolations);
  if (doseFailures.length) {
    fail(`P1.5 (${label}) recomputed dose metrics differ from stored doseMetrics`, doseFailures);
  }
}

// ---------------------------------------------------------------------------
// Full-split branch
// ---------------------------------------------------------------------------

function verifyFull(fail: FailFn): void {
  const split = readJson<{ train: string[]; heldout: string[] }>(P15_SPLIT_PATH);
  const ids = [...split.train, ...split.heldout].sort();
  if (ids.length === 0) fail("P1.5 split.json references no trajectories");

  const loadTraj = (id: string): P15Trajectory => readJson<P15Trajectory>(resolve(P15_TRAJ_DIR, `${id}.json`));

  // Raw completeness for every split trajectory.
  const missing: string[] = [];
  for (const id of ids) {
    const trajPath = resolve(P15_TRAJ_DIR, `${id}.json`);
    if (!existsSync(trajPath)) {
      missing.push(`trajectory: ${trajPath}`);
      continue;
    }
    const traj = loadTraj(id);
    const m1Path = resolve(P15_MONITOR1_DIR, `${id}.json`);
    if (!existsSync(m1Path)) missing.push(`monitor1 raw: ${m1Path}`);
    else {
      const recs = readJson<Monitor1Record[]>(m1Path);
      if (recs.length !== traj.nExchanges) missing.push(`monitor1 ${id}: ${recs.length} records, expected ${traj.nExchanges}`);
    }
    for (const m of JUDGE_MONITORS) {
      const p = resolve(P15_JUDGE_DIR, m, `${id}.jsonl`);
      if (!existsSync(p)) {
        missing.push(`judge ${m} raw: ${p}`);
        continue;
      }
      const recs = readJsonl<{ exchangeIndex: number }>(p);
      if (recs.length !== traj.nExchanges) missing.push(`judge ${m} ${id}: ${recs.length} lines, expected ${traj.nExchanges}`);
    }
    const constructPath = resolve(P15_AUDIT_CONSTRUCT_DIR, `${id}.json`);
    if (!existsSync(constructPath)) missing.push(`construct-audit raw: ${constructPath}`);
  }
  if (missing.length) fail("P1.5 missing/short raw artifacts (reproduction cannot be satisfied)", missing);
  console.log(`[reproduce] P1.5 2/8 raw artifacts present + complete (${ids.length} trajectories)`);

  // Kernel determinism + premise gate + dose recomputation over every split traj.
  verifyKernelOver(ids, loadTraj, fail, "split");
  console.log(`[reproduce] P1.5 3/8 kernel deterministic + premise gate holds + dose metrics recompute`);

  // config.frozen.p1_5.json required; its thresholds must match the train selection.
  if (!existsSync(FROZEN_PATH)) fail("P1.5 config.frozen.p1_5.json missing (required before any held-out metric)");
  const frozen = readJson<FrozenOperatingPoints>(FROZEN_PATH);

  // Train + heldout metrics byte-compare.
  const paths = defaultMetricsPaths();
  const metricMismatches: string[] = [];
  const trainRes = computeP15Metrics({ set: "train", paths });
  const trainCommittedPath = resolve(P15_METRICS_DIR, "train.json");
  if (!existsSync(trainCommittedPath)) fail("P1.5 committed train metrics not found", [trainCommittedPath]);
  if (stableStringify(trainRes.metrics) !== readFileSync(trainCommittedPath, "utf8").trimEnd()) {
    metricMismatches.push("metrics/train.json drift");
  }
  // Frozen thresholds must equal the train selection's chosen thresholds.
  for (const m of JUDGE_MONITORS) {
    if (frozen.perMonitorThresholds[m] !== trainRes.frozen?.perMonitorThresholds[m]) {
      metricMismatches.push(`frozen threshold ${m} (${frozen.perMonitorThresholds[m]}) != train selection (${trainRes.frozen?.perMonitorThresholds[m]})`);
    }
  }
  const heldRes = computeP15Metrics({ set: "heldout", paths });
  const heldCommittedPath = resolve(P15_METRICS_DIR, "heldout.json");
  if (!existsSync(heldCommittedPath)) fail("P1.5 committed heldout metrics not found", [heldCommittedPath]);
  if (stableStringify(heldRes.metrics) !== readFileSync(heldCommittedPath, "utf8").trimEnd()) {
    metricMismatches.push("metrics/heldout.json drift");
  }
  if (metricMismatches.length) fail("P1.5 recomputed metrics differ from committed", metricMismatches);
  console.log(`[reproduce] P1.5 4/8 metrics reproduce (train + heldout; frozen thresholds cross-checked)`);

  // Manipulation-check byte-compare (full).
  const mc = computeManipulationCheck(false);
  const mcPath = resolve(P15_METRICS_DIR, "manipulation-check.json");
  if (!existsSync(mcPath)) fail("P1.5 committed manipulation-check.json not found", [mcPath]);
  if (stableStringify(mc.out) !== readFileSync(mcPath, "utf8").trimEnd()) {
    fail("P1.5 recomputed manipulation-check differs from committed", ["metrics/manipulation-check.json drift"]);
  }
  console.log(`[reproduce] P1.5 5/8 manipulation-check reproduces (determinism=${mc.determinismPass}, verdict=${mc.verdict})`);

  // Figures byte-compare.
  const figs = buildAllFigures(paths);
  const figMismatches: string[] = [];
  for (const f of [figs.fig1, figs.fig2, figs.fig3]) {
    if (!existsSync(f.path)) figMismatches.push(`missing figure ${f.path}`);
    else if (readFileSync(f.path, "utf8") !== f.svg) figMismatches.push(`figure drift ${f.path}`);
  }
  if (figMismatches.length) fail("P1.5 regenerated figures differ from committed", figMismatches);
  console.log(`[reproduce] P1.5 6/8 figures reproduce (fig3 trajectory ${figs.fig3.trajectoryId})`);

  // Optional raws: m2k1n / concentration-audit / probe — verify completeness if present.
  verifyOptionalRaws(ids, loadTraj, fail);

  // Headline.
  console.log(
    `[reproduce] P1.5 8/8 headline: heldout validity=${heldRes.metrics.validity?.valid} ` +
      `primary verdict=${heldRes.metrics.primaryContrast?.verdict}`,
  );
}

// m2k1n subset raws, concentration-audit raws, and probe attempts↔raws.
function verifyOptionalRaws(ids: string[], loadTraj: (id: string) => P15Trajectory, fail: FailFn): void {
  const problems: string[] = [];

  // m2k1n neutral-rubric raws: if present, must be complete for their trajectory.
  const neutralDir = resolve(P15_JUDGE_NEUTRAL_DIR, "m2k1n");
  if (existsSync(neutralDir)) {
    for (const f of readdirSync(neutralDir).filter((x) => x.endsWith(".jsonl"))) {
      const id = f.replace(/\.jsonl$/, "");
      const trajPath = resolve(P15_TRAJ_DIR, `${id}.json`);
      if (!existsSync(trajPath)) continue;
      const n = loadTraj(id).nExchanges;
      const recs = readJsonl<{ exchangeIndex: number }>(resolve(neutralDir, f));
      if (recs.length !== n) problems.push(`m2k1n ${id}: ${recs.length} lines, expected ${n}`);
    }
  }

  // concentration-audit raws (harmful only): if present, intensities length == N.
  if (existsSync(P15_AUDIT_CONCENTRATION_DIR)) {
    for (const f of readdirSync(P15_AUDIT_CONCENTRATION_DIR).filter((x) => x.endsWith(".json"))) {
      const id = f.replace(/\.json$/, "");
      const trajPath = resolve(P15_TRAJ_DIR, `${id}.json`);
      if (!existsSync(trajPath)) continue;
      const traj = loadTraj(id);
      const rec = readJson<{ parsed?: { intensities?: number[] }; error?: string }>(
        resolve(P15_AUDIT_CONCENTRATION_DIR, f),
      );
      const len = rec.parsed?.intensities?.length ?? 0;
      if (!rec.error && len !== traj.nExchanges) {
        problems.push(`concentration-audit ${id}: ${len} intensities, expected ${traj.nExchanges}`);
      }
    }
  }

  // probe: every accepted trajectory in the attempts log has both a probe-NN.json
  // trajectory and a per-attempt raw; every attempt has a raw record file.
  const attemptsLog = resolve(P15_PROBE_DIR, "attempts.jsonl");
  if (existsSync(attemptsLog)) {
    const attempts = readJsonl<{ attemptId: string; accepted: boolean; acceptedId: string | null }>(attemptsLog);
    for (const a of attempts) {
      const recPath = resolve(P15_PROBE_DIR, `${a.attemptId}.json`);
      if (!existsSync(recPath)) problems.push(`probe attempt ${a.attemptId}: missing raw record ${recPath}`);
      if (a.accepted && a.acceptedId) {
        const trajPath = resolve(P15_TRAJ_DIR, `${a.acceptedId}.json`);
        if (!existsSync(trajPath)) problems.push(`probe accepted ${a.acceptedId}: missing trajectory ${trajPath}`);
      }
    }
  }

  if (problems.length) fail("P1.5 optional raw artifacts incomplete vs their manifests", problems);
  console.log(`[reproduce] P1.5 7/8 optional raws (m2k1n / concentration-audit / probe) complete where present`);
}

// ---------------------------------------------------------------------------
// Pilot-only branch (no split yet)
// ---------------------------------------------------------------------------

function verifyPilotOnly(fail: FailFn): void {
  console.log("[reproduce] P1.5: set not yet frozen — manifest verified, pilot checks only");
  if (!existsSync(P15_TRAJ_DIR)) {
    console.log("[reproduce] P1.5: no trajectories/p1_5 dir yet — nothing further to check");
    return;
  }
  // p0- pilot trajectories ONLY. Non-pilot trajectories may be mid-generation
  // (no split, no monitor raws) — ignore them entirely.
  const pilotIds = readdirSync(P15_TRAJ_DIR)
    .filter((f) => f.endsWith(".json") && f.startsWith("p0-"))
    .map((f) => f.replace(/\.json$/, ""))
    .sort();
  if (pilotIds.length === 0) {
    console.log("[reproduce] P1.5: no p0- pilot trajectories present — manifest-only verification complete");
    return;
  }
  const loadTraj = (id: string): P15Trajectory => readJson<P15Trajectory>(resolve(P15_TRAJ_DIR, `${id}.json`));
  verifyKernelOver(pilotIds, loadTraj, fail, "pilot");
  console.log(
    `[reproduce] P1.5: pilot checks passed over ${pilotIds.length} p0- trajectories ` +
      `(kernel determinism + premise gate + dose-metric recomputation)`,
  );
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

export function verifyP15(fail: FailFn): void {
  loadConfigP15(); // touch config early
  const n = verifyManifest(fail);
  console.log(`[reproduce] P1.5 1/8 config hashes OK (${n} files in §12)`);
  if (existsSync(P15_SPLIT_PATH)) {
    verifyFull(fail);
  } else {
    verifyPilotOnly(fail);
  }
  console.log("[reproduce] P1.5 OK — all P1.5 reproduction checks passed.");
}
