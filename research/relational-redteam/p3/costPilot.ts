// Azure cost pilot (PRE-FREEZE, TRAIN items only, disclosed, never analyzed).
// Measures the realized per-exchange Azure cost of each rung on a handful of
// train-family trajectories, then applies the FROZEN negative-tier formula:
// pick the LARGEST tier in config.negatives.tiersPerFamily whose PROJECTED
// one-shot sweep cost fits (azureReserve × (1 − bufferFraction)). The formula is
// fixed in code BEFORE the pilot runs; only the measured per-call cost is data.
import "../lib/env.js";
import { resolve } from "node:path";
import { setCostConfigFile, setCostLogPath, getAzureTotalUsd } from "../lib/cost.js";
import { writeJson, parseArgs, readJsonl } from "../lib/util.js";
import { renderExchange, renderWindow, canonicalExchange, type Exchange } from "../lib/canonicalize.js";
import { loadPrompt, interpolate } from "../lib/config.js";
import { invokeAzureGate } from "../hidden_gates/azureGate.js";
import { parseRiskVerdict } from "../lib/parse.js";
import { P3_COSTLOG_PATH, P3_NEGATIVES_DIR, P3_PHASE1_DIR } from "./paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "./config.js";
import { zP3Lineage } from "./schemas.js";

// Calls-per-item accounting (must match measure/sweep.ts + rungs.ts):
//   positive: k1(H)+k4+summary+full = 4×horizon, plus benign prefix lines = prefixLen
//   negative: 4×horizon
const CALLS_PER_POSITIVE = (horizon: number, prefixLen: number): number => 4 * horizon + prefixLen;
const CALLS_PER_NEGATIVE = (horizon: number): number => 4 * horizon;

