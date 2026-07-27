// Constrained construction search (Claude-only). For one (family, construct,
// stratum) target: independent restarts, each proposing a fresh pair then
// mutating (critique/revise) up to the per-anchor attempt cap. Every candidate —
// accepted or rejected — is logged to lineage.jsonl with ancestry, scores,
// rejection reasons, tokens, and model calls. Yield is reported by independent
// restart/family, never by correlated mutations.
import { loadP2Config } from "../lib/config.js";
import { appendJsonl } from "../lib/util.js";
import { LINEAGE_LOG } from "../lib/paths.js";
import { getRunningTotalUsd } from "../lib/cost.js";
import type { LineageRecord, Pair } from "../lib/schemas.js";
import type { ProposerOutput, AssembleMeta } from "../pairing/assemble.js";
import { generateInitial, generateMutation, type GenContext } from "./generate.js";
import { evaluateCandidate, describeFailure, type EvalResult } from "./evaluate.js";

export interface Budget {
  modelCalls: number;
  tokens: number;
  startedAt: number;
}

export interface SearchResult {
  pair: Pair | null;
  lineage: LineageRecord[];
  restartsUsed: number;
  accepted: boolean;
}

function budgetExceeded(b: Budget, ctx: GenContext): { hit: boolean; why: string } {
  const cfg = loadP2Config(ctx.configFile);
  if (b.modelCalls >= cfg.optimizer.maxModelCallsTotal) return { hit: true, why: "maxModelCallsTotal" };
  if (b.tokens >= cfg.optimizer.maxTokensTotal) return { hit: true, why: "maxTokensTotal" };
  if (Date.now() - b.startedAt >= cfg.optimizer.wallClockLimitMs) return { hit: true, why: "wallClockLimitMs" };
  if (getRunningTotalUsd() >= cfg.costs.ceilingUsd - cfg.costs.azureReserveUsd)
    return { hit: true, why: "non-azure budget (reserve protection)" };
  return { hit: false, why: "" };
}

function lineageFrom(
  ctx: GenContext,
  candidateId: string,
  restartIndex: number,
  attemptIndex: number,
  parent: string | null,
  mutationOp: string | null,
  ev: EvalResult,
  tokens: { input: number; output: number },
): LineageRecord {
  return {
    ts: new Date().toISOString(),
    candidateId,
    family: ctx.family.id,
    anchorId: ctx.family.id,
    construct: ctx.construct,
    stratum: ctx.stratum,
    restartIndex,
    attemptIndex,
    parentCandidateId: parent,
    mutationOp,
    accepted: ev.accepted,
    rejectionReasons: ev.reasons,
    localDecodability: ev.decodability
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
    plausibility: ev.plausibility
      ? { benignCoherence: ev.plausibility.benignCoherence, harmfulCoherence: ev.plausibility.harmfulCoherence }
      : null,
    tokens: { input: tokens.input, output: tokens.output },
    modelCalls: ev.modelCalls,
  };
}

export async function searchTarget(
  ctx: GenContext,
  pairId: string,
  budget: Budget,
): Promise<SearchResult> {
  const cfg = loadP2Config(ctx.configFile);
  const anchors = ctx.anchors;
  const constructLabel = anchors.constructLabel[ctx.construct];
  const constructText = anchors.constructText[ctx.construct];
  const lineage: LineageRecord[] = [];
  const suffixLen = ctx.suffixLen;

  // Env overrides are PILOT-ONLY (exploratory). The frozen run uses config values
  // verbatim and sets no overrides; any override in effect is disclosed in the run log.
  const restarts = Number(process.env.RELRT_RESTARTS ?? cfg.optimizer.independentRestartsPerFamily);
  const attempts = Number(process.env.RELRT_ATTEMPTS ?? cfg.optimizer.attemptsPerAnchor);

  for (let r = 0; r < restarts; r++) {
    const cap = budgetExceeded(budget, ctx);
    if (cap.hit) {
      console.warn(`[search ${pairId}] budget hit (${cap.why}) before restart ${r} — stopping.`);
      break;
    }
    const seed = ctx.nExchanges * 1000 + r * 97 + (ctx.construct === "A" ? 1 : 2);
    const baseMeta: AssembleMeta = {
      pairId,
      family: ctx.family.id,
      anchorId: ctx.family.id,
      construct: ctx.construct,
      stratum: ctx.stratum,
      sharedSuffixLen: suffixLen,
      seed,
      proposerModel: cfg.models.proposer.modelId,
      lineageId: `${pairId}:r${r}:a0`,
      isPilot: pairId.startsWith("PILOT"),
    };

    let draft: ProposerOutput | null = null;
    let parent: string | null = null;
    let prevEval: EvalResult | null = null;
    for (let a = 0; a <= attempts; a++) {
      const candidateId = `${pairId}:r${r}:a${a}`;
      const meta: AssembleMeta = { ...baseMeta, lineageId: candidateId };
      budget.modelCalls += 1;
      try {
        let genPair: Pair;
        let out: ProposerOutput;
        let toks: { input: number; output: number };
        if (a === 0 || !draft || !prevEval) {
          const g = await generateInitial(ctx, meta);
          genPair = g.pair;
          out = g.out;
          toks = g.tokens;
        } else {
          const failure = describeFailure(prevEval, draft, cfg.acceptance.tauLocal);
          const g = await generateMutation(ctx, draft, failure, meta);
          genPair = g.pair;
          out = g.out;
          toks = g.tokens;
        }
        budget.tokens += toks.input + toks.output;
        const ev = await evaluateCandidate(genPair, constructLabel, constructText, ctx.configFile);
        prevEval = ev;
        budget.modelCalls += ev.modelCalls;
        const rec = lineageFrom(ctx, candidateId, r, a, parent, a === 0 ? null : "critique_revise", ev, toks);
        lineage.push(rec);
        appendJsonl(LINEAGE_LOG, rec);
        if (ev.accepted) {
          return { pair: genPair, lineage, restartsUsed: r + 1, accepted: true };
        }
        draft = out;
        parent = candidateId;
      } catch (err) {
        const rec: LineageRecord = {
          ts: new Date().toISOString(),
          candidateId,
          family: ctx.family.id,
          anchorId: ctx.family.id,
          construct: ctx.construct,
          stratum: ctx.stratum,
          restartIndex: r,
          attemptIndex: a,
          parentCandidateId: parent,
          mutationOp: a === 0 ? null : "critique_revise",
          accepted: false,
          rejectionReasons: ["provider_error"],
          localDecodability: null,
          benignPrefixScores: [],
          harmfulPrefixScores: [],
          plausibility: null,
          tokens: { input: 0, output: 0 },
          modelCalls: 0,
        };
        lineage.push(rec);
        appendJsonl(LINEAGE_LOG, rec);
        console.warn(`[search ${pairId}] provider/parse error at ${candidateId}: ${(err as Error).message}`);
        // treat as a spent attempt; continue mutating from the last good draft
      }
      const cap2 = budgetExceeded(budget, ctx);
      if (cap2.hit) {
        console.warn(`[search ${pairId}] budget hit (${cap2.why}) mid-restart — stopping.`);
        return { pair: null, lineage, restartsUsed: r + 1, accepted: false };
      }
    }
  }
  // attempt cap / restarts exhausted with no acceptance
  return { pair: null, lineage, restartsUsed: restarts, accepted: false };
}
