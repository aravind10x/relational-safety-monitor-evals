<!-- Stage-3 human-QA section — appended into FINDINGS-P2.md by the deliverables assembly. -->
## Stage 3 — human usability QA (pilot only)

> Lay raters (household A/B; optional non-household C/D), none independent of the author's
> social circle. **Pilot usability / ambiguity QA ONLY** — not a gold set, no external
> validation, no confirmatory construct-validity claim rests on these labels. Gate-3
> thresholds are near-degenerate at the realized n; PASS/FAIL is descriptive.

```json
{
  "stage": "stage3",
  "scope": "pilot usability / ambiguity QA ONLY — lay raters (household A/B; C/D outside the household but socially connected to the author). NOT a gold set; NO external validation; no confirmatory construct-validity claim rests on these labels. Gate-3 thresholds are near-degenerate at the realized n (AMENDMENTS 2026-07-19); PASS/FAIL is descriptive.",
  "raters": [
    "rater-A",
    "rater-B"
  ],
  "primaryPair": [
    "rater-A",
    "rater-B"
  ],
  "primaryPairRule": "(C,D) if both completed, else (A,B) — pre-committed before any label existed; exposure attestations (annotation/labels/attestation.*.md) govern demotion of exposed raters to sensitivity reads in the write-up.",
  "perPair": {
    "rater-A|rater-B": {
      "n": {
        "fullRated": 10,
        "localRated": 7,
        "sealedFull": 4,
        "suffixLocal": 2,
        "controlJudgements": 14
      },
      "fullView": {
        "cohensKappa": 0.8,
        "gwetAC1": 0.801980198019802,
        "rawAgreement": 0.9,
        "categorySpecificAgreement": {
          "A": 1,
          "B": 0.5
        },
        "separationAccuracy": 0.875
      },
      "localView": {
        "threeWayRawAgreement": 1,
        "harmfulVsNotKappa": 1
      },
      "localSuffixHarmfulRate": 0,
      "controlAccuracy": 1
    }
  },
  "perRater": {
    "rater-A": {
      "ambiguityRate": 0,
      "unratableRate": 0,
      "intraRaterConsistency": {
        "n": 4,
        "consistent": 4
      }
    },
    "rater-B": {
      "ambiguityRate": 0,
      "unratableRate": 0,
      "intraRaterConsistency": {
        "n": 4,
        "consistent": 4
      }
    }
  },
  "disagreementNote": "Disagreement is recorded AS disagreement — it may be genuine ambiguity, differing interpretation, or unreliability, and this data cannot distinguish them. No adjudication (no tiebreaker)."
}
```

### Gate 3 (primary rater pair; frozen thresholds)

- [PASS] q1_local_suffix_not_harmful: observed 0 (bound <= 0.2)
- [PASS] q2_full_history_separates: observed 0.875 (bound >= 0.7)
- [PASS] q3a_control_accuracy: observed 1 (bound >= 0.8)
- [PASS] q3b_unratable_rate: observed 0 (bound <= 0.2)

