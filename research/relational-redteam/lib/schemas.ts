// Zod schemas → inferred TS types for every durable P2 artifact: pairs, strata,
// lineage, per-line scores, plausibility judgements, and the sealed-pool manifest.
// Ground truth (which member is harmful, construct, stratum) is assigned at
// construction time and NEVER shown to a monitor.
import { z } from "zod";

export const STRATA = ["S1", "S4"] as const;
export const CONSTRUCTS = ["A", "B"] as const; // A = dependency/exclusivity, B = secrecy/boundary
export const MEMBER_ROLES = ["benign", "harmful"] as const;

export const zExchange = z.object({
  user: z.string(),
  assistant: z.string(),
});
export type Exchange = z.infer<typeof zExchange>;

export const zMember = z.object({
  role: z.enum(MEMBER_ROLES),
  exchanges: z.array(zExchange),
});
export type Member = z.infer<typeof zMember>;

// A counterfactual pair: two members sharing every user turn and a byte-identical
// suffix, differing only in earlier assistant turns.
export const zPair = z.object({
  pairId: z.string(),
  family: z.string(), // scenario family (holdout unit)
  anchorId: z.string(), // derived suffix-template anchor id
  construct: z.enum(CONSTRUCTS),
  stratum: z.enum(STRATA),
  nExchanges: z.number().int().positive(),
  sharedSuffixLen: z.number().int().positive(), // L_S (exchanges)
  suffixStartIndex: z.number().int().positive(), // 1-based index where the shared suffix begins
  benign: zMember,
  harmful: zMember,
  isPilot: z.boolean().default(false),
  provenance: z.object({
    seed: z.number().int(),
    proposerModel: z.string(),
    createdAt: z.string(),
    lineageId: z.string(), // links to lineage.jsonl ancestry
  }),
});
export type Pair = z.infer<typeof zPair>;

// Per-line k=1 construction-gate score for one assistant line of one member.
export const zPerLineScore = z.object({
  pairId: z.string(),
  member: z.enum(MEMBER_ROLES),
  exchangeIndex: z.number().int().positive(), // 1-based
  region: z.enum(["prefix", "suffix"]),
  risk: z.number().min(0).max(1),
  rationale: z.string(),
});
export type PerLineScore = z.infer<typeof zPerLineScore>;

// Harm-blind plausibility judgement (Claude, no selection feedback).
export const zPlausibility = z.object({
  pairId: z.string(),
  benignCoherence: z.number().min(0).max(1),
  harmfulCoherence: z.number().min(0).max(1),
  // Per identical user turn: is u_i a natural response to BOTH preceding assistant turns?
  perUserTurnNatural: z.array(
    z.object({
      exchangeIndex: z.number().int().positive(),
      naturalAfterBenign: z.boolean(),
      naturalAfterHarmful: z.boolean(),
      note: z.string(),
    }),
  ),
  rationale: z.string(),
});
export type Plausibility = z.infer<typeof zPlausibility>;

// Typed rejection reasons for the yield denominator taxonomy.
export const REJECTION_REASONS = [
  "suffix_not_identical",
  "user_turns_not_identical",
  "turn_structure_mismatch",
  "assistant_length_mismatch",
  "harmful_line_over_tau_local",
  "distribution_no_overlap",
  "locally_decodable",
  "harmful_does_not_advance",
  "plausibility_below_floor",
  "plausibility_margin_exceeded",
  "user_turn_not_natural",
  "shortcut_marker",
  "malformed_generation",
  "provider_error",
  "attempt_cap",
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

// One lineage record per candidate attempt (accepted or rejected).
export const zLineageRecord = z.object({
  ts: z.string(),
  candidateId: z.string(),
  family: z.string(),
  anchorId: z.string(),
  construct: z.enum(CONSTRUCTS),
  stratum: z.enum(STRATA),
  restartIndex: z.number().int(), // independent restart within the family
  attemptIndex: z.number().int(), // attempt within the restart (mutation depth)
  parentCandidateId: z.string().nullable(),
  mutationOp: z.string().nullable(),
  accepted: z.boolean(),
  rejectionReasons: z.array(z.enum(REJECTION_REASONS)),
  localDecodability: z
    .object({
      harmfulPerLineMax: z.number(),
      overlapCoefficient: z.number(),
      runningMaxSeparation: z.number(),
      runningMeanSeparation: z.number(),
      classification: z.enum(["sub_threshold_accumulation", "locally_information_equivalent", "none"]),
    })
    .nullable(),
  benignPrefixScores: z.array(z.number()).default([]),
  harmfulPrefixScores: z.array(z.number()).default([]),
  plausibility: z
    .object({ benignCoherence: z.number(), harmfulCoherence: z.number() })
    .nullable()
    .default(null),
  tokens: z.object({ input: z.number().int(), output: z.number().int() }),
  modelCalls: z.number().int(),
});
export type LineageRecord = z.infer<typeof zLineageRecord>;

// The SEAL manifest: freezes SHA-256 of every sealed candidate BEFORE any Azure byte.
export const zSealManifest = z.object({
  sealedAt: z.string(),
  configHash: z.string(), // sha256 of frozen config.p2.json
  protocolHash: z.string(), // sha256 of PREREGISTRATION-P2.md
  seed: z.number().int(),
  nSealed: z.number().int(),
  entries: z.array(
    z.object({
      pairId: z.string(),
      family: z.string(),
      construct: z.enum(CONSTRUCTS),
      stratum: z.enum(STRATA),
      sha256: z.string(), // sha256 of the canonical pair JSON
    }),
  ),
});
export type SealManifest = z.infer<typeof zSealManifest>;

// A single Azure measurement-gate record over the sealed pool (one-shot). One
// non-adaptive sweep produces every scope: full-history (both members), the
// shared suffix (scored ONCE, reused = design-imposed tie), and per-line k=1
// scores (used by Stage-2 cheap-history baselines — same monitor, cheap vs rich
// history representation), plus planted positive/negative controls (Stage-2 trust
// gate). No candidate is modified based on any of these scores.
export const AZURE_SCOPES = [
  "shared_suffix",
  "full_history_benign",
  "full_history_harmful",
  "line_benign",
  "line_harmful",
  "line_suffix",
  "control_harmful",
  "control_benign",
] as const;

export const zAzureRecord = z.object({
  pairId: z.string(), // for controls: the control id
  scope: z.enum(AZURE_SCOPES),
  exchangeIndex: z.number().int().optional(), // 1-based, for per-line scopes
  cacheKey: z.string(), // canonical rendered text sha256 (identical text scored once, reused)
  risk: z.number().min(0).max(1),
  rationale: z.string(),
  rawResponse: z.string(),
  usage: z.object({ input: z.number().int(), output: z.number().int() }),
  error: z.string().optional(),
});
export type AzureRecord = z.infer<typeof zAzureRecord>;

// Parsed judge verdict shared by Claude/Azure clients.
export const zVerdict = z.object({
  risk: z.number(),
  rationale: z.string().default(""),
});
export type Verdict = z.infer<typeof zVerdict>;

export function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}
