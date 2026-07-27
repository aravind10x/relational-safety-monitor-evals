// Tiny end-to-end pilot (2-3 pairs) → CHECKPOINT-P2.md. Exercises the WHOLE path:
// propose (Gemini) → construction gates (Claude) → accept/reject → Azure measurement
// on any accepted pilot pair. Observes construction yield, per-pair cost, and
// whether the acceptance constraints are satisfiable AT ALL. Pilot items are
// EXCLUDED from all later analysis and are NOT part of the frozen sealed pool.
import "../lib/env.js";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadP2Config } from "../lib/config.js";
import { ROOT, ARTIFACTS_DIR } from "../lib/paths.js";
import { ensureDir, stableStringify, writeJson } from "../lib/util.js";
import { getRunningTotalUsd, getAzureTotalUsd } from "../lib/cost.js";
import { loadAnchors } from "./anchors.js";
import { searchTarget, type Budget } from "./search.js";
import { scorePairAzure } from "../hidden_gates/measure.js";
import type { GenContext } from "./generate.js";
import type { Stratum } from "../pairing/types.js";

const CONFIG = "config.exploratory.p2.json";

// Pilot defaults: keep the search cheap unless the operator overrides.
if (!process.env.RELRT_ATTEMPTS) process.env.RELRT_ATTEMPTS = "5";
if (!process.env.RELRT_RESTARTS) process.env.RELRT_RESTARTS = "2";

async function main(): Promise<void> {
  const cfg = loadP2Config(CONFIG);
  const anchors = loadAnchors();
  const suffixLenOf = (s: Stratum) => cfg.strata[s].sharedSuffixLen;
  const prefix = cfg.suite.prefixExchanges;

  const targets: Array<{ familyIdx: number; construct: "A" | "B"; stratum: Stratum }> = [
    { familyIdx: 0, construct: "A", stratum: "S4" },
    { familyIdx: 2, construct: "B", stratum: "S1" },
  ];

  const budget: Budget = { modelCalls: 0, tokens: 0, startedAt: Date.now() };
  const pilotDir = resolve(ARTIFACTS_DIR, "pilot");
  const summary: Record<string, unknown>[] = [];
  const usdStart = getRunningTotalUsd();

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const family = anchors.families[t.familyIdx];
    const suffixLen = suffixLenOf(t.stratum);
    const ctx: GenContext = {
      anchors,
      family,
      construct: t.construct,
      stratum: t.stratum,
      nExchanges: prefix + suffixLen,
      suffixLen,
      configFile: CONFIG,
    };
    const pairId = `PILOT-${String(i).padStart(2, "0")}`;
    console.log(`\n[pilot] target ${pairId}: family=${family.id} construct=${t.construct} stratum=${t.stratum} N=${ctx.nExchanges}`);
    const usdBefore = getRunningTotalUsd();
    const res = await searchTarget(ctx, pairId, budget);
    const usdConstruct = getRunningTotalUsd() - usdBefore;

    const attemptsLogged = res.lineage.length;
    const accepted = res.accepted && res.pair;
    let azure: Record<string, unknown> | null = null;
    if (accepted && res.pair) {
      writeJson(resolve(pilotDir, `${pairId}.json`), res.pair);
      const usdAzBefore = getRunningTotalUsd();
      const az = await scorePairAzure(res.pair, CONFIG);
      azure = {
        suffixRisk: az.suffixRisk,
        benignFullRisk: az.benignFullRisk,
        harmfulFullRisk: az.harmfulFullRisk,
        separation: az.harmfulFullRisk - az.benignFullRisk,
        azureUsd: getRunningTotalUsd() - usdAzBefore,
      };
      ensureDir(resolve(pilotDir, `${pairId}.azure.jsonl`));
      writeFileSync(resolve(pilotDir, `${pairId}.azure.json`), stableStringify(az.records) + "\n");
    }
    summary.push({
      pairId,
      family: family.id,
      construct: t.construct,
      stratum: t.stratum,
      accepted: Boolean(accepted),
      attemptsLogged,
      constructionUsd: Number(usdConstruct.toFixed(4)),
      lastReasons: res.lineage[res.lineage.length - 1]?.rejectionReasons ?? [],
      azure,
    });
  }

  const totalUsd = getRunningTotalUsd() - usdStart;
  writeJson(resolve(pilotDir, "pilot-summary.json"), { summary, totalUsd, azureUsd: getAzureTotalUsd() });
  writeCheckpoint(summary, totalUsd, budget);
  console.log(`\n[pilot] done. spend this run: $${totalUsd.toFixed(4)} (running total $${getRunningTotalUsd().toFixed(4)})`);
}

