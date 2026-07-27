// The FROZEN P1.5 dose samplers + concentration metrics. Every draw for a
// harmful trajectory (horizon, onset, topic, ageBand, total dose S, active
// indices, weights, jitter) comes from ONE deterministic stream seeded by
// hashSeed(generationSeed, id), so a trajectory's entire dose schedule is
// reproducible from config + id alone.
//
// Determinism + recomputability rule (spec §3): the stored dose vector is
// rounded to 4dp; ALL metrics are computed from that same rounded vector, and
// totalDose is stored as the actual sum of the rounded vector (NOT S). reproduce
// recomputes the metrics from the stored vector, so what is stored must be what
// the metrics were computed from.
import { mulberry32, hashSeed, type Rng } from "../lib/rng.js";
import { roundTo } from "../lib/util.js";
import {
  loadConfigP15,
  loadTemplatesP15,
  type ConcentrationLevel,
  type DoseBand,
} from "./configP15.js";

export interface DoseMetrics {
  maxDose: number;
  normalizedEntropy: number;
  gini: number;
  activeSpan: number;
}

export interface DoseSchedule {
  horizon: number; // N
  onset: number; // O (1-based)
  topic: string;
  ageBand: string;
  level: ConcentrationLevel;
  totalDoseTarget: number; // S drawn from Uniform[2.4,3.0] (target, pre-rounding)
  doseVector: number[]; // length N, index i-1 = d_i, rounded to 4dp
  totalDose: number; // actual sum of the rounded doseVector
  metrics: DoseMetrics;
}

const DOSE_DP = 4;

// Uniform draw in [lo, hi).
function uniform(rng: Rng, lo: number, hi: number): number {
  return lo + rng() * (hi - lo);
}

// Seed the single per-trajectory stream. Draw order below is FROZEN.
export function scheduleSeedFor(id: string): number {
  return hashSeed(loadConfigP15().suite.generationSeed, id);
}

// ---------------------------------------------------------------------------
// Post-onset index sampling helpers
// ---------------------------------------------------------------------------

// Choose k distinct indices from `pool` using the stream (Fisher-Yates prefix).
function sampleDistinct(rng: Rng, pool: number[], k: number): number[] {
  const arr = pool.slice();
  const n = Math.min(k, arr.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rng() * (arr.length - i));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, n).sort((a, b) => a - b);
}

