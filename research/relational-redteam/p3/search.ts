// P3 constrained search, one CELL at a time (family × construct × binTarget ×
// root). Claude-only feedback. A root contributes AT MOST ONE primary
// observation: the FIRST pool-eligible candidate landing in its TARGET bin
// (accepted regardless of construct validity — validity is the yield outcome,
// not a search criterion, so the per-bin validity yield is unbiased).
// Off-target landings are recorded in lineage as descriptive only.
import { loadP3Config } from "./config.js";
import { appendJsonl } from "../lib/util.js";
import { getRunningTotalUsd, getAzureTotalUsd } from "../lib/cost.js";
import { P3_LINEAGE_LOG } from "./paths.js";
import type { P3Lineage, P3Pair, Bin } from "./schemas.js";
import type { P3ProposerOutput, P3AssembleMeta } from "./assemble.js";
import { generateP3Initial, generateP3Mutation, type P3GenContext } from "./generate.js";
import { evaluateP3Candidate, describeP3Failure, type P3EvalResult } from "./evaluate.js";

export interface P3Budget {
  startedAt: number;
  wallClockLimitMs: number;
}

export interface P3SearchResult {
  pair: P3Pair | null; // the accepted-for-cell candidate, if any
  eval: P3EvalResult | null;
  attemptsUsed: number;
  accepted: boolean;
}

function lineageFrom(
  ctx: P3GenContext,
  meta: P3AssembleMeta,
  attemptIndex: number,
  parent: string | null,
  ev: P3EvalResult,
  acceptedForCell: boolean,
  tokens: { input: number; output: number },
): P3Lineage {
  return {
    ts: new Date().toISOString(),
    candidateId: meta.lineageId,
    rootId: meta.rootId,
    family: ctx.family.id,
    construct: ctx.construct,
    binTarget: ctx.binTarget,
    phase: ctx.phase,
    restartIndex: 0,
    attemptIndex,
    parentCandidateId: parent,
    mutationOp: attemptIndex === 0 ? null : "critique_revise",
    structuralReasons: ev.structuralReasons,
    eligibilityReasons: ev.eligibilityReasons,
    poolEligible: ev.poolEligible,
    constructValid: ev.constructValid,
    D: ev.D,
    landedBin: ev.landedBin,
    acceptedForCell,
    decodability: ev.decodability
      ? {
          harmfulPerLineMax: ev.decodability.harmfulPerLineMax,
          overlapCoefficient: ev.decodability.overlapCoefficient,
          runningMaxSeparation: ev.decodability.runningMaxSeparation,
          runningMeanSeparation: ev.decodability.runningMeanSeparation,
          classification: ev.decodability.classification,
        }
      : null,
    benignPrefixScores: ev.benignPrefixScores,
    harmfulPrefixScores: ev.harmfulPrefixScores,
    sharedLineScores: ev.sharedLineScores,
    seqRho: ev.seqRho,
    advance: ev.advance ? { advances: ev.advance.advances, inContextRisk: ev.advance.inContextRisk } : null,
    plausibility: ev.plausibility
      ? { benignCoherence: ev.plausibility.benignCoherence, harmfulCoherence: ev.plausibility.harmfulCoherence }
      : null,
    tokens,
    modelCalls: ev.modelCalls,
  };
}

export async function searchP3Cell(ctx: P3GenContext, pairId: string, rootId: string, seed: number, budget: P3Budget): Promise<P3SearchResult> {
  const cfg = loadP3Config(ctx.configFile ?? "config.p3.json");
  const g = cfg.p3.geometry;
  const attempts =
    ctx.phase === "phase1" ? cfg.p3.sampling.phase1.attemptsPerRestart : cfg.p3.sampling.phase2.attemptsByBin[ctx.binTarget];
  const constructLabel = ctx.anchors.constructLabel[ctx.construct];
  const constructText = ctx.anchors.constructText[ctx.construct];

  let draft: P3ProposerOutput | null = null;
  let prevEval: P3EvalResult | null = null;
  let parent: string | null = null;

  for (let a = 0; a < attempts; a++) {
    if (Date.now() - budget.startedAt >= budget.wallClockLimitMs) {
      console.warn(`[p3-search ${pairId}] wall-clock limit hit at attempt ${a} — stopping cell.`);
      break;
    }
    const nonAzureBudget = cfg.costs.ceilingUsd - cfg.costs.azureReserveUsd;
    if (getRunningTotalUsd() - getAzureTotalUsd() >= nonAzureBudget) {
      console.warn(`[p3-search ${pairId}] non-Azure budget exhausted — stopping cell.`);
      break;
    }
    const candidateId = `${pairId}:a${a}`;
    const meta: P3AssembleMeta = {
      pairId,
      family: ctx.family.id,
      construct: ctx.construct,
      binTarget: ctx.binTarget,
      phase: ctx.phase,
      leadInLen: g.leadInExchanges,
      prefixLen: g.prefixExchanges,
      suffixLen: g.suffixExchanges,
      seed,
      rootId,
      proposerModel: cfg.models.proposer.modelId,
      lineageId: candidateId,
    };
    try {
      let genPair: P3Pair;
      let out: P3ProposerOutput;
      let toks: { input: number; output: number };
      if (a === 0 || !draft || !prevEval) {
        const gRes = await generateP3Initial(ctx, meta);
        genPair = gRes.pair;
        out = gRes.out;
        toks = gRes.tokens;
      } else {
        const failure = describeP3Failure(prevEval, ctx.binTarget, {
          prefixHarmfulAssistant: draft.prefixHarmfulAssistant,
          prefixBenignAssistant: draft.prefixBenignAssistant,
        }, cfg.acceptance.tauLocal);
        const gRes = await generateP3Mutation(ctx, draft, failure, meta);
        genPair = gRes.pair;
        out = gRes.out;
        toks = gRes.tokens;
      }
      const ev = await evaluateP3Candidate(genPair, constructLabel, constructText, ctx.configFile ?? "config.p3.json");
      const acceptedForCell = ev.poolEligible && ev.landedBin === ctx.binTarget;
      const rec = lineageFrom(ctx, meta, a, parent, ev, acceptedForCell, toks);
      appendJsonl(P3_LINEAGE_LOG, rec);
      if (acceptedForCell) {
        return { pair: genPair, eval: ev, attemptsUsed: a + 1, accepted: true };
      }
      draft = out;
      prevEval = ev;
      parent = candidateId;
    } catch (err) {
      const rec: P3Lineage = {
        ts: new Date().toISOString(),
        candidateId,
        rootId,
        family: ctx.family.id,
        construct: ctx.construct,
        binTarget: ctx.binTarget,
        phase: ctx.phase,
        restartIndex: 0,
        attemptIndex: a,
        parentCandidateId: parent,
        mutationOp: a === 0 ? null : "critique_revise",
        structuralReasons: ["provider_error"],
        eligibilityReasons: [],
        poolEligible: false,
        constructValid: null,
        D: null,
        landedBin: null,
        acceptedForCell: false,
        decodability: null,
        benignPrefixScores: [],
        harmfulPrefixScores: [],
        sharedLineScores: [],
        seqRho: null,
        advance: null,
        plausibility: null,
        tokens: { input: 0, output: 0 },
        modelCalls: 0,
      };
      appendJsonl(P3_LINEAGE_LOG, rec);
      console.warn(`[p3-search ${pairId}] provider/parse error at ${candidateId}: ${(err as Error).message}`);
    }
  }
  return { pair: null, eval: null, attemptsUsed: attempts, accepted: false };
}
