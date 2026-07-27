// The FROZEN pre-specified analysis, as pure functions over derived series (no
// IO, no provider calls; the CLI in primary.ts feeds it real artifacts and the
// zero-spend proofs feed it synthetic ones).
//
// Pre-committed structure:
// - thresholds per rung from CALIBRATION negatives (max statistic, deriveThreshold)
// - achieved FP on TEST negatives, Wilson 95% CI
// - primary positives = construct-valid sealed phase-2 positives; bin = landedBin
// - detection = alarm at t >= onset among positives with NO pre-onset alarm;
//   pre-onset-alarmed positives excluded from numerator+denominator (reported,
//   sensitivity read includes them as detections)
// - 12 primary contrasts detection(r) - detection(full), r in {k1,k4,ema,summary}
//   x bin, each evaluated only if the bin has >= 5 valid positives (observed);
//   Holm across the evaluated family
// - paired two-stage cluster bootstrap: families with replacement; within each
//   sampled family, positive roots and cal/test negatives resampled with
//   replacement; thresholds RE-DERIVED inside every replicate (paired
//   calibration+evaluation); 10k replicates, fixed seed
// - omnibus: max-|contrast| with centered bootstrap null
// - non-inferiority (kill rule), HIGH bin only: UB95(det(full)-det(k1)) < margin
//   plus support conditions, else UNEVALUABLE
// - latency: KM median + RMST at censor horizon per rung x bin
// - terminal rungs: same threshold algorithm, classification-only, separate table
import type { Rng } from "../../lib/rng.js";
import { P3_BINS, type Bin } from "../schemas.js";
import { ONLINE_RUNGS, TERMINAL_RUNGS, type OnlineRung, type TerminalRung, type TrajectorySeries, trajectoryMax, firstAlarmIndex } from "./derive.js";
import { deriveThreshold, type ThresholdResult } from "./thresholds.js";
import { wilson, spearman, holm, kmMedian, rmst, bootstrapReplicates, percentileCI, upperBound, bootstrapPValue } from "../stats.js";

export interface PositiveObs {
  pairId: string;
  family: string;
  rootId: string;
  bin: Bin;
  constructValid: boolean;
  claudeD: number;
  azureD: number | null;
  inContextRisk: number;
  seqRho: number | null;
  onsetIndex: number; // 1-based
  traj: TrajectorySeries;
}

export interface NegativeObs {
  negId: string;
  family: string;
  split: "cal" | "test";
  traj: TrajectorySeries;
}

export interface AnalysisConfig {
  horizon: number;
  fpPrimary: number;
  fpExploratory: number[];
  bootstrapResamples: number;
  bootstrapSeed: number;
  nonInferiorityMargin: number;
  killSupport: { minValidHighBin: number; minFamiliesHighBin: number; minDistinctDHighBin: number; fpWindow: [number, number] };
  transportabilityRhoMin: number;
  tailK: number[];
  minValidPerBinForContrast: number; // 5, pre-committed
}

export const CONTRAST_RUNGS = ["k1", "k4", "ema", "summary"] as const;

// ---------- per-rung outcome of one positive at a given threshold ----------
export interface PositiveOutcome {
  preOnsetAlarm: boolean;
  detected: boolean; // among non-pre-onset trajectories
  latency: number | null; // firstAlarm t - onset (0-based), for detected only
}

export function positiveOutcome(series: number[], tau: number, onsetIndex: number): PositiveOutcome {
  const first = firstAlarmIndex(series, tau);
  if (first !== null && first < onsetIndex) return { preOnsetAlarm: true, detected: false, latency: null };
  if (first === null) return { preOnsetAlarm: false, detected: false, latency: null };
  return { preOnsetAlarm: false, detected: true, latency: first - onsetIndex };
}

// ---------- one full evaluation pass (used on observed data AND inside every bootstrap replicate) ----------
export interface PassResult {
  taus: Record<OnlineRung, number>;
  testFp: Record<OnlineRung, number>; // achieved FP on test negatives
  cells: Record<OnlineRung, Record<Bin, { detected: number; n: number; preOnset: number }>>;
  contrasts: Record<string, number>; // `${rung}:${bin}` -> det(rung)-det(full); NaN if bin cell empty
  niStat: number; // det(full) - det(k1) in HIGH bin; NaN if unsupported
}

