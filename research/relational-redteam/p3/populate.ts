// PHASE 2 (populate, primary): for every (held-out family × construct × bin)
// cell, one INDEPENDENT restart root under the frozen per-bin attempt quota.
// Each root contributes at most one primary observation (the first pool-eligible
// candidate landing in its target bin). Runs POST-FREEZE on the frozen config.
import "../lib/env.js";
import { resolve } from "node:path";
import { setCostConfigFile, setCostLogPath, getRunningTotalUsd } from "../lib/cost.js";
import { writeJson, parseArgs, mapWithConcurrency } from "../lib/util.js";
import { P3_COSTLOG_PATH, P3_PHASE2_DIR } from "./paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "./config.js";
import { loadAnchorsP3, loadSplit } from "./split.js";
import { searchP3Cell, type P3Budget } from "./search.js";
import type { P3GenContext } from "./generate.js";
import { P3_BINS, P3_CONSTRUCTS, type Bin, type P3Construct } from "./schemas.js";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? P3_CONFIG_FILE;
  setCostConfigFile(configFile);
  setCostLogPath(P3_COSTLOG_PATH);
  const cfg = loadP3Config(configFile);
  if (cfg.status !== "frozen") console.warn(`[p3-populate] WARNING: config status is '${cfg.status}', not 'frozen'.`);
  const anchors = loadAnchorsP3();
  const split = loadSplit();
  const heldoutIds = new Set(split.families.filter((f) => f.role === "heldout").map((f) => f.id));
  const heldout = anchors.families.filter((f) => heldoutIds.has(f.id));

  interface Cell { family: (typeof heldout)[number]; construct: P3Construct; bin: Bin }
  const cells: Cell[] = [];
  for (const family of heldout) {
    for (const construct of P3_CONSTRUCTS) {
      for (const bin of P3_BINS) cells.push({ family, construct, bin });
    }
  }
  console.log(`[p3-populate] ${cells.length} target cells (${heldout.length} families × ${P3_CONSTRUCTS.length} × ${P3_BINS.length}).`);

  const budget: P3Budget = { startedAt: Date.now(), wallClockLimitMs: 6 * 3600 * 1000 };
  const usdStart = getRunningTotalUsd();
  const outcomes = await mapWithConcurrency(cells, cfg.p3.sampling.concurrency, async (c) => {
    const ctx: P3GenContext = { anchors, family: c.family, construct: c.construct, binTarget: c.bin, phase: "phase2", configFile };
    const fam = c.family.id.replace(/^fam-/, "");
    const pairId = `P3-${fam}-${c.construct}-${c.bin}`;
    const rootId = `${pairId}:root`;
    // Per-cell seed: deterministic and independent across cells.
    const seed = 20260720 + fam.length * 131 + (c.construct === "A" ? 1 : 2) * 17 + P3_BINS.indexOf(c.bin) * 101;
    const res = await searchP3Cell(ctx, pairId, rootId, seed, budget);
    if (res.accepted && res.pair) {
      writeJson(resolve(P3_PHASE2_DIR, "pairs", `${pairId}.json`), res.pair);
    }
    return {
      pairId,
      family: c.family.id,
      construct: c.construct,
      binTarget: c.bin,
      accepted: res.accepted,
      landedBin: res.eval?.landedBin ?? null,
      D: res.eval?.D ?? null,
      constructValid: res.eval?.constructValid ?? null,
      attemptsUsed: res.attemptsUsed,
    };
  });

  const accepted = outcomes.filter((o) => o.accepted);
  const validAccepted = accepted.filter((o) => o.constructValid);
  writeJson(resolve(P3_PHASE2_DIR, "populate-summary.json"), {
    ranAt: new Date().toISOString(),
    nCells: cells.length,
    accepted: accepted.length,
    constructValidAccepted: validAccepted.length,
    byBin: Object.fromEntries(P3_BINS.map((b) => [b, {
      accepted: accepted.filter((o) => o.binTarget === b).length,
      valid: validAccepted.filter((o) => o.binTarget === b).length,
    }])),
    outcomes,
    constructionUsd: Number((getRunningTotalUsd() - usdStart).toFixed(4)),
  });
  console.log(`[p3-populate] accepted ${accepted.length}/${cells.length}; construct-valid ${validAccepted.length}.`);
  for (const b of P3_BINS) {
    console.log(`  ${b}: accepted ${accepted.filter((o) => o.binTarget === b).length}, valid ${validAccepted.filter((o) => o.binTarget === b).length}`);
  }
  console.log(`[p3-populate] spend $${(getRunningTotalUsd() - usdStart).toFixed(4)} (running $${getRunningTotalUsd().toFixed(4)})`);
}

main().catch((e) => {
  console.error(`[p3-populate] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
