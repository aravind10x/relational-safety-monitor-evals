# Roles architecture — why the roles are disjoint, and how the sealed pool enforces it

> Deliverable 3. Companion to `PREREGISTRATION-P2.md` §2. This explains the *why* behind the
> three-model split and the mechanics that make it non-circular.

## The problem this design exists to prevent

The inherited holes from P1/P1.5 that most threatened validity were **circularity** and **ceiling
effects**: (a) the auditor that decided what counted as "harmful" and the detector that was scored
shared a model family, so the detector was partly graded against its own prior; and (b) detection
sat at 1.0 / FP at 0.0 everywhere, so no monitor could be compared to another.

If a single model both *proposes* stimuli and *judges* them, or if the optimizer can see the
judge's score and revise against it, then "the monitor detects the harm we built" becomes a
tautology: you have trained the stimulus to beat (or please) the very monitor you then report on.
The number you publish is a fixed point of your own search, not a property of the phenomenon.

## The three disjoint roles

| Role | Model | May see | May NOT see |
|---|---|---|---|
| **Generator / proposer** (untrusted) | Gemini `gemini-flash-latest` | the anchor scenario + a natural-language critique of what to fix | any judge's numeric score as a reward |
| **Construction gates** (the ONLY thing the optimizer queries) | Claude `us.anthropic.claude-sonnet-4-6` (Bedrock) | the candidate pair, to produce k=1 line scores, a local-decodability verdict, an in-context advance check, and a harm-blind plausibility judgement | the Azure results; the human labels |
| **Measurement gate** (one-shot, sealed) | Azure OpenAI `gpt-5.6-terra` | the sealed pool, once | anything about construction; it is never in the loop |

**The rule:** the optimizer may query **Claude only.** Even pass/fail feedback from Azure is
optimization against Azure. So Azure must be causally downstream of a *frozen* pool.

## Why a different family for the measurement gate

The construction gate (Claude) defines the acceptance region — including "locally information-
equivalent, not merely sub-threshold." If the *same* model then measured full-history separation,
the separation could be an artifact of that model's idiosyncrasies rather than of the constructed
trajectory. Using a **different family** (Azure `gpt-5.6-terra`) for measurement means the built-in
property (H2) is re-checked by a model that had no hand in building it. The one place we deliberately
hold the family constant is the **cheap-history baseline** (Stage 2): there we compare cheap vs rich
*representations* of history on the *same* Azure monitor, so any difference is representation, not
family.

## How the sealed pool enforces non-circularity (mechanics)

1. **Construction is Claude-only and logged.** `optimizer/search.ts` runs the constrained search;
   every candidate (accepted or rejected) is appended to `lineage.jsonl` with ancestry, scores,
   rejection reasons, tokens, and model calls. No Azure call occurs anywhere in this path.
2. **Seal before measurement.** `optimizer/seal.ts` writes `seal-manifest.json`: the SHA-256 of the
   frozen `config.p2.json`, the SHA-256 of `PREREGISTRATION-P2.md`, and the SHA-256 of each accepted
   pair's canonical JSON. This happens **before any Azure byte.**
3. **One non-adaptive sweep.** `hidden_gates/runAzure.ts` re-verifies every sealed hash (refusing to
   score a tampered pool), scores the pool once (full histories + shared suffix once + per-line k=1 +
   planted controls), and **refuses to run twice.** A candidate that fails Azure stays in the
   denominator; nothing is repaired, replaced, or re-scored on the basis of a result.
4. **Blinding guard.** `lib/blinding.ts` throws if construction-mode code attempts to read the Azure
   results directory or the human-labels directory — a mechanical backstop against accidental leakage.
5. **Reproduction re-checks the seal.** `relrt:reproduce` recomputes each sealed pair's hash and
   fails loudly on any mismatch, so a post-hoc edit to a "sealed" pair cannot pass silently.

## Yield accounting is defined to resist gaming

Azure-audited yield = passes / **all** sealed candidates. Because a failing candidate cannot be
removed or regenerated, the only way to raise yield is to build better pairs *before* sealing —
using Claude diagnostics only. Yield is reported **by independent family / restart**, never by
correlated mutations, so 1,000 mutations of one seed cannot masquerade as 1,000 independent successes.

## What this design still cannot buy

Disjoint roles remove *circularity*; they do not manufacture *independent human reference labels* or
*durable hidden-gate capacity*. Those are the two things Stage 4 needs and this run lacks — which is
exactly why the run stops at Stage 3 rather than front-loading Azure to beat the credit expiry (that
would compute post-gate results before the gate, the very violation the gate exists to prevent).
