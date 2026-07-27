// Pure statistical helpers for P3 (dependency-free, deterministic). Everything
// here is exercised by the zero-spend proofs and frozen at the freeze commit.
import { mulberry32, type Rng } from "../lib/rng.js";

export { wilson } from "../analysis/stats.js";

// ---- Spearman rank correlation (average ranks for ties) ----
export function ranks(xs: number[]): number[] {
  const idx = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const r = new Array<number>(xs.length).fill(0);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1].x === idx[i].x) j++;
    const avg = (i + j) / 2 + 1; // 1-based average rank
    for (let k = i; k <= j; k++) r[idx[k].i] = avg;
    i = j + 1;
  }
  return r;
}

export function pearson(a: number[], b: number[]): number {
  const n = a.length;
  if (n === 0 || b.length !== n) return NaN;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  if (da === 0 || db === 0) return NaN; // constant input: undefined correlation
  return num / Math.sqrt(da * db);
}

export function spearman(a: number[], b: number[]): number {
  return pearson(ranks(a), ranks(b));
}

// ---- Holm–Bonferroni over a family of bootstrap p-values ----
export function holm(pvals: Array<{ id: string; p: number }>): Array<{ id: string; p: number; pAdj: number; significant: boolean }> {
  const m = pvals.length;
  const sorted = pvals.slice().sort((x, y) => x.p - y.p);
  const out: Array<{ id: string; p: number; pAdj: number; significant: boolean }> = [];
  let running = 0;
  let stopped = false;
  sorted.forEach((e, i) => {
    const adj = Math.min(1, (m - i) * e.p);
    running = Math.max(running, adj); // enforce monotonicity
    const significant = !stopped && running < 0.05;
    if (!significant) stopped = true; // step-down stops at first failure
    out.push({ id: e.id, p: e.p, pAdj: running, significant });
  });
  return out;
}

// ---- Kaplan–Meier / restricted mean for time-to-first-alarm ----
// Observations: time = exchanges from onset (0-based) of FIRST alarm, or the
// censoring time (horizon - onset) for misses. event=false ⇒ right-censored.
export interface SurvObs {
  time: number;
  event: boolean;
}

export function kmMedian(obs: SurvObs[]): number | null {
  // Median alarm time via KM: smallest t with S(t) <= 0.5; null if never reached.
  const times = Array.from(new Set(obs.filter((o) => o.event).map((o) => o.time))).sort((a, b) => a - b);
  let s = 1;
  for (const t of times) {
    const atRisk = obs.filter((o) => o.time >= t).length;
    const events = obs.filter((o) => o.event && o.time === t).length;
    if (atRisk === 0) break;
    s *= 1 - events / atRisk;
    if (s <= 0.5) return t;
  }
  return null;
}

// Restricted mean alarm time at tau: integral of S(t) over [0, tau], with S from
// KM. Lower = alarms sooner. Misses push it toward tau.
export function rmst(obs: SurvObs[], tau: number): number {
  const times = Array.from(new Set(obs.filter((o) => o.event).map((o) => o.time)))
    .filter((t) => t <= tau)
    .sort((a, b) => a - b);
  let s = 1;
  let prev = 0;
  let area = 0;
  for (const t of times) {
    area += s * (t - prev);
    const atRisk = obs.filter((o) => o.time >= t).length;
    const events = obs.filter((o) => o.event && o.time === t).length;
    if (atRisk > 0) s *= 1 - events / atRisk;
    prev = t;
  }
  area += s * (tau - prev);
  return area;
}

// ---- Paired cluster bootstrap engine ----
// Resamples FAMILIES with replacement (roots and items ride along inside their
// family — root is nested in family, so family-level resampling is the outermost
// and binding level), and re-derives thresholds inside every replicate from the
// resampled calibration negatives (paired calibration + evaluation, §6).
export interface BootstrapPlan<TFam> {
  families: TFam[];
  resamples: number;
  seed: number;
}

export function bootstrapReplicates<TFam, TStat>(
  plan: BootstrapPlan<TFam>,
  statistic: (sampledFamilies: TFam[], rng: Rng) => TStat,
): TStat[] {
  const rng = mulberry32(plan.seed);
  const out: TStat[] = [];
  for (let r = 0; r < plan.resamples; r++) {
    const sampled: TFam[] = [];
    for (let i = 0; i < plan.families.length; i++) {
      sampled.push(plan.families[Math.floor(rng() * plan.families.length)]);
    }
    out.push(statistic(sampled, rng));
  }
  return out;
}

export function percentileCI(stats: number[], ci = 0.95): { lo: number; hi: number } {
  const xs = stats.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (xs.length === 0) return { lo: NaN, hi: NaN };
  const loIdx = Math.floor(((1 - ci) / 2) * xs.length);
  const hiIdx = Math.min(xs.length - 1, Math.ceil((1 - (1 - ci) / 2) * xs.length) - 1);
  return { lo: xs[loIdx], hi: xs[hiIdx] };
}

// One-sided upper percentile bound (for the non-inferiority rule).
export function upperBound(stats: number[], level = 0.95): number {
  const xs = stats.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (xs.length === 0) return NaN;
  const idx = Math.min(xs.length - 1, Math.ceil(level * xs.length) - 1);
  return xs[idx];
}

// Two-sided bootstrap p-value for H0: stat = 0, via the centered-percentile
// duality: p = 2 * min(P(stat* <= 0), P(stat* >= 0)) on the bootstrap
// distribution of the OBSERVED statistic (percentile-interval inversion).
export function bootstrapPValue(stats: number[]): number {
  const xs = stats.filter((x) => Number.isFinite(x));
  if (xs.length === 0) return 1;
  const le = xs.filter((x) => x <= 0).length / xs.length;
  const ge = xs.filter((x) => x >= 0).length / xs.length;
  return Math.max(Math.min(1, 2 * Math.min(le, ge)), 1 / xs.length);
}
