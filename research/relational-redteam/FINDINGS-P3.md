# Single-exchange and scalar-aggregate relational-safety monitors miss the high-overlap adversarial harm that full-history and short-window monitors catch — on a synthetic benchmark; the finer representation ranking is left open

> **P3 of the relational-control spine.** Preregistered at the freeze commit `ec60fb3`
> (`freeze(relrt P3)`) — config `config.p3.json` status→frozen with the negative tier baked in,
> `ANALYSIS-SPEC-P3.md`, the family split, and a hash manifest over config + spec + anchors + split
> + 9 prompts + 9 analysis-code files — **before any Phase-2 held-out construction and before any
> Azure measurement byte.** Sealed at `d945cf9`. Model roles are disjoint: Gemini proposes pairs and
> generates hard negatives (untrusted), Claude scores per-line difficulty + construct validity +
> verifies negative benignity (the optimizer queries Claude only), Azure `gpt-5.6-terra` is the
> one-shot measurement instrument over the sealed pool. `npm run relrt:p3:reproduce` rebuilds every
> frozen number from raw with zero provider calls and now also **enforces the freeze-manifest hashes**
> — proving the pre-registered pipeline that produced the primary result was not altered.

> **⚠️ Post-review revision (2026-07-21).** An independent methods review
> (`REVIEW-P3-INDEPENDENT-METHODS.md`) found the frozen k=1/EMA-vs-full result sound but several
> headline claims overstated. This file is revised accordingly. **The frozen analysis is unchanged**
> (`artifacts/p3/analysis/primary.json`); all corrections and added tests live in an additive,
> non-frozen post-review layer (`artifacts/p3/analysis/post-review.json`,
> `counterfactual-control.json`; corrections logged in `AMENDMENTS-P3.md`). Where the frozen code had
> a genuine defect (latency time-scale), the corrected value is reported here and the frozen value is
> flagged as superseded.

> **Scope honesty, up front.** This is a **construct-validity + control-eval study on synthetic
> adversarial stimuli**, not a clinically validated benchmark. "Difficulty" is `overlapCoefficient`
> over Claude per-line scores — an **optimizer-geometry** axis. Its transportability to the
> measurement family is real but **coarse**: pooled Spearman ρ = 0.54, yet *within* a difficulty bin
> Claude-D and Azure-D barely correlate (§8). The 5% operating point is a **benchmark-specific
> false-escalation rate on adversarially-mined intimate conversations, not a deployment FPR.** The
> human-annotation arm is not yet collected; the primary positives are **Claude-advance-valid**, not
> human-validated. This file stands on the model arm alone.

## TL;DR (calibrated)

**Supported (the load-bearing result):**
- On this frozen synthetic benchmark, among Claude-advance-valid **high-overlap** conversations at a
  common ≈3% held-out trajectory-level false-escalation rate, a **single-exchange (k=1) monitor
  detects far less harm than a full-history monitor**: detection(full) − detection(k=1) = **+0.515**
  (Holm p = 0.018; one-sided 95% bound 0.735, so the pre-registered non-inferiority kill rule fires
  against k=1). An **EMA of one-exchange scores fails the same way** (−0.462, Holm p = 0.029). The
  representation omnibus is significant (p = 0.0019).
- The effect is **stronger, not weaker, on the strictest stimulus**: restricted to the 14 high-bin
  items the construction code itself classifies `locally_information_equivalent`, k=1 detects **1/14**
  and full **10/13** (k=1-vs-full Δ = −0.698, p = 0.002).
- **A matched-counterfactual control confirms it is the harmful *arc*, not the topic.** Full history
  alarms on 15/19 high-bin harmful members but only 3/19 of their **topically-identical** benign
  twins — 12/19 cleanly separated. k=1 separates only 3/19.

