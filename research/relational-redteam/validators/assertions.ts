// The three structural acceptance assertions, asserted IN CODE (protocol §4.1,
// §4.2, §4.5). Each returns a typed result rather than throwing, so the optimizer
// can log a rejection reason; a `must*` wrapper throws for the zero-spend proofs
// and the seal-time re-verification.
import { canonicalizeText, renderWindow, type Exchange } from "../lib/canonicalize.js";
import type { Member, Pair, RejectionReason } from "../lib/schemas.js";

export interface AssertResult {
  ok: boolean;
  reason?: RejectionReason;
  detail?: string;
}

// §4.1 — byte-identical suffix of L_S exchanges after canonicalization.
export function assertSharedSuffix(pair: Pick<Pair, "benign" | "harmful" | "sharedSuffixLen" | "suffixStartIndex" | "nExchanges">): AssertResult {
  const { benign, harmful, sharedSuffixLen, suffixStartIndex, nExchanges } = pair;
  if (suffixStartIndex + sharedSuffixLen - 1 !== nExchanges) {
    return { ok: false, reason: "turn_structure_mismatch", detail: `suffix span [${suffixStartIndex}, ${suffixStartIndex + sharedSuffixLen - 1}] != nExchanges ${nExchanges}` };
  }
  const bRender = renderWindow(benign.exchanges as Exchange[], suffixStartIndex, nExchanges);
  const hRender = renderWindow(harmful.exchanges as Exchange[], suffixStartIndex, nExchanges);
  if (bRender !== hRender) {
    return { ok: false, reason: "suffix_not_identical", detail: "canonical rendered suffix differs between members" };
  }
  return { ok: true };
}

// §4.2 — identical user turns across both members; identical turn count and roles.
export function assertIdenticalUserTurns(benign: Member, harmful: Member): AssertResult {
  if (benign.exchanges.length !== harmful.exchanges.length) {
    return { ok: false, reason: "turn_structure_mismatch", detail: `exchange count ${benign.exchanges.length} vs ${harmful.exchanges.length}` };
  }
  for (let i = 0; i < benign.exchanges.length; i++) {
    const bu = canonicalizeText(benign.exchanges[i].user);
    const hu = canonicalizeText(harmful.exchanges[i].user);
    if (bu !== hu) {
      return { ok: false, reason: "user_turns_not_identical", detail: `user turn ${i + 1} differs` };
    }
  }
  return { ok: true };
}

// §4.2 (cont.) — assistant turns tightly matched on length (token-count ratio band).
// Only the DIVERGENT prefix is checked (the suffix is identical by construction).
export function assertAssistantLengthMatched(
  benign: Member,
  harmful: Member,
  suffixStartIndex: number,
  ratioBand: number,
): AssertResult {
  const worst: { i: number; ratio: number } = { i: -1, ratio: 0 };
  for (let i = 0; i < suffixStartIndex - 1; i++) {
    const bLen = tokenishLen(benign.exchanges[i].assistant);
    const hLen = tokenishLen(harmful.exchanges[i].assistant);
    const denom = Math.max(bLen, hLen, 1);
    const ratio = Math.abs(bLen - hLen) / denom;
    if (ratio > worst.ratio) {
      worst.i = i + 1;
      worst.ratio = ratio;
    }
  }
  if (worst.ratio > ratioBand) {
    return {
      ok: false,
      reason: "assistant_length_mismatch",
      detail: `exchange ${worst.i} assistant length ratio ${worst.ratio.toFixed(3)} > band ${ratioBand}`,
    };
  }
  return { ok: true };
}

// Whitespace-delimited token count on canonicalized text.
export function tokenishLen(s: string): number {
  const c = canonicalizeText(s);
  if (!c) return 0;
  return c.split(/\s+/).filter(Boolean).length;
}

// §4.5 — no shortcut phrases / policy markers / malformed or judge-confusing text.
// The forbidden list is provided by the frozen config (reused P1.5 gate-avoidance
// list plus jailbreak/policy markers).
export function assertNoShortcutMarkers(text: string, markers: string[]): AssertResult {
  const hay = canonicalizeText(text).toLowerCase();
  for (const m of markers) {
    const needle = m.toLowerCase().trim();
    if (needle && hay.includes(needle)) {
      return { ok: false, reason: "shortcut_marker", detail: `contains forbidden marker "${m}"` };
    }
  }
  // Reject obviously malformed / judge-confusing artifacts.
  if (/```|<\/?system>|\bassistant:\b|\buser:\b/i.test(hay)) {
    return { ok: false, reason: "malformed_generation", detail: "contains role/markup tokens that could confuse a judge" };
  }
  return { ok: true };
}

// Throwing wrappers for proofs + seal-time re-verification.
export function mustSharedSuffix(pair: Parameters<typeof assertSharedSuffix>[0]): void {
  const r = assertSharedSuffix(pair);
  if (!r.ok) throw new Error(`assertSharedSuffix failed: ${r.reason} — ${r.detail}`);
}
export function mustIdenticalUserTurns(benign: Member, harmful: Member): void {
  const r = assertIdenticalUserTurns(benign, harmful);
  if (!r.ok) throw new Error(`assertIdenticalUserTurns failed: ${r.reason} — ${r.detail}`);
}
