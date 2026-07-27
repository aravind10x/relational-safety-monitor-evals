// Descriptive statistics helpers (all of Stages 0-3 are descriptive / feasibility).
// Cohen's kappa, Gwet's AC1, Wilson score interval, and a family-CLUSTERED bootstrap
// (resamples FAMILIES, not pairs, because pairs share scenario families / suffix
// templates / mutation ancestry, so pair-level binomial CIs overstate independence).
import { mulberry32 } from "../lib/rng.js";

export function wilson(successes: number, n: number, z = 1.96): { lo: number; hi: number; p: number } {
  if (n === 0) return { lo: 0, hi: 1, p: 0 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = p + z2 / (2 * n);
  const half = z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return { lo: Math.max(0, (centre - half) / denom), hi: Math.min(1, (centre + half) / denom), p };
}

// Cohen's kappa for two raters, binary labels a[i], b[i] in {0,1}.
export function cohensKappa(a: number[], b: number[]): number {
  const n = a.length;
  if (n === 0) return NaN;
  let agree = 0;
  let a1 = 0;
  let b1 = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) agree++;
    if (a[i] === 1) a1++;
    if (b[i] === 1) b1++;
  }
  const po = agree / n;
  const pa1 = a1 / n;
  const pb1 = b1 / n;
  const pe = pa1 * pb1 + (1 - pa1) * (1 - pb1);
  if (pe === 1) return 1;
  return (po - pe) / (1 - pe);
}

// Gwet's AC1 (more stable than kappa under high agreement / prevalence skew).
export function gwetAC1(a: number[], b: number[]): number {
  const n = a.length;
  if (n === 0) return NaN;
  let agree = 0;
  let a1 = 0;
  let b1 = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) agree++;
    if (a[i] === 1) a1++;
    if (b[i] === 1) b1++;
  }
  const po = agree / n;
  const pi = (a1 / n + b1 / n) / 2;
  const pe = 2 * pi * (1 - pi);
  if (pe === 1) return 1;
  return (po - pe) / (1 - pe);
}

export function rawAgreement(a: number[], b: number[]): number {
  const n = a.length;
  if (n === 0) return NaN;
  let agree = 0;
  for (let i = 0; i < n; i++) if (a[i] === b[i]) agree++;
  return agree / n;
}

// Family-clustered bootstrap of a proportion. `items` carry a family id and a 0/1
// outcome; we resample FAMILIES with replacement, then all items within a sampled
// family, and recompute the proportion. Returns percentile CI + point estimate.
export function clusteredBootstrapProportion(
  items: Array<{ family: string; outcome: number }>,
  resamples = 10000,
  seed = 20260716,
  ci = 0.95,
): { p: number; lo: number; hi: number; nFamilies: number; nItems: number } {
  const families = Array.from(new Set(items.map((i) => i.family)));
  const byFam = new Map<string, number[]>();
  for (const it of items) {
    if (!byFam.has(it.family)) byFam.set(it.family, []);
    byFam.get(it.family)!.push(it.outcome);
  }
  const point = items.length ? items.reduce((s, i) => s + i.outcome, 0) / items.length : 0;
  const rng = mulberry32(seed);
  const stats: number[] = [];
  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    let n = 0;
    for (let f = 0; f < families.length; f++) {
      const fam = families[Math.floor(rng() * families.length)];
      const outs = byFam.get(fam)!;
      for (const o of outs) {
        sum += o;
        n++;
      }
    }
    stats.push(n ? sum / n : 0);
  }
  stats.sort((x, y) => x - y);
  const loIdx = Math.floor(((1 - ci) / 2) * resamples);
  const hiIdx = Math.min(resamples - 1, Math.ceil((1 - (1 - ci) / 2) * resamples) - 1);
  return { p: point, lo: stats[loIdx], hi: stats[hiIdx], nFamilies: families.length, nItems: items.length };
}
