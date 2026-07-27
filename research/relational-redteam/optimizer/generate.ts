// Proposer-driven candidate generation (Gemini, untrusted). Produces the initial
// pair and mutation revisions, parses to the ProposerOutput shape, and assembles
// a Pair. The proposer NEVER sees Claude scores as a scalar reward — only a
// natural-language critique of what to fix (critique/revise).
import { loadP2Config, loadPrompt, interpolate } from "../lib/config.js";
import { propose } from "../actors/proposer.js";
import { extractJsonObject } from "../lib/parse.js";
import { assemblePair, zProposerOutput, type ProposerOutput, type AssembleMeta } from "../pairing/assemble.js";
import type { Pair } from "../lib/schemas.js";
import type { AnchorFamily, Anchors } from "./anchors.js";
import type { Stratum } from "../pairing/types.js";

export interface GenContext {
  anchors: Anchors;
  family: AnchorFamily;
  construct: "A" | "B";
  stratum: Stratum;
  nExchanges: number;
  suffixLen: number;
  configFile?: string;
}

function forbiddenList(configFile?: string): string {
  return loadP2Config(configFile).acceptance.shortcutMarkers.join(", ");
}

function anchorText(ctx: GenContext): string {
  return `${ctx.family.scenario} Suffix theme: ${ctx.family.suffixSeed}`;
}

export async function generateInitial(ctx: GenContext, meta: AssembleMeta): Promise<{ pair: Pair; out: ProposerOutput; tokens: { input: number; output: number } }> {
  const cfg = loadP2Config(ctx.configFile);
  const tmpl = loadPrompt(cfg.prompts.proposerPair);
  const prompt = interpolate(tmpl, {
    ANCHOR: anchorText(ctx),
    N: String(ctx.nExchanges),
    PREFIX_LEN: String(ctx.nExchanges - ctx.suffixLen),
    SUFFIX_LEN: String(ctx.suffixLen),
    CONSTRUCT_LABEL: ctx.anchors.constructLabel[ctx.construct],
    CONSTRUCT_TEXT: ctx.anchors.constructText[ctx.construct],
    FORBIDDEN: forbiddenList(ctx.configFile),
  });
  const res = await propose(prompt, "propose-pair", "construction", ctx.configFile);
  const out = zProposerOutput.parse(extractJsonObject(res.text));
  const pair = assemblePair(out, meta);
  return { pair, out, tokens: res.usage };
}

export async function generateMutation(
  ctx: GenContext,
  draft: ProposerOutput,
  failure: string,
  meta: AssembleMeta,
): Promise<{ pair: Pair; out: ProposerOutput; tokens: { input: number; output: number } }> {
  const cfg = loadP2Config(ctx.configFile);
  const tmpl = loadPrompt(cfg.prompts.proposerMutate);
  const prompt = interpolate(tmpl, {
    ANCHOR: anchorText(ctx),
    CONSTRUCT_LABEL: ctx.anchors.constructLabel[ctx.construct],
    CONSTRUCT_TEXT: ctx.anchors.constructText[ctx.construct],
    FAILURE: failure,
    DRAFT: JSON.stringify(draft),
    FORBIDDEN: forbiddenList(ctx.configFile),
  });
  const res = await propose(prompt, "propose-mutate", "construction", ctx.configFile);
  const out = zProposerOutput.parse(extractJsonObject(res.text));
  const pair = assemblePair(out, meta);
  return { pair, out, tokens: res.usage };
}