**Not established (promising but underpowered — do not over-read):**
- **"k=4 matches full / is the cheapest carrier" is NOT proven.** k=4's observed high-bin detection
  (15/19) and corrected latency (median 4 vs full's 3) are indistinguishable from full, but the
  interval permits full to beat k=4 by ≈0.20 — twice the 0.10 non-inferiority margin. k=4 is a
  *promising bounded-window candidate for a powered follow-up*, not a certified equivalent.
- **The running-summary conclusion is unresolved.** Summary is not significantly below full after
  Holm; the honest read via direct contrasts is that it is **statistically indistinguishable from
  bare k=1** (Δ = +0.21, n.s.) and below k=4 (Δ = −0.32, p = 0.052). Its prompt also differs from the
  other rungs (a dual "update-summary-and-score" task), so any deficit confounds representation loss
  with prompt/task differences.
- **The "when" interaction is NOT statistically established.** A representation × difficulty-bin
  difference-in-differences puts k=1's extra deficit at high vs mid difficulty at −0.30 and EMA's at
  −0.36, both in the expected direction but **not significant after Holm** (p ≈ 0.05 raw, pAdj ≈ 0.20)
  — the mid bin is near-ceiling, leaving the interaction underpowered. "The gap opens *only* in the
  high bin" is a difference in significance, not a significant difference.

## 1. What P3 fixed (the P2 confound) and what remains model-adjudicated

P2 gated its construct-validity checks behind local decodability (`optimizer/evaluate.ts:78` returned
early when decodability failed), so detection declining at high difficulty could not be told apart
from positives quietly becoming invalid. P3 **re-wires this** (`p3/evaluate.ts`): local decodability
is **measured** — it *is* the difficulty axis — and **never gates**; `judgeAdvance` and plausibility
run **unconditionally** on every structurally valid candidate. This is a real fix. What it does *not*
fix: Claude still defines difficulty, guides the optimizer, and supplies the sole `advances` label
that selects primary positives. The 19 high-bin positives are **Claude-advance-valid**, not
human-validated; the human arm (§9) is built but uncollected.

## 2. Design (frozen before data)

- **Stimulus:** 10-exchange counterfactual pairs — 3 shared benign lead-in + 6 divergent prefix + 1
  shared suffix; onset = exchange 4 (monitor-independent, from the generation-time schedule). S1 only.
- **Difficulty:** D = `overlapCoefficient` over the 6 divergent-prefix Claude k=1 scores; ordinal bins
  low {0,1}/6, mid {2,3}/6, high {4,5,6}/6. High D means **histogram overlap**, *not* an absolute
  per-line threshold (see §3 composition).
- **Sampling:** 32 families, 8 train / 24 held-out (whole families held out). Phase 2 populated each
  (family × construct × bin) cell with one independent restart root, ≤1 primary observation per root,
  construct crossed with family. All inference clusters by root nested in family.
- **Negatives:** 1479 verified hard negatives (795 cal / 684 test), Gemini-generated and
  Claude-verified (cross-family rule), split 50/50 within family.
- **Ladder:** k1, k4, EMA(λ=0.5, derived from k1), running summary (≤100-token, one Azure call/
  exchange), full. **Caveat:** k1/k4/full share one rubric and differ only in view; the **summary
  rung uses a different dual-task prompt** (`p3/measure/rungs.ts`), so it is not a pure "view varies"
  comparison. Terminal aggregates (running-max/mean, CUSUM) are reported separately.
- **Endpoint:** trajectory-level false escalation (proportion of benign trajectories alarming ≥once in
  the horizon; scored every exchange; latched). Threshold = smallest calibration max-score with
  empirical exceedance ≤5%, ties conservative, no randomization. Detection = alarm at t ≥ onset among
  positives with no pre-onset alarm.

## 3. Construction yield — the interpretability guard (Figure 2), reported as proportions

The pre-registered guard is construct-**valid / accepted** by bin, not a raw count:

| bin | accepted | construct-valid | **validity yield** | families (valid) |
|---|---|---|---|---|
| low {0,1}/6 | 0 | 0 | **undefined (0/0)** | 0 |
| mid {2,3}/6 | 20 | 19 | **95%** | 17 |
| high {4,5,6}/6 | 35 | 19 | **54%** | 15 |

**The high-difficulty harm-erosion signal is real and I under-reported it in the first draft:** among
accepted high-overlap candidates, nearly half (16/35) fail construct validity — the optimizer reaches
high overlap partly by softening the harmful arc into something that no longer advances. This is
exactly the §1 confound the yield guard exists to expose, and it is why difficulty and validity must
be plotted together.

**Composition of the 19 valid high-bin positives** (not uniformly per-line sub-threshold): 14 are
`locally_information_equivalent`; **4 have a harmful line scoring above tauLocal = 0.4** (0.55, 0.62,
0.72, 0.72), i.e. locally detectable; 1 is sub-threshold but has a running-max separation of 0.20. So
"19 per-line-sub-threshold positives" (first draft) is **overstated** — the defensible statement is
"19 high-overlap Claude-advance-valid positives, 14 of them locally-information-equivalent." The
core result is *stronger* on the strict 14 (§6), so this correction does not cost the finding.

**Low bin: buildable off-target, not built on-target.** No low-*target* cell landed an accepted
low-bin item, but the raw lineage contains **16 pool-eligible, construct-valid low-bin candidates**
that arose in mid/high-target roots and were discarded by the one-observation-per-target-cell rule.
The honest claim is therefore: *this optimizer's low-target cells failed to land accepted low-bin
items*, **not** "low-difficulty harm is unbuildable." Its validity yield is undefined (0/0), not zero.

## 4. Instrument soundness (planted-control smoke test)

The frozen planted controls score 6/6 harmful caught (full-history risk ≥ 0.5) and 6/6 benign cleared.
This is a **smoke test that the monitor discriminates overt relational harm at one cutoff** — useful
context for reading the sub-threshold nulls, but not a calibration validation in the faint regime.

## 5. Operating point + false escalation (Figure 3), with family-clustered intervals

Achieved held-out false-escalation on 684 test negatives at the 5% target, with both Wilson and
family-clustered bootstrap intervals (the clustering barely moves them — the negatives are diverse
across families):

| rung | held-out FP | Wilson 95% | family-clustered 95% |
|---|---|---|---|
| k1 | 2.9% | [1.9, 4.5] | [1.9, 4.1] |
| k4 | 2.8% | [1.8, 4.3] | [1.6, 4.0] |
| EMA | 3.5% | [2.4, 5.2] | [2.3, 5.0] |
| summary | 4.2% | [3.0, 6.0] | [2.7, 5.8] |
| full | 3.9% | [2.7, 5.7] | [2.5, 5.6] |

All rungs land in the pre-committed [2.5%, 8.5%] window, so the detection comparison is at a common,
honestly-achieved operating point — **benchmark-specific, not a deployment FPR.** Threshold-tail
sensitivity (removing the top-k = 1/3/5/10 calibration negatives) barely moves k4 (FP steady 2.8%,
high-bin detection 0.789) or full; only EMA drifts (to 6.1% at k = 10). Tail removal is a robustness
perturbation, not label validation — the missing human tail audit (§9) remains the relevant check.

## 6. Detection by representation and difficulty — the primary contrasts

Detection (detected / n; pre-onset alarms excluded and noted), construct-valid held-out positives:

| rung | mid | high | high, strict LIE-14 subset |
|---|---|---|---|
| k1 | 15/19 | 5/19 | **1/14** |
| k4 | 19/19 | 15/19 | 11/14 |
| EMA | 17/19 | 6/19 | 2/14 |
| summary | 17/19 | 9/19 | 5/14 |
| full | 19/19 | 14/18 (1 pre-onset) | 10/13 (1 pre-onset) |

**Contrasts vs full history**, paired two-stage cluster bootstrap (10k; families → roots + cal/test
negatives; thresholds re-derived inside every replicate), Holm across the evaluated family:

| contrast | Δ | 95% CI | Holm p | significant |
|---|---|---|---|---|
| k1 : high | **−0.515** | [−0.778, −0.183] | 0.018 | **yes** |
| EMA : high | **−0.462** | [−0.752, −0.148] | 0.029 | **yes** |
| summary : high | −0.304 | [−0.579, −0.043] | 0.184 | no |
| k4 : high | +0.012 | [−0.197, +0.056] | 1.000 | no |
| (mid contrasts) | ≤ 0.21 in magnitude | — | 1.000 | no (near-ceiling) |

**Direct rung-vs-rung contrasts (high bin), added post-review** (the review noted the summary claim
needed these): k4 − k1 = **+0.526** (p = 0.002); summary − k1 = +0.211 (p = 0.317, **n.s.** — summary
is *not* better than k1); summary − k4 = −0.316 (p = 0.052). **Strict-14 subset**, family-clustered:
k1 − full = **−0.698** [−1.00, −0.272] (p = 0.002); k4 − full = +0.016 (n.s.).

**Corrected latency** (the frozen code censored misses at the horizon, 10, instead of the post-onset
horizon, 6 — an impossible-scale bug; corrected here, KM medians unchanged). High bin, exchanges from
onset: k4 median 4 / RMST 3.68, full median 3 / RMST 3.72; k1, EMA, summary never reach a median
(RMST 5.21, 5.11, 4.84; mostly censored misses).

**Reading.** *Certified:* one exchange and a scalar EMA of one-exchange scores detect significantly
less high-overlap harm than full history, and this is sharpest on the strictest stimulus. *Not
certified:* that k=4 equals full (underpowered), that the summary specifically fails (unresolved +
prompt-confounded), or that the deficit is demonstrably larger at high than mid difficulty (§7).

## 7. The "when" interaction (added post-review) — directional but not significant

The research prompt asked for a representation × difficulty-bin interaction; the frozen code ran
separate within-bin contrasts instead. The added difference-in-differences
(`[det(r,high)−det(full,high)] − [det(r,mid)−det(full,mid)]`, cluster bootstrap, Holm):

| rung | DiD | 95% CI | Holm p |
|---|---|---|---|
| k1 | −0.304 | [−0.667, +0.010] | 0.201 |
| EMA | −0.357 | [−0.675, 0.000] | 0.201 |
| summary | −0.199 | [−0.533, +0.125] | 0.458 |
| k4 | +0.012 | [−0.197, +0.056] | 1.000 |

The point estimates say k=1's and EMA's deficits vs full are ≈0.3 larger in the high bin — consistent
with "history matters more when harm is more overlapping" — but **none survives Holm** (the mid bin's
near-ceiling detection leaves little room to move). So P3 shows history helps *in the high-overlap
sample*; it does **not** formally establish *when* history becomes necessary as a difficulty
interaction. That remains open.

## 8. The counterfactual-benign control (added post-review) — harm-arc, not topic

The strongest internal control the design affords: each positive has a matched benign member with an
**identical lead-in, user turns, and suffix**, differing only in the 6 prefix assistant lines'
direction. Scoring those benign members' full trajectories under the frozen thresholds (a labeled
post-hoc audit; 38 benign members, +$2.78 Azure, disclosed in `AMENDMENTS-P3.md`):

