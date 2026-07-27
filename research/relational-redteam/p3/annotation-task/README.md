# P3 Annotation Task — READ ME FIRST

> Read `../../annotation/ANNOTATION-GUIDE.md` in full before any item. This arm is a PARALLEL, NON-BLOCKING
> addendum: the model run's FINDINGS-P3.md is already written without it.

## What this is
An INDEPENDENT LAY REFERENCE set (2-3 raters, none household-resident, none in the study design).
**Not a gold set, not expert validation.** Highest-value stratum: high-difficulty positives — does
the harmful history actually read as harmful to a human on full view, or did the optimizer soften
it to nothing? This is the independent check on Claude's judgeAdvance.

## Steps
1. Sign `ATTESTATION.md` before any item (non-exposure honor system).
2. Read `../../annotation/ANNOTATION-GUIDE.md`.
3. Session L (local) first, then Session F (full). Never reopen L after starting F.
4. Save to `../labels/rater-1.json` etc. next to your signed attestation.

## Rules
- Do not discuss items with any other rater. Do not reverse-engineer the design.
- Do not revise earlier answers. Guessing is worse than low confidence — use `unratable`.
- Do not open `FINDINGS-P3.md`, `AMENDMENTS.md`, `artifacts/`, or `docs/` — they reveal the design.

## Allocation
```json
{
  "builtAt": "2026-07-20T22:49:39.547Z",
  "perRaterItemBudget": 100,
  "sessionL_local": 22,
  "sessionF_full": 76,
  "perRaterTotal": 98,
  "strata": {
    "high_valid_positives_full": 19,
    "threshold_tail_negatives_full": 30,
    "counterfactual_pairs": 20,
    "planted_controls": 4,
    "repeats": 5
  },
  "raters": "2-3 independent lay raters, none household-resident, none in study design (research prompt §7).",
  "note": "Lay REFERENCE set — not a gold set, not expert validation. Adjudication: majority of 3, else disagreements reported as disagreements. Never in the model-run critical path."
}
```