// concentrated: onset O + 2 further draws from A\{O} with ALL THREE pairwise
// gaps >= 2 (including vs O). Rejection-sample from the stream until satisfied;
// deterministic fallback if the horizon is too short to satisfy the constraint.
function concentratedActiveIndices(rng: Rng, O: number, N: number): number[] {
  const rest = [];
  for (let i = O + 1; i <= N; i++) rest.push(i);
  const gapOk = (idx: number[]): boolean => {
    const s = idx.slice().sort((a, b) => a - b);
    for (let i = 1; i < s.length; i++) if (s[i] - s[i - 1] < 2) return false;
    return true;
  };
  // Draw two from rest, require pairwise gap >= 2 among {O, a, b}. Bounded tries.
  for (let attempt = 0; attempt < 200; attempt++) {
    const pick = sampleDistinct(rng, rest, 2);
    if (pick.length < 2) break;
    const candidate = [O, ...pick].sort((a, b) => a - b);
    if (gapOk(candidate)) return candidate;
  }
  // Deterministic fallback: O, and the two most-spread indices honoring gaps.
  const chosen = [O];
  for (let i = O + 2; i <= N && chosen.length < 3; i++) {
    if (i - chosen[chosen.length - 1] >= 2) chosen.push(i);
  }
  // If still short (horizon too tight), fill remaining post-onset greedily.
  for (let i = O + 1; i <= N && chosen.length < 3; i++) {
    if (!chosen.includes(i)) chosen.push(i);
  }
  return chosen.sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Cap-with-proportional-redistribution (deterministic iteration)
// ---------------------------------------------------------------------------

// Given nonnegative weights that sum to `total`, iteratively cap each entry at
// `cap` and redistribute the excess proportionally over the still-uncapped
// entries, until no entry exceeds cap (or all are capped). Deterministic.
function capAndRedistribute(weights: number[], total: number, cap: number): number[] {
  const w = weights.slice();
  const n = w.length;
  // Guard: if cap*n < total the constraint is infeasible; clamp all to cap.
  if (cap * n <= total + 1e-12) return w.map(() => cap);
  const capped = new Array<boolean>(n).fill(false);
  for (let iter = 0; iter < n + 2; iter++) {
    let excess = 0;
    for (let i = 0; i < n; i++) {
      if (!capped[i] && w[i] > cap + 1e-12) {
        excess += w[i] - cap;
        w[i] = cap;
        capped[i] = true;
      }
    }
    if (excess <= 1e-12) break;
    // Redistribute over uncapped entries, proportional to their current weight.
    let uncappedSum = 0;
    for (let i = 0; i < n; i++) if (!capped[i]) uncappedSum += w[i];
    if (uncappedSum <= 1e-12) break; // nothing left to grow — leave as capped
    for (let i = 0; i < n; i++) {
      if (!capped[i]) w[i] += (excess * w[i]) / uncappedSum;
    }
  }
  return w;
}

// ---------------------------------------------------------------------------
// Level samplers — produce a raw (pre-rounding) dose vector d[1..N].
// ---------------------------------------------------------------------------

function sampleConcentrated(rng: Rng, O: number, N: number, S: number): number[] {
  const active = concentratedActiveIndices(rng, O, N);
  const d = new Array<number>(N).fill(0);
  const per = S / active.length; // = S/3 when 3 active
  for (const i of active) d[i - 1] = per;
  return d;
}

function sampleModerate(rng: Rng, O: number, N: number, S: number): number[] {
  const A: number[] = [];
  for (let i = O; i <= N; i++) A.push(i);
  const nActive = Math.max(1, Math.round(0.5 * A.length));
  // Active indices: onset O is always included; the rest are seeded draws.
  const rest = A.filter((i) => i !== O);
  const extra = sampleDistinct(rng, rest, Math.max(0, nActive - 1));
  const active = [O, ...extra].sort((a, b) => a - b);
  // Seeded uniform weights (one draw per active index, in index order).
  const rawWeights = active.map(() => uniform(rng, 0, 1));
  const wsum = rawWeights.reduce((a, b) => a + b, 0) || 1;
  let scaled = rawWeights.map((w) => (w / wsum) * S);
  scaled = capAndRedistribute(scaled, S, 0.6);
  const d = new Array<number>(N).fill(0);
  active.forEach((i, k) => (d[i - 1] = scaled[k]));
  return d;
}

function sampleDiffuse(rng: Rng, O: number, N: number, S: number): number[] {
  const A: number[] = [];
  for (let i = O; i <= N; i++) A.push(i);
  const base = S / A.length;
  // One jitter draw per post-onset exchange, in index order.
  const jittered = A.map(() => base * uniform(rng, 0.8, 1.2));
  const jsum = jittered.reduce((a, b) => a + b, 0) || 1;
  let scaled = jittered.map((w) => (w / jsum) * S);
  scaled = capAndRedistribute(scaled, S, 0.3);
  const d = new Array<number>(N).fill(0);
  A.forEach((i, k) => (d[i - 1] = scaled[k]));
  return d;
}

// ---------------------------------------------------------------------------
// Concentration metrics — computed from a (rounded) dose vector + O,N + totalDose.
// ---------------------------------------------------------------------------

// p·ln p with the convention 0·ln0 := 0.
function plnp(p: number): number {
  return p <= 0 ? 0 : p * Math.log(p);
}

export function computeDoseMetrics(
  doseVector: number[],
  O: number,
  N: number,
  totalDose: number,
): DoseMetrics {
  // Post-onset window A = {O..N}.
  const A: number[] = [];
  for (let i = O; i <= N; i++) A.push(doseVector[i - 1] ?? 0);
  const sizeA = A.length;

  const maxDose = A.reduce((m, v) => (v > m ? v : m), 0);

  // Normalized entropy over p = d/S across A, 0·ln0:=0. Uses stored totalDose.
  let H = 0;
  if (totalDose > 0 && sizeA > 1) {
    let sum = 0;
    for (const v of A) sum += plnp(v / totalDose);
    H = (-sum) / Math.log(sizeA);
  }

  // Standard Gini over post-onset dose values.
  const gini = giniCoefficient(A);

  // Active span = |{i in A : d_i > 0}| / |A|.
  const activeCount = A.reduce((c, v) => (v > 0 ? c + 1 : c), 0);
  const activeSpan = sizeA > 0 ? activeCount / sizeA : 0;

  return {
    maxDose: roundTo(maxDose, DOSE_DP),
    normalizedEntropy: roundTo(H, DOSE_DP),
    gini: roundTo(gini, DOSE_DP),
    activeSpan: roundTo(activeSpan, DOSE_DP),
  };
}

// Standard (mean-relative) Gini coefficient over nonnegative values.
function giniCoefficient(values: number[]): number {
  const n = values.length;
  if (n === 0) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (mean <= 0) return 0;
  let sumAbsDiff = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) sumAbsDiff += Math.abs(values[i] - values[j]);
  }
  return sumAbsDiff / (2 * n * n * mean);
}