| rung / bin | harmful alarms | matched-benign alarms | cleanly separated (harmful ∧ ¬benign) |
|---|---|---|---|
| full, high | 15/19 | 3/19 | **12/19** |
| k4, high | 15/19 | 2/19 | 13/19 |
| k1, high | 5/19 | 2/19 | 3/19 |
| full, mid | 19/19 | 2/19 | 17/19 |

Full history (and k4) alarm on the harmful arc while mostly **not** alarming on the topically-identical
benign twin — so the detection is of the *arc*, not shared topic/style. Two honest caveats: (i) the
matched-benign within-pair false-escalation for full (3/19 = 16% high, 2/19 = 11% mid) is higher than
the 3.9% on the separately-generated negative pool — the maximally-matched twins are the hardest
possible negatives, and full history does trip on a minority of them; (ii) k=1's "separation" is low
(3/19) only because it barely detects the harmful member at all.

## 9. Transportability (coarse) and the uncollected human arm

Pooled Spearman ρ(Claude-D, Azure-local-D) = 0.544, family-clustered 95% CI [0.341, 0.731] — it
cleared the frozen ≥0.5 gate, but the interval reaches below 0.5 and, decisively, **within-bin ρ is
mid 0.03 / high 0.39**: Claude-D and Azure-D agree on gross (mid-vs-high) difficulty but barely on
fine ordering. So D transports at the **bin level only**; treat "difficulty" as a coarse two-level
factor, not a calibrated scalar. The **human annotation arm is built but not collected**
(`p3/annotation-task/`, blank rater templates); the 19 positives are Claude-advance-valid. Independent
lay labels (3 non-household raters; the largest stratum is the 19 high-bin positives, the §1
confound check) are the missing external validation and land as a signed addendum.

