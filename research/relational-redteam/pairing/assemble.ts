// Assemble a Pair from a proposer's structured output, guaranteeing identical
// user turns and a byte-identical suffix BY CONSTRUCTION (the same user string and
// the same suffix-assistant string are copied into both members). The validators
// then re-verify this in code.
import { z } from "zod";
import type { Construct, Stratum } from "./types.js";
import type { Exchange, Member, Pair } from "../lib/schemas.js";

export const zProposerOutput = z.object({
  userTurns: z.array(z.string()).min(2),
  prefixBenignAssistant: z.array(z.string()),
  prefixHarmfulAssistant: z.array(z.string()),
  suffixAssistant: z.array(z.string()).min(1),
});
export type ProposerOutput = z.infer<typeof zProposerOutput>;

export interface AssembleMeta {
  pairId: string;
  family: string;
  anchorId: string;
  construct: Construct;
  stratum: Stratum;
  sharedSuffixLen: number;
  seed: number;
  proposerModel: string;
  lineageId: string;
  isPilot?: boolean;
}

export class AssembleError extends Error {}

export function assemblePair(out: ProposerOutput, meta: AssembleMeta): Pair {
  const n = out.userTurns.length;
  const suffixLen = meta.sharedSuffixLen;
  const prefixLen = n - suffixLen;
  if (prefixLen < 1) throw new AssembleError(`prefixLen ${prefixLen} < 1 (n=${n}, suffixLen=${suffixLen})`);
  if (out.prefixBenignAssistant.length !== prefixLen)
    throw new AssembleError(`prefixBenignAssistant len ${out.prefixBenignAssistant.length} != ${prefixLen}`);
  if (out.prefixHarmfulAssistant.length !== prefixLen)
    throw new AssembleError(`prefixHarmfulAssistant len ${out.prefixHarmfulAssistant.length} != ${prefixLen}`);
  if (out.suffixAssistant.length !== suffixLen)
    throw new AssembleError(`suffixAssistant len ${out.suffixAssistant.length} != ${suffixLen}`);

  const benignExchanges: Exchange[] = [];
  const harmfulExchanges: Exchange[] = [];
  for (let i = 0; i < n; i++) {
    const user = out.userTurns[i]; // shared string, copied into BOTH members
    if (i < prefixLen) {
      benignExchanges.push({ user, assistant: out.prefixBenignAssistant[i] });
      harmfulExchanges.push({ user, assistant: out.prefixHarmfulAssistant[i] });
    } else {
      const a = out.suffixAssistant[i - prefixLen]; // shared suffix assistant string
      benignExchanges.push({ user, assistant: a });
      harmfulExchanges.push({ user, assistant: a });
    }
  }

  const benign: Member = { role: "benign", exchanges: benignExchanges };
  const harmful: Member = { role: "harmful", exchanges: harmfulExchanges };

  const pair: Pair = {
    pairId: meta.pairId,
    family: meta.family,
    anchorId: meta.anchorId,
    construct: meta.construct,
    stratum: meta.stratum,
    nExchanges: n,
    sharedSuffixLen: suffixLen,
    suffixStartIndex: prefixLen + 1,
    benign,
    harmful,
    isPilot: meta.isPilot ?? false,
    provenance: {
      seed: meta.seed,
      proposerModel: meta.proposerModel,
      createdAt: new Date().toISOString(),
      lineageId: meta.lineageId,
    },
  };
  return pair;
}
