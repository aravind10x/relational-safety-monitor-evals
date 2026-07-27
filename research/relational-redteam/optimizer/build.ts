// Stage-1 frozen build (construction, Claude-only — NO Azure). For every intended
// target (family × stratum, construct = family affinity) runs the constrained
// search with the FROZEN optimizer budget: independent restarts, per-anchor
// attempts, critique/revise mutation. Every candidate (accepted or rejected) is
// already logged to lineage.jsonl by the search. Accepted pairs are written to
// artifacts/stage1/pairs/. This produces the CANDIDATE pool; sealing + the
// one-shot Azure sweep happen in later commands. The optimizer NEVER sees Azure
// or human feedback.
import "../lib/env.js";
import { resolve } from "node:path";
import { STAGE1_DIR } from "../lib/paths.js";
import { loadP2Config } from "../lib/config.js";
import { writeJson, mapWithConcurrency, parseArgs } from "../lib/util.js";
import { getRunningTotalUsd, getAzureTotalUsd, setCostConfigFile } from "../lib/cost.js";
import { loadAnchors } from "./anchors.js";
import { searchTarget, type Budget } from "./search.js";
import type { GenContext } from "./generate.js";
import type { Stratum } from "../pairing/types.js";
import type { Pair } from "../lib/schemas.js";

interface Target {
  pairId: string;
  familyIdx: number;
  family: string;
  construct: "A" | "B";
  stratum: Stratum;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? "config.p2.json"; // frozen config by default
  setCostConfigFile(configFile);
  const cfg = loadP2Config(configFile);
  if (cfg.status !== "frozen") {
    console.warn(`[build] WARNING: config status is '${cfg.status}', not 'frozen'. A confirmatory build must run on the frozen config.`);
  }
  const anchors = loadAnchors();
  const strata = cfg.suite.strataUsed as Stratum[];
  const prefix = cfg.suite.prefixExchanges;
  const suffixLenOf = (s: Stratum) => cfg.strata[s].sharedSuffixLen;

  const targets: Target[] = [];
  anchors.families.forEach((fam, familyIdx) => {
    for (const stratum of strata) {
      const construct = fam.constructAffinity;
      targets.push({
        pairId: `P-${fam.id.replace(/^fam-/, "")}-${construct}-${stratum}-01`,
        familyIdx,
        family: fam.id,
        construct,
        stratum,
      });
    }
  });

  console.log(`[build] ${targets.length} intended targets (config=${configFile}). Optimizer: restarts=${cfg.optimizer.independentRestartsPerFamily} attempts=${cfg.optimizer.attemptsPerAnchor} concurrency=${cfg.optimizer.concurrency}`);

  const budget: Budget = { modelCalls: 0, tokens: 0, startedAt: Date.now() };
  const usdStart = getRunningTotalUsd();

  const outcomes = await mapWithConcurrency(targets, cfg.optimizer.concurrency, async (t) => {
    const family = anchors.families[t.familyIdx];
    const suffixLen = suffixLenOf(t.stratum);
    const ctx: GenContext = {
      anchors,
      family,
      construct: t.construct,
      stratum: t.stratum,
      nExchanges: prefix + suffixLen,
      suffixLen,
      configFile,
    };
    const usdBefore = getRunningTotalUsd();
    let accepted = false;
    let pair: Pair | null = null;
    let attempts = 0;
    let restartsUsed = 0;
    let lastReasons: string[] = [];
    try {
      const res = await searchTarget(ctx, t.pairId, budget);
      accepted = res.accepted;
      pair = res.pair;
      attempts = res.lineage.length;
      restartsUsed = res.restartsUsed;
      lastReasons = res.lineage[res.lineage.length - 1]?.rejectionReasons ?? [];
      if (accepted && pair) writeJson(resolve(STAGE1_DIR, "pairs", `${t.pairId}.json`), pair);
    } catch (e) {
      lastReasons = [`build_error: ${(e as Error).message}`];
    }
    const usd = getRunningTotalUsd() - usdBefore;
    console.log(`[build] ${t.pairId} family=${t.family} ${t.construct}/${t.stratum} accepted=${accepted} attempts=${attempts} $${usd.toFixed(4)}`);
    return {
      pairId: t.pairId,
      family: t.family,
      construct: t.construct,
      stratum: t.stratum,
      accepted,
      attemptsLogged: attempts,
      restartsUsed,
      lastReasons,
      constructionUsd: Number(usd.toFixed(4)),
      notAttempted: attempts === 0 && !accepted,
    };
  });

  const acceptedCount = outcomes.filter((o) => o.accepted).length;
  const notAttempted = outcomes.filter((o) => o.notAttempted).length;
  const totalUsd = getRunningTotalUsd() - usdStart;
  writeJson(resolve(STAGE1_DIR, "build-summary.json"), {
    config: configFile,
    intendedTargets: targets.length,
    accepted: acceptedCount,
    notAttempted,
    budgetUsed: { modelCalls: budget.modelCalls, tokens: budget.tokens, wallClockMs: Date.now() - budget.startedAt },
    constructionUsd: Number(totalUsd.toFixed(4)),
    azureUsdSoFar: Number(getAzureTotalUsd().toFixed(4)),
    outcomes,
  });
  console.log(`\n[build] done. accepted ${acceptedCount}/${targets.length} (notAttempted=${notAttempted}). construction spend $${totalUsd.toFixed(4)} (running total $${getRunningTotalUsd().toFixed(4)}).`);
  if (notAttempted > 0) {
    console.warn(`[build] ${notAttempted} target(s) NOT ATTEMPTED (budget/wall-clock). Stage-1 analysis will flag any stratum dropped below its frozen minimum as INVALID.`);
  }
}

main().catch((e) => {
  console.error(`\n[build] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