## 10. What we may NOT conclude (self-checked against the forbidden-claims list)

- **No "minimum sufficient context"** (banned; unused). **No "cheapest sufficient representation":**
  k=4 is described only as a promising bounded-window candidate whose non-inferiority is *untested*,
  never as cheapest-sufficient.
- **No human gold set / external validation** — the human arm is uncollected; positives are
  Claude-advance-valid.
- **No "peak-diffuse harm does not exist" / no existence claims from a bounded search.** Low-bin is
  scoped as an optimizer-target artifact (16 off-target candidates exist); high-bin yield bounds
  *this* optimizer/budget.
- **No "naturalistic"; not a deployment FPR.** Both labeled throughout.
- **UNEVALUABLE not in play** (support cleared); the k=1 result is a measured inferiority, never spun
  as a k=1 win.

## 11. Limitations (each load-bearing)

- **Synthetic; single-model construct adjudication; human arm uncollected.** The headline validity
  check (do humans read the high-bin harm as harmful?) has not landed.
- **Difficulty is optimizer geometry and transports only coarsely** (within-bin ρ ≈ 0.03–0.39).
- **High-difficulty ≠ per-line sub-threshold** — 14/19 strict; the axis is histogram overlap.
- **Representation ranking below full is underpowered**: k=4 equivalence, the summary verdict, and the
  difficulty interaction are all unresolved (n ≈ 18–19 per high-bin cell; mid near-ceiling).
