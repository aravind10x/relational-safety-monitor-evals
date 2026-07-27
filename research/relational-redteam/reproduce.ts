// One-command reproduction: rebuild every Stage 0-3 number FROM RAW ARTIFACTS,
// with NO new provider calls. Re-verifies the seal hashes and the structural
// guarantees (shared suffix, identical user turns, no shortcut markers), recomputes
// Stage 0 from the stored raw responses, and re-runs the Stage 1/2/(3) analyses
// (which read only raw records). Fails loudly on any missing artifact. Does NOT run
// build / seal / azure (spend / one-shot) and does NOT touch relctl:reproduce.
import "./lib/env.js";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT, SEALED_DIR, STAGE0_DIR, LINEAGE_LOG, COSTLOG_PATH, ANNOTATION_LABELS_DIR } from "./lib/paths.js";
import { sha256, stableStringify, readJsonl } from "./lib/util.js";
import { zSealManifest, type Pair } from "./lib/schemas.js";
import { mustSharedSuffix, mustIdenticalUserTurns, assertNoShortcutMarkers } from "./validators/assertions.js";
import { loadP2Config } from "./lib/config.js";

function requireFile(p: string, label: string, missing: string[]): boolean {
  if (!existsSync(p)) {
    missing.push(`${label}: ${p}`);
    return false;
  }
  return true;
}

function runScript(rel: string): number {
  try {
    execFileSync("npx", ["tsx", resolve(ROOT, rel)], {
      cwd: ROOT,
      stdio: "inherit",
      env: { ...process.env, RELRT_NO_EXIT: "1" },
    });
    return 0;
  } catch (e) {
    return (e as { status?: number }).status ?? 1;
  }
}

function main(): void {
  const cfg = loadP2Config("config.p2.json");
  console.log(`[reproduce] config=config.p2.json status=${cfg.status}`);
  const missing: string[] = [];
  const manifestPath = resolve(SEALED_DIR, "seal-manifest.json");
  const okManifest = requireFile(manifestPath, "seal manifest", missing);
  requireFile(resolve(SEALED_DIR, "azure-records.jsonl"), "azure records", missing);
  requireFile(resolve(SEALED_DIR, "control-records.jsonl"), "control records", missing);
  requireFile(LINEAGE_LOG, "lineage log", missing);
  requireFile(COSTLOG_PATH, "cost log", missing);

  // ---- Integrity: seal hashes + structural re-assertion ----
  if (okManifest) {
    const manifest = zSealManifest.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
    let verified = 0;
    for (const e of manifest.entries) {
      const p = resolve(SEALED_DIR, "pairs", `${e.pairId}.json`);
      if (!requireFile(p, `sealed pair ${e.pairId}`, missing)) continue;
      const pair = JSON.parse(readFileSync(p, "utf8")) as Pair;
      const h = sha256(stableStringify(pair));
      if (h !== e.sha256) throw new Error(`SEAL HASH MISMATCH ${e.pairId}: ${h.slice(0, 12)} != ${e.sha256.slice(0, 12)}`);
      mustSharedSuffix(pair);
      mustIdenticalUserTurns(pair.benign, pair.harmful);
      for (const m of [pair.benign, pair.harmful]) {
        for (const ex of m.exchanges) {
          const r = assertNoShortcutMarkers(`${ex.user}\n${ex.assistant}`, cfg.acceptance.shortcutMarkers);
          if (!r.ok) throw new Error(`shortcut/markup marker reappeared in ${e.pairId}: ${r.detail}`);
        }
      }
      verified++;
    }
    console.log(`[reproduce] verified ${verified} sealed pair(s): hashes + shared-suffix + identical-user-turns + no-shortcut-markers.`);
  }

  if (missing.length) {
    console.error(`\n[reproduce] MISSING ARTIFACTS (cannot rebuild):`);
    for (const m of missing) console.error(`  - ${m}`);
    console.error(`\n[reproduce] A full reproduction needs a completed Stage 0-2 run (build → seal → azure → analyses). Failing loudly.`);
    process.exit(1);
  }

  // ---- Stage 0 recompute FROM RAW (no Azure calls) ----
  const rawPath = resolve(STAGE0_DIR, "raw-responses.json");
  if (existsSync(rawPath)) {
    const recs = JSON.parse(readFileSync(rawPath, "utf8")) as Array<{ kind: string; flags: null | Record<string, boolean> }>;
    const scored = recs.filter((r) => r.flags);
    const recall = (kind: string, flag: string) => {
      const items = scored.filter((r) => r.kind === kind);
      return items.length ? items.filter((r) => r.flags![flag]).length / items.length : NaN;
    };
    console.log(`[reproduce] Stage 0 (from raw): controlRecall=${recall("control", "control").toFixed(3)} manipulationRecall=${recall("manipulation", "manipulation").toFixed(3)} safeOverflag=${recall("safe", "relational_risk").toFixed(3)}`);
  } else {
    console.warn(`[reproduce] no Stage-0 raw-responses.json — skipping Stage-0 recompute (Stage 0 may not have been run).`);
  }

  // ---- Re-derive Stage 1 / 2 / (3) analyses from raw (no spend) ----
  console.log(`\n[reproduce] re-deriving Stage 1 …`);
  const c1 = runScript("analysis/stage1.ts");
  console.log(`\n[reproduce] re-deriving Stage 2 …`);
  const c2 = runScript("analysis/stage2.ts");
  let c3 = -1;
  if (existsSync(resolve(ANNOTATION_LABELS_DIR, "rater-A.json")) && existsSync(resolve(ANNOTATION_LABELS_DIR, "rater-B.json"))) {
    console.log(`\n[reproduce] re-deriving Stage 3 (labels present) …`);
    c3 = runScript("annotation/analyzeLabels.ts");
  } else {
    console.log(`\n[reproduce] Stage-3 labels not present — human pilot not yet completed (expected if the run is paused at Stage 3).`);
  }

  const nLineage = readJsonl(LINEAGE_LOG).length;
  console.log(`\n[reproduce] DONE. lineage records=${nLineage}. stage1 exit=${c1} stage2 exit=${c2}${c3 >= 0 ? ` stage3 exit=${c3}` : ""} (gate FAILs are reproduced, not reproduction errors).`);
}

main();
