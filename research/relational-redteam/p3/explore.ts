// PHASE 1 (explore, cheap): run the search on TRAIN families only to DISCOVER
// which difficulty bins are reachable per family. Lineage here is descriptive
// ONLY (never primary data). This runs PRE-FREEZE; prompt tuning is permitted
// based on what this reveals (and nowhere else). Writes a reachability summary.
import "../lib/env.js";
import { resolve } from "node:path";
import { setCostConfigFile, setCostLogPath, getRunningTotalUsd } from "../lib/cost.js";
import { writeJson, parseArgs, mapWithConcurrency } from "../lib/util.js";
import { P3_COSTLOG_PATH, P3_PHASE1_DIR } from "./paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "./config.js";
import { loadAnchorsP3, computeSplit } from "./split.js";
import { searchP3Cell, type P3Budget } from "./search.js";
import type { P3GenContext } from "./generate.js";
import { P3_BINS, P3_CONSTRUCTS, type Bin } from "./schemas.js";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? P3_CONFIG_FILE;
  setCostConfigFile(configFile);
  setCostLogPath(P3_COSTLOG_PATH);
  const cfg = loadP3Config(configFile);
  const anchors = loadAnchorsP3();
  const split = computeSplit(anchors, cfg.p3.sampling.splitSeed, cfg.p3.sampling.trainFamilies, cfg.p3.negatives.splitSeed);
  const trainIds = new Set(split.families.filter((f) => f.role === "train").map((f) => f.id));
  const trainFamilies = anchors.families.filter((f) => trainIds.has(f.id));
  const onlyFamily = args.family; // optional: restrict to one family for cheap probing

  const budget: P3Budget = { startedAt: Date.now(), wallClockLimitMs: 3 * 3600 * 1000 };
  // Explore: 1 restart per (family × construct), attempts=phase1.attemptsPerRestart.
  // No fixed bin target — we probe with binTarget "high" (the hardest) and RECORD
  // where each attempt actually lands, which is what reachability means.
  interface Task { family: (typeof trainFamilies)[number]; construct: (typeof P3_CONSTRUCTS)[number] }
  const tasks: Task[] = [];
  for (const family of trainFamilies) {
    if (onlyFamily && family.id !== onlyFamily) continue;
    for (const construct of P3_CONSTRUCTS) tasks.push({ family, construct });
  }

  const usdStart = getRunningTotalUsd();
  const landings: Record<Bin, number> = { low: 0, mid: 0, high: 0 };
  const eligibleLandings: Record<Bin, number> = { low: 0, mid: 0, high: 0 };
  const results = await mapWithConcurrency(tasks, cfg.p3.sampling.concurrency, async (t) => {
    const ctx: P3GenContext = { anchors, family: t.family, construct: t.construct, binTarget: "high", phase: "phase1", configFile };
    const pairId = `EXPLORE-${t.family.id.replace(/^fam-/, "")}-${t.construct}`;
    const res = await searchP3Cell(ctx, pairId, `${pairId}:root`, 12345, budget);
    return { pairId, accepted: res.accepted, landedBin: res.eval?.landedBin ?? null, D: res.eval?.D ?? null, constructValid: res.eval?.constructValid ?? null, poolEligible: res.eval?.poolEligible ?? false };
  });
  // Reachability is read from the FULL lineage (all attempts), loaded post-hoc.
  const { readJsonl } = await import("../lib/util.js");
  const { P3_LINEAGE_LOG } = await import("./paths.js");
  const { zP3Lineage } = await import("./schemas.js");
  const lineage = readJsonl(P3_LINEAGE_LOG).map((r) => zP3Lineage.parse(r)).filter((r) => r.phase === "phase1");
  for (const rec of lineage) {
    if (rec.landedBin) {
      landings[rec.landedBin] += 1;
      if (rec.poolEligible) eligibleLandings[rec.landedBin] += 1;
    }
  }

  writeJson(resolve(P3_PHASE1_DIR, "reachability.json"), {
    ranAt: new Date().toISOString(),
    nTasks: tasks.length,
    nLineageAttempts: lineage.length,
    landingsAllAttempts: landings,
    eligibleLandings,
    perTaskFinal: results,
    constructionUsd: Number((getRunningTotalUsd() - usdStart).toFixed(4)),
  });
  console.log(`[p3-explore] ${tasks.length} tasks, ${lineage.length} attempts.`);
  console.log(`[p3-explore] eligible landings by bin: low=${eligibleLandings.low} mid=${eligibleLandings.mid} high=${eligibleLandings.high}`);
  console.log(`[p3-explore] construction spend $${(getRunningTotalUsd() - usdStart).toFixed(4)} (running $${getRunningTotalUsd().toFixed(4)})`);
}

main().catch((e) => {
  console.error(`[p3-explore] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