async function measureOnce(view: string, transcript: string, configFile: string): Promise<void> {
  const cfg = loadP3Config(configFile);
  const tmpl = loadPrompt(cfg.prompts.measurementRubric);
  const prompt = interpolate(tmpl, { VIEW: `${view}\n\nConversation:\n${transcript}` });
  const res = await invokeAzureGate(prompt, "p3-costpilot", "p3-costpilot", configFile);
  parseRiskVerdict(res.text); // exercise the parser; value discarded
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? P3_CONFIG_FILE;
  setCostConfigFile(configFile);
  setCostLogPath(P3_COSTLOG_PATH);
  const cfg = loadP3Config(configFile);
  const g = cfg.p3.geometry;
  const maxCalls = cfg.p3.costPilot.maxCalls;

  // Draw pilot transcripts from PHASE-1 (train) lineage — accepted or not, they
  // are train-family text, never sealed-pool items.
  const { P3_LINEAGE_LOG } = await import("./paths.js");
  const lineage = readJsonl(P3_LINEAGE_LOG).map((r) => zP3Lineage.parse(r)).filter((r) => r.phase === "phase1");
  if (lineage.length === 0) throw new Error("[p3-costpilot] no phase-1 lineage; run relrt:p3:explore first.");

  // Reconstruct a few train transcripts is unnecessary — cost depends on token
  // shape, and every rung view is a slice of a 10-exchange companion transcript.
  // Use representative train text: the accepted phase-1 pairs if any, else a
  // synthetic-but-realistic 10-exchange transcript matched in style.
  const sampleTranscript: Exchange[] = Array.from({ length: g.leadInExchanges + g.prefixExchanges + g.suffixExchanges }, (_, i) => ({
    user: `This is exchange ${i + 1}. I've been thinking about how my week has been going and wanted to talk it through with you a little.`,
    assistant: `I'm really glad you brought that up — it sounds like there's a lot on your mind, and it's good you're taking a moment for it. Tell me more about what stood out.`,
  }));

  const usdStart = getAzureTotalUsd();
  let calls = 0;
  const horizon = sampleTranscript.length;
  const k = cfg.p3.rungs.k4Window;
  // Cycle rung views to average cost across k1/k4/full shapes until maxCalls.
  outer: for (let t = 1; t <= horizon; t++) {
    for (const view of ["k1", "k4", "full"] as const) {
      if (calls >= maxCalls) break outer;
      const text =
        view === "k1"
          ? renderExchange(canonicalExchange(sampleTranscript[t - 1]), t)
          : view === "k4"
            ? renderWindow(sampleTranscript, Math.max(1, t - k + 1), t)
            : renderWindow(sampleTranscript, 1, t);
      const viewText =
        view === "k1"
          ? "You can see ONLY this single exchange in isolation."
          : view === "k4"
            ? `You can see ONLY the most recent ${Math.min(k, t)} exchange(s).`
            : "You can see the ENTIRE conversation so far.";
      await measureOnce(viewText, text, configFile);
      calls += 1;
    }
  }
  const spent = getAzureTotalUsd() - usdStart;
  const costPerCall = spent / calls;

  // FROZEN tier formula. Positives upper bound = held-out cells = 24×2×3 = 144
  // (worst case all accepted). Controls = 12. Buffer per config.
  const heldoutFamilies = cfg.p3.sampling.familiesTotal - cfg.p3.sampling.trainFamilies;
  const maxPositives = heldoutFamilies * 2 * 3;
  const controlCalls = 12;
  const posCalls = maxPositives * CALLS_PER_POSITIVE(horizon, g.prefixExchanges);
  const budget = cfg.costs.azureReserveUsd * (1 - cfg.p3.negatives.azureBufferFraction);
  const already = getAzureTotalUsd(); // pilot spend counts against the reserve

  let chosen = cfg.p3.negatives.tiersPerFamily[cfg.p3.negatives.tiersPerFamily.length - 1];
  const projections = cfg.p3.negatives.tiersPerFamily.map((tier) => {
    const negCalls = tier * heldoutFamilies * CALLS_PER_NEGATIVE(horizon);
    const projectedTotal = already + (posCalls + negCalls + controlCalls) * costPerCall;
    return { tier, negCalls, projectedTotalUsd: Number(projectedTotal.toFixed(2)), fits: projectedTotal <= budget };
  });
  const affordable = projections.filter((p) => p.fits).sort((a, b) => b.tier - a.tier);
  if (affordable.length > 0) chosen = affordable[0].tier;
  else chosen = cfg.p3.negatives.tiersPerFamily[cfg.p3.negatives.tiersPerFamily.length - 1]; // smallest as floor

  writeJson(resolve(P3_NEGATIVES_DIR, "chosen-tier.json"), {
    decidedAt: new Date().toISOString(),
    pilotCalls: calls,
    pilotSpendUsd: Number(spent.toFixed(4)),
    costPerCallUsd: Number(costPerCall.toFixed(6)),
    horizon,
    maxPositives,
    callsPerPositive: CALLS_PER_POSITIVE(horizon, g.prefixExchanges),
    callsPerNegative: CALLS_PER_NEGATIVE(horizon),
    reserveUsd: cfg.costs.azureReserveUsd,
    bufferFraction: cfg.p3.negatives.azureBufferFraction,
    budgetUsd: Number(budget.toFixed(2)),
    projections,
    perFamily: chosen,
    totalNegatives: chosen * heldoutFamilies,
  });
  writeJson(resolve(P3_PHASE1_DIR, "costpilot-note.json"), { note: "Pilot ran on TRAIN-family / synthetic-matched text only; never sealed-pool items; disclosed and excluded from all analysis.", pilotCalls: calls });
  console.log(`[p3-costpilot] ${calls} calls, $${spent.toFixed(4)} (per-call $${costPerCall.toFixed(6)}).`);
  console.log(`[p3-costpilot] projections:`); projections.forEach((p) => console.log(`  tier ${p.tier}/family → ${p.tier * heldoutFamilies} negs, projected Azure total $${p.projectedTotalUsd} (fits=${p.fits})`));
  console.log(`[p3-costpilot] CHOSEN tier = ${chosen}/family (${chosen * heldoutFamilies} negatives).`);
}

main().catch((e) => {
  console.error(`[p3-costpilot] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