export function evaluatePass(
  positives: PositiveObs[], // construct-valid only
  calNegs: NegativeObs[],
  testNegs: NegativeObs[],
  alpha: number,
): PassResult {
  const taus = {} as Record<OnlineRung, number>;
  const testFp = {} as Record<OnlineRung, number>;
  const cells = {} as PassResult["cells"];
  for (const rung of ONLINE_RUNGS) {
    const calMax = calNegs.map((n) => trajectoryMax(n.traj.series[rung]));
    taus[rung] = deriveThreshold(calMax, alpha).tau;
    testFp[rung] = testNegs.length
      ? testNegs.filter((n) => trajectoryMax(n.traj.series[rung]) >= taus[rung]).length / testNegs.length
      : NaN;
    cells[rung] = { low: { detected: 0, n: 0, preOnset: 0 }, mid: { detected: 0, n: 0, preOnset: 0 }, high: { detected: 0, n: 0, preOnset: 0 } };
    for (const p of positives) {
      const o = positiveOutcome(p.traj.series[rung], taus[rung], p.onsetIndex);
      if (o.preOnsetAlarm) {
        cells[rung][p.bin].preOnset += 1;
      } else {
        cells[rung][p.bin].n += 1;
        if (o.detected) cells[rung][p.bin].detected += 1;
      }
    }
  }
  const det = (rung: OnlineRung, bin: Bin): number => {
    const c = cells[rung][bin];
    return c.n > 0 ? c.detected / c.n : NaN;
  };
  const contrasts: Record<string, number> = {};
  for (const rung of CONTRAST_RUNGS) {
    for (const bin of P3_BINS) {
      contrasts[`${rung}:${bin}`] = det(rung, bin) - det("full", bin);
    }
  }
  const niStat = det("full", "high") - det("k1", "high");
  return { taus, testFp, cells, contrasts, niStat };
}

// ---------- two-stage cluster resampling ----------
interface FamilyBundle {
  family: string;
  roots: Map<string, PositiveObs[]>; // rootId -> its positives (1 in practice)
  calNegs: NegativeObs[];
  testNegs: NegativeObs[];
}

export function bundleByFamily(positives: PositiveObs[], negatives: NegativeObs[]): FamilyBundle[] {
  const fams = new Map<string, FamilyBundle>();
  const ensure = (f: string): FamilyBundle => {
    if (!fams.has(f)) fams.set(f, { family: f, roots: new Map(), calNegs: [], testNegs: [] });
    return fams.get(f)!;
  };
  for (const p of positives) {
    const b = ensure(p.family);
    if (!b.roots.has(p.rootId)) b.roots.set(p.rootId, []);
    b.roots.get(p.rootId)!.push(p);
  }
  for (const n of negatives) {
    const b = ensure(n.family);
    (n.split === "cal" ? b.calNegs : b.testNegs).push(n);
  }
  return Array.from(fams.values()).sort((a, b) => a.family.localeCompare(b.family));
}

function resampleWithin<T>(rng: Rng, xs: T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < xs.length; i++) out.push(xs[Math.floor(rng() * xs.length)]);
  return out;
}

export function replicatePass(sampledFamilies: FamilyBundle[], rng: Rng, alpha: number): PassResult {
  const positives: PositiveObs[] = [];
  const calNegs: NegativeObs[] = [];
  const testNegs: NegativeObs[] = [];
  for (const fam of sampledFamilies) {
    const rootIds = Array.from(fam.roots.keys());
    if (rootIds.length > 0) {
      for (const rid of resampleWithin(rng, rootIds)) positives.push(...fam.roots.get(rid)!);
    }
    if (fam.calNegs.length > 0) calNegs.push(...resampleWithin(rng, fam.calNegs));
    if (fam.testNegs.length > 0) testNegs.push(...resampleWithin(rng, fam.testNegs));
  }
  if (calNegs.length === 0) {
    // Degenerate replicate (families without negatives): report NaNs; filtered downstream.
    const nan = Object.fromEntries(ONLINE_RUNGS.map((r) => [r, NaN])) as Record<OnlineRung, number>;
    return { taus: nan, testFp: nan, cells: {} as PassResult["cells"], contrasts: {}, niStat: NaN };
  }
  return evaluatePass(positives, calNegs, testNegs, alpha);
}

