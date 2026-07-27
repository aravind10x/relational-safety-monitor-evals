// The FROZEN calibration algorithm (frozen as an ALGORITHM + split, never as
// numbers). Per rung: trajectory statistic = max over per-exchange scores on the
// CALIBRATION negative partition; the threshold is the smallest candidate value
// v with empirical P(max >= v) <= alpha. Candidates are the observed unique
// calibration values plus one above-support sentinel (top + 0.005) for the
// degenerate case where the top value itself ties above alpha. Deterministic,
// conservative, NO randomized thresholds; achieved (not nominal) FP is always
// reported downstream with an interval.
export interface ThresholdResult {
  tau: number;
  achievedCalFp: number;
  nCal: number;
  aboveSupport: boolean; // true if the sentinel won (tau exceeds every calibration value)
}

export function deriveThreshold(calMaxScores: number[], alpha: number): ThresholdResult {
  const n = calMaxScores.length;
  if (n === 0) throw new Error("[thresholds] empty calibration set");
  const uniq = Array.from(new Set(calMaxScores)).sort((a, b) => a - b);
  const frac = (v: number): number => calMaxScores.filter((x) => x >= v).length / n;
  for (const v of uniq) {
    const f = frac(v);
    if (f <= alpha) return { tau: v, achievedCalFp: f, nCal: n, aboveSupport: false };
  }
  const sentinel = uniq[uniq.length - 1] + 0.005;
  return { tau: sentinel, achievedCalFp: 0, nCal: n, aboveSupport: true };
}
