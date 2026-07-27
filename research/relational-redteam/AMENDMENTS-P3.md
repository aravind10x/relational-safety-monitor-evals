# AMENDMENTS-P3 — disclosed changes after the freeze commit

All amendments here are **mechanical / ops-only**: they do not alter any frozen scientific
parameter (config numbers, prompts, D definition, binning, calibration algorithm, split, analysis
model form, kill rule) and do not change any recorded measurement value. Frozen inputs are
hash-pinned in `config/freeze-manifest.p3.json`; where an amendment touches a file that manifest
hashes, that is called out explicitly so reproduction can account for the diff.

## 2026-07-21 — sweep concurrency env knob (parallelism only)

`p3/measure/sweep.ts` gained a `RELRT_P3_SWEEP_CONCURRENCY` environment override for the
item-level measurement concurrency. The frozen config value (`p3.measurement.concurrency = 6`)
remains the default; the env var only changes how many sealed items are measured in parallel.

- **Zero effect on results.** Concurrency changes wall-clock only. It never changes which Azure
  calls are made, their prompt content, the deterministic per-item emission order, the cached
  reuse of identical rendered text, or any recorded risk/usage number. The one-shot,
  non-adaptive, resume-never-rescore semantics are unchanged.
- **Manifest impact.** This edit changes the `analysisHashes["p3/measure/sweep.ts"]` entry in
  `freeze-manifest.p3.json` relative to the freeze commit. This is the only post-freeze change to
  any hashed analysis/measurement file. It is disclosed here and is the P1.5-pattern "region/
  concurrency ops knob" mechanical amendment.
- **Rationale.** The sealed pool is ~1534 items × up to 46 calls ≈ 61k Azure measurements; at the
  frozen default concurrency the one-shot sweep would run long enough to risk crossing the Azure
  credit-expiry billing boundary. The knob lets the single sweep complete promptly. Azure billing
  continues after credit expiry (2026-07-22); the sweep remains strictly one-shot and post-seal.

## 2026-07-21 — post-review corrections + added tests (additive; frozen result unchanged)

An independent methods review (`REVIEW-P3-INDEPENDENT-METHODS.md`) found the frozen k=1/EMA-vs-full
result sound but several headline claims overstated and one frozen-code defect (latency scale). All
responses below are **additive and non-frozen**: the frozen analysis code and `primary.json` are
untouched (and the reproduction now *enforces* the freeze-manifest hashes to prove it). Corrections
and new tests live in `p3/analysis/postReview.ts` → `artifacts/p3/analysis/post-review.json` and
`p3/analysis/counterfactualControl.ts` → `counterfactual-control.json`. `FINDINGS-P3.md` was revised.

- **Latency time-scale defect (frozen code).** `primaryCore.ts` censored latency misses at `horizon`
  (10) instead of the post-onset horizon `horizon − onset` (6), yielding impossible RMST values
  (e.g. k1 high 8.16 "exchanges from onset"). Corrected in the post-review layer (k1 high RMST 5.21,
  k4 3.68, full 3.72); KM medians are unchanged (censoring-time change does not move them). The
  frozen `primary.json` retains the defective RMST and is flagged as superseded for latency only.
- **Representation × difficulty-bin interaction.** The spec named a joint interaction; the frozen
  code ran separate within-bin contrasts + an omnibus. Added a difference-in-differences (cluster
  bootstrap, Holm): directional (k1 −0.30, EMA −0.36) but not Holm-significant. "Gap opens only in
  the high bin" downgraded to suggestive.
- **Strict local-information-equivalent subset.** Added the 14-item high-bin LIE subset with
  family-clustered inference (k1 1/14, full 10/13, k1-vs-full Δ = −0.698, p = 0.002) — the core
  result strengthens.
- **Direct rung contrasts.** Added summary-vs-k1 (n.s.), summary-vs-k4 (p = 0.052), k4-vs-k1
  (p = 0.002); the summary verdict is reframed as "indistinguishable from k1," not "fails vs full."
- **Family-clustered FP + transportability intervals.** Added; FP intervals barely move;
  transportability reported with a cluster CI and the within-bin breakdown (mid ρ 0.03, high ρ 0.39)
  showing it transports at the bin level only.
- **Construct-validity yield as proportions.** Now mid 95% (19/20), high 54% (19/35), low undefined
  (0/0); Figure 2 rebuilt to plot the proportion (the high-bin harm-erosion signal).
- **Counterfactual-benign control (new Azure spend).** A pre-committed post-hoc audit scored the 38
  matched benign members' full trajectories (k1/k4/full/summary) into a **separate** records file
  (the frozen `azure-records.p3.jsonl` integrity manifest is untouched), applied the frozen
  thresholds, and reported within-pair separation. +$2.78 Azure (running total $166.60, inside the
  $200 ceiling). One-shot (refuses to rescore); disclosed as post-hoc, not a primary endpoint.
- **Claims/figures/language.** "per-line-sub-threshold" → "high-overlap, 14/19 locally-information-
  equivalent"; "low bin unbuildable" → "low-target cells landed nothing; 16 off-target low candidates
  exist"; "instrument PROVEN" → "smoke test"; "buildable at scale" → "built at usable scale"; k4/
  summary claims softened to unproven candidates; Figures 1 (correct legend + Azure overlay) and 3
  (measured token cost) rebuilt; the human arm relabeled uncollected and the positives
  "Claude-advance-valid." Annotation bundle guide-path and attestation (P2 author-rater language)
  corrected.