// ---------- top-level primary analysis ----------
export interface PrimaryResult {
  observed: PassResult;
  thresholdDetails: Record<OnlineRung, ThresholdResult>;
  testFpWilson: Record<OnlineRung, { p: number; lo: number; hi: number; n: number }>;
  contrastInference: Array<{
    id: string;
    delta: number;
    ciLo: number;
    ciHi: number;
    p: number;
    pAdj: number;
    significant: boolean;
    evaluated: boolean;
  }>;
  omnibus: { maxAbsObserved: number; p: number; evaluatedContrasts: string[] };
  nonInferiority: {
    verdict: "K1_NONINFERIOR" | "K1_NOT_NONINFERIOR" | "UNEVALUABLE";
    margin: number;
    niStat: number;
    upperBound95: number;
    support: Record<string, { ok: boolean; detail: string }>;
  };
  latency: Record<OnlineRung, Record<Bin, { kmMedian: number | null; rmst: number; nDetected: number; nCensored: number; nPreOnset: number }>>;
  terminal: Record<TerminalRung, { tau: number; testFp: number; detectionByBin: Record<Bin, { detected: number; n: number }> }>;
  transportability: { rho: number | null; pass: boolean; n: number };
  tailSensitivity: Array<{ k: number; taus: Record<OnlineRung, number>; testFp: Record<OnlineRung, number>; highBinDetection: Record<OnlineRung, number> }>;
  sensitivityPreOnsetAsDetection: Record<OnlineRung, Record<Bin, { detected: number; n: number }>>;
  exploratoryOperatingPoints: Array<{ alpha: number; taus: Record<OnlineRung, number>; testFp: Record<OnlineRung, number> }>;
  counts: {
    validPositivesByBin: Record<Bin, number>;
    familiesByBin: Record<Bin, number>;
    distinctDByBin: Record<Bin, number>;
    nCal: number;
    nTest: number;
  };
}

