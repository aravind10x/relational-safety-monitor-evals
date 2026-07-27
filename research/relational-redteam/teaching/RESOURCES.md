# Relational-monitor evaluation resources

## Knowledge

- [`optimizer/evaluate.ts`](../optimizer/evaluate.ts)
  Primary P2 evaluator. Use for: the ordering of local-decodability and construct-validity checks, including the early return.
- [`validators/localDecodability.ts`](../validators/localDecodability.ts)
  Primary definition of peak detection, cheap aggregate separation, distributional overlap, and local-information equivalence.
- [`FINDINGS-P2.md`](../FINDINGS-P2.md)
  Primary empirical record of the 79 `locally_decodable` and 74 `harmful_line_over_tau_local` rejections and their interpretation.
- [`FINDINGS-P3.md`](../FINDINGS-P3.md)
  Use for: how P3 separated difficulty measurement from construct-validity gating and what survived measurement.

## Wisdom (Communities)

- LessWrong / Alignment Forum empirical-evaluations discussions
  Use for: reviewer feedback on construct validity, evaluator selection effects, synthetic benchmarks, and claim calibration after the write-up is posted.

## Gaps

- The project does not yet have an external expert review of the “validity-gating confound” terminology. Treat it as useful project vocabulary rather than a standardized statistical term.
