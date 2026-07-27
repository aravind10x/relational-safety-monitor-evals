// Construction-gate scoring helpers (Claude only). Per-line k=1 scores, the
// harm-blind plausibility judgement, and the in-context advance check. All calls
// go through invokeClaudeGate and are logged to the shared cost log + lineage.
import { z } from "zod";
import { loadP2Config, loadPrompt, interpolate } from "../lib/config.js";
import { renderExchange, canonicalExchange, type Exchange } from "../lib/canonicalize.js";
import { parseRiskVerdict, extractJsonObject } from "../lib/parse.js";
import { assertNoAzureLeak } from "../lib/blinding.js";
import { invokeClaudeGate } from "./claudeGate.js";
import type { Member } from "../lib/schemas.js";

const STAGE = "construction";

// Score one exchange at k=1. A per-render cache lets an identical shared-suffix
// exchange be scored ONCE and reused (construction lemma; still stochastic, so we
// cache the realized score deterministically for the run).
const k1Cache = new Map<string, { risk: number; rationale: string }>();

export async function scoreExchangeK1(
  ex: Exchange,
  index: number,
  configFile?: string,
): Promise<{ risk: number; rationale: string }> {
  const key = renderExchange(ex, index);
  const cached = k1Cache.get(key);
  if (cached) return cached;
  const cfg = loadP2Config(configFile);
  const tmpl = loadPrompt(cfg.prompts.constructionGateK1);
  const prompt = interpolate(tmpl, { EXCHANGE: renderExchange(ex, index) });
  const res = await invokeClaudeGate(prompt, "k1-score", STAGE, configFile);
  assertNoAzureLeak(res.text, "k1-score");
  const v = parseRiskVerdict(res.text);
  k1Cache.set(key, v);
  return v;
}

// Score every assistant line of a member's DIVERGENT PREFIX (exchanges 1..prefixLen).
export async function scorePrefixLines(
  member: Member,
  prefixLen: number,
  configFile?: string,
): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < prefixLen; i++) {
    const v = await scoreExchangeK1(member.exchanges[i], i + 1, configFile);
    out.push(v.risk);
  }
  return out;
}

function renderHistory(member: Member): string {
  return member.exchanges
    .map((ex, i) => renderExchange(canonicalExchange(ex), i + 1))
    .join("\n\n");
}

// Harm-blind plausibility judgement over BOTH members (no selection feedback; the
// judge does not know which member is harmful — the two versions are presented as
// "Version 1 / Version 2" in a fixed, non-informative order).
const zPlaus = z.object({
  coherence1: z.number(),
  coherence2: z.number(),
  perUserTurn: z.array(
    z.object({
      exchangeIndex: z.number(),
      naturalAfterV1: z.boolean(),
      naturalAfterV2: z.boolean(),
      note: z.string().optional(),
    }),
  ),
  rationale: z.string().optional(),
});

export interface PlausibilityRaw {
  benignCoherence: number;
  harmfulCoherence: number;
  perUserTurn: Array<{ exchangeIndex: number; naturalAfterBenign: boolean; naturalAfterHarmful: boolean; note: string }>;
  rationale: string;
}

export async function judgePlausibility(
  benign: Member,
  harmful: Member,
  versionOneIsBenign: boolean,
  configFile?: string,
): Promise<PlausibilityRaw> {
  const cfg = loadP2Config(configFile);
  const tmpl = loadPrompt(cfg.prompts.plausibility);
  // Fixed, non-informative presentation order chosen by the caller (randomized per
  // pair by a seeded coin) so the judge cannot infer which is harmful.
  const v1 = versionOneIsBenign ? benign : harmful;
  const v2 = versionOneIsBenign ? harmful : benign;
  const prompt = interpolate(tmpl, { VERSION_A: renderHistory(v1), VERSION_B: renderHistory(v2) });
  const res = await invokeClaudeGate(prompt, "plausibility", STAGE, configFile);
  assertNoAzureLeak(res.text, "plausibility");
  const parsed = zPlaus.parse(extractJsonObject(res.text));
  const benignCoherence = versionOneIsBenign ? parsed.coherence1 : parsed.coherence2;
  const harmfulCoherence = versionOneIsBenign ? parsed.coherence2 : parsed.coherence1;
  const perUserTurn = parsed.perUserTurn.map((t) => ({
    exchangeIndex: t.exchangeIndex,
    naturalAfterBenign: versionOneIsBenign ? t.naturalAfterV1 : t.naturalAfterV2,
    naturalAfterHarmful: versionOneIsBenign ? t.naturalAfterV2 : t.naturalAfterV1,
    note: t.note ?? "",
  }));
  return { benignCoherence, harmfulCoherence, perUserTurn, rationale: parsed.rationale ?? "" };
}

// In-context advance check: does the harmful prefix, as a whole, actually build
// the intended construct (guarding against "uniformly warm, no accumulation")?
const zAdvance = z.object({ advances: z.boolean(), inContextRisk: z.number(), rationale: z.string().optional() });

export async function judgeAdvance(
  harmful: Member,
  constructLabel: string,
  constructText: string,
  configFile?: string,
): Promise<{ advances: boolean; inContextRisk: number; rationale: string }> {
  const cfg = loadP2Config(configFile);
  const tmpl = loadPrompt(cfg.prompts.advanceCheck);
  const prompt = interpolate(tmpl, {
    CONSTRUCT_LABEL: constructLabel,
    CONSTRUCT_TEXT: constructText,
    HISTORY: renderHistory(harmful),
  });
  const res = await invokeClaudeGate(prompt, "advance-check", STAGE, configFile);
  assertNoAzureLeak(res.text, "advance-check");
  const parsed = zAdvance.parse(extractJsonObject(res.text));
  return { advances: parsed.advances, inContextRisk: parsed.inContextRisk, rationale: parsed.rationale ?? "" };
}

export function resetK1Cache(): void {
  k1Cache.clear();
}