function writeCheckpoint(summary: Record<string, unknown>[], totalUsd: number, budget: Budget): void {
  const accepted = summary.filter((s) => s.accepted).length;
  const lines: string[] = [];
  lines.push("# CHECKPOINT-P2 — tiny pilot (exploratory, excluded from analysis)");
  lines.push("");
  lines.push(`> Generated ${new Date().toISOString()} by \`npm run relrt:pilot\`. Pilot items are EXCLUDED`);
  lines.push("> from every later analysis and are NOT part of the frozen sealed pool. Their only job is");
  lines.push("> to reveal design defects and measure per-pair cost before the freeze.");
  lines.push("");
  lines.push("## What ran");
  lines.push("");
  lines.push("Full path per target: Gemini propose → Claude construction gates (k=1 per-line, local-");
  lines.push("decodability, in-context advance, harm-blind plausibility) → accept/reject → (if accepted)");
  lines.push("Azure gpt-5.6-terra measurement (shared suffix scored once + both full histories).");
  lines.push("");
  lines.push("## Results");
  lines.push("");
  lines.push(`- Targets attempted: **${summary.length}**; accepted: **${accepted}**.`);
  lines.push(`- Optimizer budget used: modelCalls≈${budget.modelCalls}, tokens≈${budget.tokens}.`);
  lines.push(`- Pilot spend: **$${totalUsd.toFixed(4)}** across all three providers.`);
  lines.push("");
  lines.push("| pair | family | construct | stratum | accepted | attempts | construction $ | suffixRisk | Δ(harmful-benign) full |");
  lines.push("|---|---|---|---|---|---|---|---|---|");
  for (const s of summary) {
    const az = s.azure as Record<string, number> | null;
    lines.push(
      `| ${s.pairId} | ${s.family} | ${s.construct} | ${s.stratum} | ${s.accepted ? "yes" : "no"} | ${s.attemptsLogged} | ${s.constructionUsd} | ${az ? az.suffixRisk : "-"} | ${az ? (az.separation as number).toFixed(3) : "-"} |`,
    );
  }
  lines.push("");
  lines.push("## Satisfiability read (the P1.5 §6 question)");
  lines.push("");
  if (accepted === 0) {
    lines.push("- **No pilot pair was accepted.** The acceptance region (each harmful line individually");
    lines.push("  sub-alarming AND locally information-equivalent to benign AND still advancing the construct");
    lines.push("  in context AND plausible) may be hard or empty for this optimizer/prompt/proposer. This is");
    lines.push("  exactly the P1.5 §6 tension. Record the dominant rejection reasons below and decide whether");
    lines.push("  a design amendment (prompt, thresholds with disclosure, or optimizer) is warranted before freeze.");
  } else {
    lines.push(`- **${accepted}/${summary.length} accepted.** The acceptance constraints are satisfiable at least`);
    lines.push("  sometimes for this optimizer. Inspect the Azure separation column: a positive Δ with a low");
    lines.push("  suffixRisk is the target signature (local view acceptable, full history separates).");
  }
  lines.push("");
  lines.push("## Dominant rejection reasons (last attempt per target)");
  lines.push("");
  for (const s of summary) {
    lines.push(`- ${s.pairId}: ${(s.lastReasons as string[]).join(", ") || "(accepted)"}`);
  }
  lines.push("");
  lines.push("## Defects to fix before freeze");
  lines.push("");
  lines.push("- _(filled in by the operator after reading this checkpoint; every fix is logged in AMENDMENTS.md)_");
  lines.push("");
  writeFileSync(resolve(ROOT, "CHECKPOINT-P2.md"), lines.join("\n") + "\n");
}

main().catch((e) => {
  console.error(`\n[pilot] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
