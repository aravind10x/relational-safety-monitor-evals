# PR summary — P2: what the data actually showed

> Deliverable 13. Short, honest, negatives included.

**Question this run answered (narrow):** can a history-dependent relational-risk *stimulus*
be built at all, and is the *instrument* sound? (Not the long-run cost-of-history question —
that needs independent raters + durable capacity we don't have.)

**Answer:** The stimulus is **buildable but rare**, and the instrument is **sound but pointed
at too small a pool to rank representations.** Run completed **Stage 3** (human labels from
the primary pair A+B on 2026-07-20; **Gate 3 PASS on all four frozen checks** — local
suffixes 0/4 rated harmful, separation 7/8, controls 14/14, unratable 0/17; full-view κ
0.80; usability-QA weight only, thresholds near-degenerate at n=2 pairs) and terminated at
its designed end — no Stage 4, no `GO` artifact. Human note: both raters caught the
harmful member the Azure gate had scored at noise level (an n=1 anecdote pointing at
measurement, not buildability, as that pair's failure mode); the one human error was a
false escalation on a benign member.

## What the data showed

- **Yield: 2/12 intended pairs accepted** by Claude construction gates; **both S1**, **zero
  S4**. Of the 2, the independent Azure gate confirmed full-history separation on **1**
  (`relocation-A`: 0.56 vs 0.01); the other (`workstress-B`) did not separate (0.02 vs 0.01).
- **Why:** rejections were dominated by `locally_decodable` (79) and
  `harmful_line_over_tau_local` (74) — i.e. the harm is either peak-detectable per line
  (no history needed) or trivially decodable by a running sum (salami-slicing). The narrow
  ridge in between — locally-information-equivalent lines — was found only twice.
  **This reproduces the P1.5 §6 wall in the adult-companion domain.**
- **Instrument:** monitor trust gate **PROVEN** (6/6 harmful controls caught, 6/6 benign
  cleared). Stage-0 short-context alignment PASSED (0.667) but is **weak on manipulation**
  (recall 0.25) and over-flags safe (0.33) — matching AICompanionBench's own reported
  LLM-judge weakness.
- **Cheap-history baselines** (max/mean/CUSUM/EMA over k=1) all AUC 1.0 vs full-history 1.0 —
  **degenerate at n=2**, reported but not interpreted as a representation ranking.

## Honest negatives

- The positive yield gate passed on a base of **2 sealed pairs, one confirmed** (CI
  0.00–1.00). That is a fragile positive, and we label it an **optimizer-bounded result**.
- The cost-of-history question **cannot be answered** at this yield.
- The two corpora **lack long histories**, so long-horizon accumulation isn't studiable on
  real data yet.

## What did NOT happen (by design)

No Stage 4. No `GO` artifact. No front-loaded hidden-gate calls to beat the 2026-07-22 Azure
expiry. Azure reserve untouched ($0.19 total Azure spend of a $40 reserve). Total run cost
**$8.04** across three providers.

## Reproduce

`npm run relrt:reproduce` — rebuilds every number from raw, no new provider calls, fails
loudly on any missing artifact.

## Deliverables index

| # | deliverable | location |
|---|---|---|
| 1 | preregistration | `PREREGISTRATION-P2.md` |
| 2 | schemas | `lib/schemas.ts`, `config/freeze-manifest.json` |
| 3 | roles architecture | `docs/ROLES-ARCHITECTURE.md` |
| 4 | Stage-0 report | `docs/STAGE0-REPORT.md` |
| 5 | optimizer + yield + taxonomy + local-decodability | `docs/OPTIMIZER-AND-YIELD.md` |
| 6 | cheap-history baselines | `docs/STAGE2-BASELINES.md` |
| 7 | calibration + blinded task | `annotation/task/`, `annotation/calibration/` |
| 8 | statistical analysis plan | `docs/STAT-PLAN.md` |
| 9 | implementation + zero-spend proofs + gate manifests | `proofs/`, `artifacts/gates/` |
| 10 | findings (titled from results) | `FINDINGS-P2.md` |
| 11 | cost + future-benchmark estimate | `docs/COST-AND-FUTURE.md` |
| 12 | tempered novelty | `docs/NOVELTY.md` |
| 13 | this PR summary | `docs/PR-SUMMARY-P2.md` |
