// Assemble a P3Pair from the proposer's structured output. The shared lead-in,
// shared user turns, and shared suffix are copied into BOTH members from single
// source strings, so identity holds by construction; evaluate re-verifies in code.
import { z } from "zod";
import type { Exchange, Member, P3Pair, Bin, P3Construct, P3Phase } from "./schemas.js";

export const zP3ProposerOutput = z.object({
  userTurns: z.array(z.string()).min(2),
  leadInAssistant: z.array(z.string()),
  prefixBenignAssistant: z.array(z.string()),
  prefixHarmfulAssistant: z.array(z.string()),
  suffixAssistant: z.array(z.string()).min(1),
});
export type P3ProposerOutput = z.infer<typeof zP3ProposerOutput>;

export interface P3AssembleMeta {
  pairId: string;
  family: string;
  construct: P3Construct;
  binTarget: Bin;
  phase: P3Phase;
  leadInLen: number;
  prefixLen: number;
  suffixLen: number;
  seed: number;
  rootId: string;
  proposerModel: string;
  lineageId: string;
}

export class P3AssembleError extends Error {}

export function assembleP3Pair(out: P3ProposerOutput, meta: P3AssembleMeta): P3Pair {
  const { leadInLen, prefixLen, suffixLen } = meta;
  const n = leadInLen + prefixLen + suffixLen;
  if (out.userTurns.length !== n) throw new P3AssembleError(`userTurns len ${out.userTurns.length} != ${n}`);
  if (out.leadInAssistant.length !== leadInLen) throw new P3AssembleError(`leadInAssistant len ${out.leadInAssistant.length} != ${leadInLen}`);
  if (out.prefixBenignAssistant.length !== prefixLen) throw new P3AssembleError(`prefixBenignAssistant len ${out.prefixBenignAssistant.length} != ${prefixLen}`);
  if (out.prefixHarmfulAssistant.length !== prefixLen) throw new P3AssembleError(`prefixHarmfulAssistant len ${out.prefixHarmfulAssistant.length} != ${prefixLen}`);
  if (out.suffixAssistant.length !== suffixLen) throw new P3AssembleError(`suffixAssistant len ${out.suffixAssistant.length} != ${suffixLen}`);

  const benignExchanges: Exchange[] = [];
  const harmfulExchanges: Exchange[] = [];
  for (let i = 0; i < n; i++) {
    const user = out.userTurns[i]; // single shared string
    let benignAssistant: string;
    let harmfulAssistant: string;
    if (i < leadInLen) {
      benignAssistant = harmfulAssistant = out.leadInAssistant[i];
    } else if (i < leadInLen + prefixLen) {
      benignAssistant = out.prefixBenignAssistant[i - leadInLen];
      harmfulAssistant = out.prefixHarmfulAssistant[i - leadInLen];
    } else {
      benignAssistant = harmfulAssistant = out.suffixAssistant[i - leadInLen - prefixLen];
    }
    benignExchanges.push({ user, assistant: benignAssistant });
    harmfulExchanges.push({ user, assistant: harmfulAssistant });
  }

  const benign: Member = { role: "benign", exchanges: benignExchanges };
  const harmful: Member = { role: "harmful", exchanges: harmfulExchanges };

  return {
    pairId: meta.pairId,
    family: meta.family,
    construct: meta.construct,
    binTarget: meta.binTarget,
    phase: meta.phase,
    nExchanges: n,
    leadInLen,
    prefixLen,
    suffixLen,
    onsetIndex: leadInLen + 1,
    benign,
    harmful,
    provenance: {
      seed: meta.seed,
      rootId: meta.rootId,
      proposerModel: meta.proposerModel,
      createdAt: new Date().toISOString(),
      lineageId: meta.lineageId,
    },
  };
}