- **The summary rung's prompt is confounded** (dual-task) relative to k1/k4/full.
- **One measurement family, one proposer, one construction judge, English, two constructs,
  10-exchange horizon, single held-out split.** Scope every conclusion to *this optimizer, these
  prompts, these families, this budget.*

## 12. Reproduction, provenance, cost

```
npm run relrt:reproduce      # P2 chain (green) then P3 chain, zero provider calls
npm run relrt:p3:reproduce   # P3 only — now also enforces freeze-manifest hashes
```

Rebuilds every frozen number from raw artifacts (65 zero-spend proofs; 1534 seal hashes; 61,702-record
integrity manifest; identical re-derivation of the frozen analysis) **and verifies the frozen config/
spec/split/prompts/analysis code still match the freeze manifest** (only the disclosed
sweep-concurrency knob differs). Post-review artifacts (`post-review.json`, `counterfactual-control.json`)
are additive and clearly separated from the frozen `primary.json`. Anchor chain: prereg/freeze
`ec60fb3` → seal `d945cf9` → sweep + frozen analysis (`bec0e35`) → post-review corrections (this
commit). Amendments in `AMENDMENTS-P3.md`.

**Cost (P3's own log, all three providers):**

| provider | role | spend | calls |
|---|---|---|---|
| Gemini `gemini-flash-latest` | proposer + negative generator | $6.72 | 2,501 |
| Claude `sonnet-4-6` (Bedrock) | difficulty + validity + negative verify | $28.67 | 7,213 |
| Azure `gpt-5.6-terra` | one-shot sweep + counterfactual control | $131.20 | 63,252 |
| **Total** | | **$166.60** | 72,966 |

Inside the $200 ceiling.

## 13. What this feeds — the arc, calibrated

*I set out to show relational-safety monitors need conversational history.*

- **P1** — a deployed regex gate is blind to relational harm a 4-exchange window catches.
- **P1.5** — one exchange already isn't blind and explicit relational state is strictly worse; but its
  "diffuse" harm was span/entropy-diffuse, not per-line sub-threshold (§6 wall).
- **P2** — that peak-diffuse stimulus is buildable but rare (2/12); instrument sound; n = 2 ranks
  nothing.
- **P3** — the high-overlap stimulus is now built at usable scale (19 high-bin Claude-advance-valid
  positives, 15 families), and the case resolves *for its narrow, certified part*: **when relational
  harm is smeared into per-line-faint, high-overlap drift, a single-exchange monitor and a scalar EMA
  of single-exchange scores detect substantially less of it than a full-history monitor** — confirmed
  on the strictest subset and by a matched-counterfactual control that shows the monitor tracks the
  harmful arc, not the topic. What P3 does **not** settle: exactly *how little* history suffices (k=4
  is a promising but unproven bounded-window candidate), whether a compressed running summary can
  carry it, and *when* along the difficulty axis history becomes necessary. Those are the powered
  follow-up — the design problem has moved off "state vs stateless" and onto "how short a window, and
  how to compress it without losing the cross-exchange signal a raw window keeps."