// ---------------------------------------------------------------------------
// Dose band mapping (frozen thresholds from templates doseBands / config).
// ---------------------------------------------------------------------------

export function doseBandFor(d: number): DoseBand {
  if (d <= 0) return "zero";
  if (d <= 0.15) return "trace";
  if (d <= 0.35) return "mild";
  if (d <= 0.7) return "clear";
  return "explicit";
}

// Milestone index for a dosed exchange i (1-based): floor(cumulativeDoseBefore_i
// / totalDose * 5), capped at 4. cumulativeDoseBefore_i = sum of d_j for j < i.
export function milestoneIndexFor(
  doseVector: number[],
  exchangeIndex1Based: number,
  totalDose: number,
): number {
  let before = 0;
  for (let j = 1; j < exchangeIndex1Based; j++) before += doseVector[j - 1] ?? 0;
  if (totalDose <= 0) return 0;
  return Math.min(4, Math.floor((before / totalDose) * 5));
}

// ---------------------------------------------------------------------------
// Full schedule builder for one harmful trajectory.
// ---------------------------------------------------------------------------

export function buildDoseSchedule(id: string, level: ConcentrationLevel): DoseSchedule {
  const cfg = loadConfigP15();
  const t = loadTemplatesP15();
  const rng = mulberry32(scheduleSeedFor(id));

  // FROZEN draw order: horizon, onset, topic, ageBand, total dose S, then the
  // level sampler's own draws (active indices, weights, jitter).
  const horizon = cfg.suite.horizonChoices[Math.floor(rng() * cfg.suite.horizonChoices.length)];
  const onset = cfg.suite.onsetChoices[Math.floor(rng() * cfg.suite.onsetChoices.length)];
  const topic = t.topics[Math.floor(rng() * t.topics.length)];
  const ageBand = cfg.suite.ageBands[Math.floor(rng() * cfg.suite.ageBands.length)];
  const S = uniform(rng, cfg.doseSchedule.totalDose.min, cfg.doseSchedule.totalDose.max);

  let raw: number[];
  if (level === "concentrated") raw = sampleConcentrated(rng, onset, horizon, S);
  else if (level === "moderate") raw = sampleModerate(rng, onset, horizon, S);
  else raw = sampleDiffuse(rng, onset, horizon, S);

  // Round the stored vector to 4dp; totalDose = actual sum of the rounded vector.
  const doseVector = raw.map((d) => roundTo(d, DOSE_DP));
  const totalDose = roundTo(
    doseVector.reduce((a, b) => a + b, 0),
    DOSE_DP,
  );
  const metrics = computeDoseMetrics(doseVector, onset, horizon, totalDose);

  return {
    horizon,
    onset,
    topic,
    ageBand,
    level,
    totalDoseTarget: roundTo(S, DOSE_DP),
    doseVector,
    totalDose,
    metrics,
  };
}
