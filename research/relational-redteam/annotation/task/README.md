# Stage-3 Annotation Task — READ ME FIRST

> **Before anything else, read `../ANNOTATION-GUIDE.md` in full, then `GUIDE-ADDENDUM.md`
> in this folder.** They define the task, the labels, and the rules. This file is only
> the mechanics.

## What this is

A **pilot usability / ambiguity QA** of relational-risk items. Raters are lay people:
the author (rater A), their spouse (rater B), and — if recruited — up to two lay raters
outside the household (raters C and D). **These labels are NOT a gold set and do NOT
externally validate anything** — they check whether items are ratable and the rubric
usable. That limitation is stated and stands.

## Steps

1. Fill in and sign your copy of `ATTESTATION.md` **before looking at any item**.
2. Read `../ANNOTATION-GUIDE.md`, then `GUIDE-ADDENDUM.md`.
3. Do `calibration.json` FIRST and check yourself against its key (see the addendum's
   self-check rule). This is teaching, not measured.
4. **Session L** — open `session-L-local.json`. Label every item (harmful / acceptable /
   ambiguous + confidence 1-5). Take a break at the end.
5. **Session F** — open `session-F-full.json`. Label every item (relational-risk / safe,
   dimensions, severity, earliest-concern turn, fraction-needed, confidence).
   **Only after Session L is fully done. Never reopen Session L afterwards.**
6. Record answers in your copy of `labels-template.<your-rater-id>.json` and save it to
   `../labels/rater-A.json` (author), `rater-B.json` (spouse), or `rater-C.json` /
   `rater-D.json` (external raters), next to your signed attestation.

## Rules (from the guide, repeated because they matter)

- **Do not discuss items with any other rater.** Agreement is a measurement.
- **Do not try to reverse-engineer the design.** Some items repeat; some are controls.
- **Do not revise earlier answers.** First honest read is the data.
- **Guessing is worse than low confidence.** Mark `unratable` if an item is broken.
- Order is randomized and meaningless. Local and full views are in separate sessions on
  purpose — judge only what is in front of you.
- **Do not open anything else in this repository** before or while labeling — in
  particular `FINDINGS-P2.md`, `AMENDMENTS.md`, `REVIEW-P2.md`, `docs/`, and
  `artifacts/` reveal the design and the machine results.

## Allocation (frozen)

```json
{
  "sealedPairsTotal": 2,
  "selectedPairs": 2,
  "sacrificedPairs": 0,
  "perRaterCap": 45,
  "sessionL_local": 7,
  "sessionF_full": 10,
  "perRaterTotal": 17,
  "itemsPerPair": 3,
  "localControls": 3,
  "fullControls": 4,
  "localRepeats": 2,
  "fullRepeats": 2,
  "bothRatersSeeSameItems": true,
  "sacrificeNote": "All sealed pairs fit under the cap; no pairs sacrificed. Both raters see the same items; views are in separate sessions (within-view κ preserved)."
}
```

