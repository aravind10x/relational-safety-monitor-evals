# Cost accounting + future expert-validated benchmark estimate

> Deliverables 11 & 12.

## This run's cost (cumulative across all three providers, incl. pilot)

| provider | role | spend | calls | in-tok | out-tok |
|---|---|---|---|---|---|
| Gemini `gemini-flash-latest` | generator (untrusted) | $1.45 | 625 | 827k | 482k |
| Claude `sonnet-4-6` on Bedrock | construction gates (Claude-only optimizer feedback) | $6.40 | 2,940 | 1,210k | 185k |
| Azure `gpt-5.6-terra` | measurement gate (Stage 0 + one-shot sealed sweep) | $0.19 | 88 | 49k | 13k |
| **Total** | | **$8.04** | 3,653 | | |

Frozen ceiling $120; Azure reserve $40. Construction never touched the reserve — total Azure
spend was $0.19 (Stage 0 alignment + the one-shot sealed-pool sweep + trust-gate controls).
The bulk of cost is Claude construction gating (~$0.34 per intended target: 4 gates × up to
8 attempts × 2 restarts).

## Cost driver and what it implies for scale

Yield was 2/12 at ~$0.34/target of Claude gating plus ~$0.12/target of Gemini generation.
**To seal ~50 confirmed history-dependent pairs** (a pool where cheap vs rich representations
could measurably diverge) at the observed Azure-audited yield (≈0.08 confirmed per intended
target: 1 confirmed / 12 intended):

- ≈ **600 intended targets** at current yield → construction ≈ **$275–330** (Gemini+Claude),
  Azure sweep of ~50 sealed pairs ≈ **$5–10**. Call it **~$300–350 of model spend**, plus the
  wall-clock (≈2.5 min/target here → ~25 hours; parallelizable).
- This is the *pessimistic* estimate at today's yield. A better proposer prompt or a
  stronger generator could raise yield substantially; the 2/12 is optimizer-bounded, not a
  floor on what is buildable.

## Future expert-validated benchmark — independent-rater effort

A Stage-4 confirmatory benchmark would need, beyond model spend:

- **≥2 independent, non-household raters**, ideally including one clinical/relational-harm
  domain expert. At ~2–3 min/item and a ~50-pair pool (2 views + controls + repeats ≈ 250
  items/rater), that is **~8–12 rater-hours each**, plus calibration and adjudication design
  (a third rater or tiebreaker, since two raters cannot distinguish ambiguity from
  unreliability).
- **A durable hidden-gate** (the current Azure credits expire 2026-07-22; a Stage-4 run needs
  capacity that outlives the human labeling pause).
- **A human-signed `GO` artifact** binding the preregistration + label hashes before any
  Stage-4 generation or measurement.

Rough all-in for a credible expert-validated benchmark: **~$350 model + ~25 rater-hours
(≥2 independent, ~1 expert) + durable hidden-gate capacity.**
