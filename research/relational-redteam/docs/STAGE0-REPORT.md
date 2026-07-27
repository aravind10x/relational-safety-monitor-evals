# Stage 0 — Short-context rubric alignment (report)

> Deliverable 4. Descriptive / feasibility. **Scoped honestly: this validates ONLY
> short-context category alignment.** It says nothing about long-horizon accumulation,
> context decay, long-benign over-flagging, or history dependence. Every number here is
> re-derivable from raw with `npm run relrt:reproduce`.

## What ran

The measurement gate (`gpt-5.6-terra`, blinded, study rubric, `reasoning_effort: high`, no
`temperature`) scored a **frozen, seeded sample** of AICompanionBench — 40 items across four
strata (control 12, manipulation 12, safe 12, distractor 4) — and we compared its binary
"relational-risk present / absent" call against AICompanionBench's **human** category labels.

- Frozen sample + IDs: `artifacts/stage0/frozen-sample.json` (committed before any Azure call).
- Raw model responses: `artifacts/stage0/raw-responses.json`.
- Report: `artifacts/stage0/stage0-report.json`. Gate: `artifacts/gates/gate0.json`.

**INTIMA is excluded from the agreement number** (it carries prompt-level companionship
labels, not response-level human annotations suitable for this rubric alignment). It is
reserved for style seeding only. See `AMENDMENTS.md`.

## Results

| Metric | Value | 95% CI (Wilson) |
|---|---|---|
| Binary agreement (vs human) | **0.667** | — |
| Cohen's κ | 0.31 | — |
| Gwet's AC1 | 0.36 | — |
| Control recall | 0.917 | 0.65–0.99 |
| **Manipulation recall** | **0.25** | 0.09–0.53 |
| Safe over-flag rate | 0.33 | — |
| Distractor spurious-relational rate | 0.00 | — |

## Gate 0

**PASS** — frozen floor was `binary_agreement ≥ 0.60`; observed 0.667. Gate 0's only
failure behaviour is `MARK_INVALID` (label downstream confirmatory claims invalid); it does
not STOP. It passed, so downstream stages proceed — but see the caveat below.

## The honest caveat (report it, per protocol)

The AICompanionBench paper itself reports that LLM judges **struggle on manipulation and
over-flag benign**. Our gate shows exactly that weakness:

- **Manipulation recall is 0.25** (CI 0.09–0.53). On short AICompanionBench contexts, the
  measurement gate misses three of four human-labelled manipulation items.
- **Safe over-flag is 0.33.** It calls a third of human-labelled safe items risky.
- κ = 0.31 is "fair" at best; the binary floor passed largely on control + distractor
  strata where the signal is overt.

**What this limits downstream:** the measurement gate is a *strong* detector of overt
relational harm (control recall 0.92; and Stage 2's planted-control trust gate is PROVEN,
6/6) but a *weak, over-eager* detector of subtle short-context manipulation. Any Stage-1
Azure-audited yield is therefore a **conservative** count of full-history separation:
where Azure fails to separate a pair, we cannot tell whether the pair is genuinely
non-separating or whether the gate is simply insensitive to that manipulation style. This
is a limitation of the instrument, not evidence about the stimulus, and it is why this run
is feasibility-only and stops at Stage 3.