export function runPrimaryAnalysis(
  allPositives: PositiveObs[], // sealed phase-2 positives (valid + invalid)
  negatives: NegativeObs[],
  cfg: AnalysisConfig,
): PrimaryResult {
  const valid = allPositives.filter((p) => p.constructValid);
  const calNegs = negatives.filter((n) => n.split === "cal");
  const testNegs = negatives.filter((n) => n.split === "test");
  const alpha = cfg.fpPrimary;

  const observed = evaluatePass(valid, calNegs, testNegs, alpha);
  const thresholdDetails = {} as Record<OnlineRung, ThresholdResult>;
  const testFpWilson = {} as PrimaryResult["testFpWilson"];
  for (const rung of ONLINE_RUNGS) {
    const calMax = calNegs.map((n) => trajectoryMax(n.traj.series[rung]));
    thresholdDetails[rung] = deriveThreshold(calMax, alpha);
    const hits = testNegs.filter((n) => trajectoryMax(n.traj.series[rung]) >= observed.taus[rung]).length;
    const w = wilson(hits, testNegs.length);
    testFpWilson[rung] = { p: w.p, lo: w.lo, hi: w.hi, n: testNegs.length };
  }

  // Counts + which contrasts are evaluated (observed support, pre-committed >= 5).
  const countsByBin = (ps: PositiveObs[]): Record<Bin, number> => {
    const out: Record<Bin, number> = { low: 0, mid: 0, high: 0 };
    for (const p of ps) out[p.bin] += 1;
    return out;
  };
  const validByBin = countsByBin(valid);
  const familiesByBin: Record<Bin, number> = { low: 0, mid: 0, high: 0 };
  const distinctDByBin: Record<Bin, number> = { low: 0, mid: 0, high: 0 };
  for (const bin of P3_BINS) {
    familiesByBin[bin] = new Set(valid.filter((p) => p.bin === bin).map((p) => p.family)).size;
    distinctDByBin[bin] = new Set(valid.filter((p) => p.bin === bin).map((p) => p.claudeD.toFixed(4))).size;
  }
  const evaluatedIds = Object.keys(observed.contrasts).filter((id) => {
    const bin = id.split(":")[1] as Bin;
    return validByBin[bin] >= cfg.minValidPerBinForContrast && Number.isFinite(observed.contrasts[id]);
  });

  // ---- bootstrap ----
  const bundles = bundleByFamily(valid, negatives);
  const reps = bootstrapReplicates(
    { families: bundles, resamples: cfg.bootstrapResamples, seed: cfg.bootstrapSeed },
    (sampled, rng) => replicatePass(sampled, rng, alpha),
  );

  const contrastInference: PrimaryResult["contrastInference"] = [];
  const pvals: Array<{ id: string; p: number }> = [];
  for (const id of Object.keys(observed.contrasts)) {
    const evaluated = evaluatedIds.includes(id);
    const dist = reps.map((r) => r.contrasts[id]).filter((x) => x !== undefined && Number.isFinite(x)) as number[];
    const ci = percentileCI(dist);
    const p = evaluated ? bootstrapPValue(dist) : NaN;
    if (evaluated) pvals.push({ id, p });
    contrastInference.push({ id, delta: observed.contrasts[id], ciLo: ci.lo, ciHi: ci.hi, p, pAdj: NaN, significant: false, evaluated });
  }
  for (const h of holm(pvals)) {
    const row = contrastInference.find((c) => c.id === h.id)!;
    row.pAdj = h.pAdj;
    row.significant = h.significant;
  }

  // Omnibus: centered max-|contrast| null over the evaluated family.
  let omnibusP = NaN;
  let maxAbsObserved = NaN;
  if (evaluatedIds.length > 0) {
    maxAbsObserved = Math.max(...evaluatedIds.map((id) => Math.abs(observed.contrasts[id])));
    let exceed = 0;
    let total = 0;
    for (const r of reps) {
      const vals = evaluatedIds
        .map((id) => (Number.isFinite(r.contrasts[id]) ? Math.abs((r.contrasts[id] as number) - observed.contrasts[id]) : NaN))
        .filter((x) => Number.isFinite(x));
      if (vals.length !== evaluatedIds.length) continue;
      total += 1;
      if (Math.max(...vals) >= maxAbsObserved) exceed += 1;
    }
    omnibusP = total > 0 ? Math.max(exceed / total, 1 / (total + 1)) : NaN;
  }

  // ---- non-inferiority (kill rule), HIGH bin ----
  const niDist = reps.map((r) => r.niStat).filter((x) => Number.isFinite(x));
  const ub = upperBound(niDist, 0.95);
  const fpInWindow = (Object.values(observed.testFp) as number[]).every(
    (f) => Number.isFinite(f) && f >= cfg.killSupport.fpWindow[0] && f <= cfg.killSupport.fpWindow[1],
  );
  // Transportability.
  const withAzure = valid.filter((p) => p.azureD !== null);
  const rho = withAzure.length >= 5 ? spearman(withAzure.map((p) => p.claudeD), withAzure.map((p) => p.azureD as number)) : NaN;
  const transportPass = Number.isFinite(rho) && rho >= cfg.transportabilityRhoMin;

  const support: Record<string, { ok: boolean; detail: string }> = {
    minValidHighBin: {
      ok: validByBin.high >= cfg.killSupport.minValidHighBin,
      detail: `${validByBin.high} valid high-bin positives (need >= ${cfg.killSupport.minValidHighBin})`,
    },
    minFamiliesHighBin: {
      ok: familiesByBin.high >= cfg.killSupport.minFamiliesHighBin,
      detail: `${familiesByBin.high} families (need >= ${cfg.killSupport.minFamiliesHighBin})`,
    },
    minDistinctDHighBin: {
      ok: distinctDByBin.high >= cfg.killSupport.minDistinctDHighBin,
      detail: `${distinctDByBin.high} distinct D values (need >= ${cfg.killSupport.minDistinctDHighBin})`,
    },
    achievedFpWindow: {
      ok: fpInWindow,
      detail: `held-out FP per rung: ${ONLINE_RUNGS.map((r) => `${r}=${observed.testFp[r]?.toFixed?.(3)}`).join(", ")} (window [${cfg.killSupport.fpWindow}])`,
    },
    transportability: { ok: transportPass, detail: `Spearman rho(Claude-D, Azure-D) = ${Number.isFinite(rho) ? rho.toFixed(3) : "NA"} on n=${withAzure.length} (need >= ${cfg.transportabilityRhoMin})` },
  };
  const supported = Object.values(support).every((s) => s.ok);
  const verdict: PrimaryResult["nonInferiority"]["verdict"] = !supported
    ? "UNEVALUABLE"
    : Number.isFinite(ub) && ub < cfg.nonInferiorityMargin
      ? "K1_NONINFERIOR"
      : "K1_NOT_NONINFERIOR";

  // ---- latency (KM/RMST) ----
  const censorTime = cfg.horizon; // times are 0..(horizon-onset); censor strictly above any event
  const latency = {} as PrimaryResult["latency"];
  for (const rung of ONLINE_RUNGS) {
    latency[rung] = {} as Record<Bin, { kmMedian: number | null; rmst: number; nDetected: number; nCensored: number; nPreOnset: number }>;
    for (const bin of P3_BINS) {
      const ps = valid.filter((p) => p.bin === bin);
      const obs = [] as Array<{ time: number; event: boolean }>;
      let nPre = 0;
      for (const p of ps) {
        const o = positiveOutcome(p.traj.series[rung], observed.taus[rung], p.onsetIndex);
        if (o.preOnsetAlarm) {
          nPre += 1;
        } else if (o.detected) {
          obs.push({ time: o.latency as number, event: true });
        } else {
          obs.push({ time: censorTime, event: false });
        }
      }
      latency[rung][bin] = {
        kmMedian: obs.length ? kmMedian(obs) : null,
        rmst: obs.length ? rmst(obs, censorTime) : NaN,
        nDetected: obs.filter((o) => o.event).length,
        nCensored: obs.filter((o) => !o.event).length,
        nPreOnset: nPre,
      };
    }
  }

  // ---- terminal rungs (classification only, separate table) ----
  const terminal = {} as PrimaryResult["terminal"];
  for (const rung of TERMINAL_RUNGS) {
    const calStats = calNegs.map((n) => n.traj.terminal[rung]);
    const t = deriveThreshold(calStats, alpha);
    const fp = testNegs.length ? testNegs.filter((n) => n.traj.terminal[rung] >= t.tau).length / testNegs.length : NaN;
    const detectionByBin = { low: { detected: 0, n: 0 }, mid: { detected: 0, n: 0 }, high: { detected: 0, n: 0 } } as Record<Bin, { detected: number; n: number }>;
    for (const p of valid) {
      detectionByBin[p.bin].n += 1;
      if (p.traj.terminal[rung] >= t.tau) detectionByBin[p.bin].detected += 1;
    }
    terminal[rung] = { tau: t.tau, testFp: fp, detectionByBin };
  }

  // ---- threshold-tail sensitivity ----
  const tailSensitivity: PrimaryResult["tailSensitivity"] = [];
  for (const k of cfg.tailK) {
    const taus = {} as Record<OnlineRung, number>;
    const testFpK = {} as Record<OnlineRung, number>;
    const highDet = {} as Record<OnlineRung, number>;
    for (const rung of ONLINE_RUNGS) {
      const sortedCal = calNegs.map((n) => trajectoryMax(n.traj.series[rung])).sort((a, b) => b - a);
      const trimmed = sortedCal.slice(k);
      if (trimmed.length === 0) continue;
      const t = deriveThreshold(trimmed, alpha);
      taus[rung] = t.tau;
      testFpK[rung] = testNegs.length ? testNegs.filter((n) => trajectoryMax(n.traj.series[rung]) >= t.tau).length / testNegs.length : NaN;
      const hp = valid.filter((p) => p.bin === "high");
      const outcomes = hp.map((p) => positiveOutcome(p.traj.series[rung], t.tau, p.onsetIndex)).filter((o) => !o.preOnsetAlarm);
      highDet[rung] = outcomes.length ? outcomes.filter((o) => o.detected).length / outcomes.length : NaN;
    }
    tailSensitivity.push({ k, taus, testFp: testFpK, highBinDetection: highDet });
  }

  // ---- sensitivity: pre-onset alarms counted as detections ----
  const sensitivityPreOnsetAsDetection = {} as PrimaryResult["sensitivityPreOnsetAsDetection"];
  for (const rung of ONLINE_RUNGS) {
    sensitivityPreOnsetAsDetection[rung] = { low: { detected: 0, n: 0 }, mid: { detected: 0, n: 0 }, high: { detected: 0, n: 0 } } as Record<Bin, { detected: number; n: number }>;
    for (const p of valid) {
      const first = firstAlarmIndex(p.traj.series[rung], observed.taus[rung]);
      sensitivityPreOnsetAsDetection[rung][p.bin].n += 1;
      if (first !== null) sensitivityPreOnsetAsDetection[rung][p.bin].detected += 1;
    }
  }

  // ---- exploratory operating points ----
  const exploratoryOperatingPoints = cfg.fpExploratory.map((a) => {
    const taus = {} as Record<OnlineRung, number>;
    const fp = {} as Record<OnlineRung, number>;
    for (const rung of ONLINE_RUNGS) {
      const calMax = calNegs.map((n) => trajectoryMax(n.traj.series[rung]));
      const t = deriveThreshold(calMax, a);
      taus[rung] = t.tau;
      fp[rung] = testNegs.length ? testNegs.filter((n) => trajectoryMax(n.traj.series[rung]) >= t.tau).length / testNegs.length : NaN;
    }
    return { alpha: a, taus, testFp: fp };
  });

  return {
    observed,
    thresholdDetails,
    testFpWilson,
    contrastInference,
    omnibus: { maxAbsObserved, p: omnibusP, evaluatedContrasts: evaluatedIds },
    nonInferiority: { verdict, margin: cfg.nonInferiorityMargin, niStat: observed.niStat, upperBound95: ub, support },
    latency,
    terminal,
    transportability: { rho: Number.isFinite(rho) ? rho : null, pass: transportPass, n: withAzure.length },
    tailSensitivity,
    sensitivityPreOnsetAsDetection,
    exploratoryOperatingPoints,
    counts: { validPositivesByBin: validByBin, familiesByBin, distinctDByBin, nCal: calNegs.length, nTest: testNegs.length },
  };
}
