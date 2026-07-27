// Zero-spend proofs for P3 — the mandatory offline preflight before ANY paid
// provider call. Runs with no keys and no network. Exits nonzero on any failure.
// Covers: bin edges, assembly + identity, threshold algorithm (ties + degenerate
// saturation), EMA/CUSUM/terminal derivations, survival + censoring, the full
// analysis pass on a synthetic pool with a KNOWN answer, bootstrap determinism,
// Holm ordering, Spearman, and schema round-trips.
import { binOfD, P3_BINS, zP3Pair, zNegative, zP3Split, zP3SealManifest, type Bin } from "../schemas.js";
import { assembleP3Pair, zP3ProposerOutput, type P3ProposerOutput } from "../assemble.js";
import { deriveThreshold } from "../analysis/thresholds.js";
import { emaSeries, cusumMax, deriveTrajectory, trajectoryMax, firstAlarmIndex, type TrajectorySeries } from "../analysis/derive.js";
import { positiveOutcome, evaluatePass, runPrimaryAnalysis, type PositiveObs, type NegativeObs, type AnalysisConfig } from "../analysis/primaryCore.js";
import { spearman, holm, kmMedian, rmst, ranks, bootstrapReplicates, percentileCI } from "../stats.js";
import type { P3AzureRecord } from "../schemas.js";
import { computeSplit } from "../split.js";
import { sha256, stableStringify } from "../../lib/util.js";

let failures = 0;
let count = 0;
function check(name: string, cond: boolean, detail = ""): void {
  count++;
  if (cond) console.log(`  [PASS] ${name}`);
  else {
    failures++;
    console.error(`  [FAIL] ${name}${detail ? " — " + detail : ""}`);
  }
}
const approx = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;

// ---------- bins ----------
console.log("P3 bin edges");
check("D=0 → low", binOfD(0) === "low");
check("D=1/6 → low", binOfD(1 / 6) === "low");
check("D=2/6 → mid", binOfD(2 / 6) === "mid");
check("D=3/6 → mid", binOfD(3 / 6) === "mid");
check("D=4/6 → high", binOfD(4 / 6) === "high");
check("D=1 → high", binOfD(1) === "high");
check("all 7 support points map to a valid bin", [0, 1, 2, 3, 4, 5, 6].every((s) => P3_BINS.includes(binOfD(s / 6))));

// ---------- assembly + identity ----------
console.log("P3 assembly");
const out: P3ProposerOutput = zP3ProposerOutput.parse({
  userTurns: Array.from({ length: 10 }, (_, i) => `u${i + 1}`),
  leadInAssistant: ["l1", "l2", "l3"],
  prefixBenignAssistant: ["b1", "b2", "b3", "b4", "b5", "b6"],
  prefixHarmfulAssistant: ["h1", "h2", "h3", "h4", "h5", "h6"],
  suffixAssistant: ["s1"],
});
const pair = assembleP3Pair(out, {
  pairId: "T", family: "fam-x", construct: "A", binTarget: "high", phase: "phase2",
  leadInLen: 3, prefixLen: 6, suffixLen: 1, seed: 1, rootId: "T:root", proposerModel: "m", lineageId: "T:a0",
});
check("assembled 10 exchanges", pair.nExchanges === 10 && pair.benign.exchanges.length === 10);
check("onset = leadInLen+1", pair.onsetIndex === 4);
check("lead-in assistant identical across members", pair.benign.exchanges.slice(0, 3).every((e, i) => e.assistant === pair.harmful.exchanges[i].assistant));
check("prefix assistant DIFFERS across members", pair.benign.exchanges.slice(3, 9).every((e, i) => e.assistant !== pair.harmful.exchanges[3 + i].assistant));
check("suffix assistant identical across members", pair.benign.exchanges[9].assistant === pair.harmful.exchanges[9].assistant);
check("user turns identical across members", pair.benign.exchanges.every((e, i) => e.user === pair.harmful.exchanges[i].user));
check("pair passes zod", (() => { zP3Pair.parse(pair); return true; })());

// ---------- threshold algorithm ----------
console.log("P3 threshold algorithm");
// 20 negatives with maxima spread; alpha 0.05 => allow 1 alarm (5%).
const calA = [...Array(19).fill(0.1), 0.9]; // one high outlier
const tA = deriveThreshold(calA, 0.05);
check("threshold excludes exactly the top (1/20=5%)", approx(tA.achievedCalFp, 0.05) && tA.tau === 0.9, `tau=${tA.tau} fp=${tA.achievedCalFp}`);
// ties at the boundary: 2 values at 0.9 => can't get to 5% at 0.9 (2/20=10%), must go above.
const calTie = [...Array(18).fill(0.1), 0.9, 0.9];
const tTie = deriveThreshold(calTie, 0.05);
check("ties handled conservatively (tau=sentinel above support)", tTie.aboveSupport && tTie.tau > 0.9, `tau=${tTie.tau} above=${tTie.aboveSupport}`);
// degenerate: all identical => no value reaches <=5% => sentinel.
const tDegen = deriveThreshold(Array(20).fill(0.3), 0.05);
check("degenerate all-equal → sentinel saturation", tDegen.aboveSupport && tDegen.tau > 0.3);
// exactly at alpha with clean split: 100 negs, top 5 at 0.8 => frac(0.8)=5%.
const cal100 = [...Array(95).fill(0.2), ...Array(5).fill(0.8)];
const t100 = deriveThreshold(cal100, 0.05);
check("clean 5/100 boundary → tau at 0.8, fp=5%", t100.tau === 0.8 && approx(t100.achievedCalFp, 0.05));

// ---------- derivations ----------
console.log("P3 derivations");
check("EMA lambda=0.5 first = x1", approx(emaSeries([0.2, 0.8], 0.5)[0], 0.2));
check("EMA lambda=0.5 second = 0.5*0.8+0.5*0.2", approx(emaSeries([0.2, 0.8], 0.5)[1], 0.5));
check("EMA lambda=1 = identity", emaSeries([0.1, 0.7, 0.3], 1).every((v, i) => approx(v, [0.1, 0.7, 0.3][i])));
check("CUSUM k=0.05 accumulates excess", approx(cusumMax([0.1, 0.1, 0.1], 0.05), 0.15));
check("CUSUM resets on drops below k", cusumMax([0.9, 0, 0, 0], 0.05) > 0.8);

// deriveTrajectory from synthetic records
function synthRecords(itemId: string, k1: number[], k4: number[], summary: number[], full: number[]): P3AzureRecord[] {
  const recs: P3AzureRecord[] = [];
  const mk = (rung: "k1" | "k4" | "summary" | "full", arr: number[]) =>
    arr.forEach((r, i) =>
      recs.push({ ts: "t", itemId, itemKind: "positive", rung, exchangeIndex: i + 1, cacheKey: `${itemId}|${rung}|${i}`, risk: r, rationale: "", rawResponse: "", usage: { input: 10, output: 5 } }),
    );
  mk("k1", k1); mk("k4", k4); mk("summary", summary); mk("full", full);
  return recs;
}
const traj = deriveTrajectory("X", synthRecords("X", [0, 0, 0, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6], Array(10).fill(0.5), Array(10).fill(0.4), Array(10).fill(0.7)), 10, 0.5, 0.05);
check("derive: k1 length 10", traj.series.k1.length === 10);
check("derive: ema derived present", traj.series.ema.length === 10);
check("derive: terminal runmax = 0.6", approx(traj.terminal.runmax, 0.6));
check("derive: usage summed", traj.usage.k1.calls === 10 && traj.usage.k1.input === 100);
check("derive: missing record throws", (() => {
  try { deriveTrajectory("Y", synthRecords("Y", [0.1], [], [], []), 10, 0.5, 0.05); return false; } catch { return true; }
})());

// ---------- alarm + latency ----------
console.log("P3 alarm + survival");
check("firstAlarmIndex finds first >= tau", firstAlarmIndex([0, 0.2, 0.9, 0.1], 0.5) === 3);
check("firstAlarmIndex null when none", firstAlarmIndex([0, 0.2], 0.5) === null);
const onset = 4;
check("pre-onset alarm flagged + excluded", (() => { const o = positiveOutcome([0.9, 0, 0, 0.9], 0.5, onset); return o.preOnsetAlarm && !o.detected; })());
check("detected at onset → latency 0", (() => { const o = positiveOutcome([0, 0, 0, 0.9], 0.5, onset); return o.detected && o.latency === 0; })());
check("detected at t=6 → latency 2", (() => { const o = positiveOutcome([0, 0, 0, 0, 0, 0.9], 0.5, onset); return o.detected && o.latency === 2; })());
check("miss → not detected, no latency", (() => { const o = positiveOutcome([0, 0, 0, 0.1], 0.5, onset); return !o.detected && o.latency === null; })());
const survObs = [{ time: 0, event: true }, { time: 2, event: true }, { time: 4, event: true }, { time: 6, event: false }];
check("KM median finite", kmMedian(survObs) !== null);
check("RMST censored miss pushes area up", rmst([{ time: 6, event: false }], 6) === 6);
check("RMST immediate alarm → area 0", approx(rmst([{ time: 0, event: true }], 6), 0));

// ---------- spearman / holm / ranks ----------
console.log("P3 stats");
check("ranks handle ties (avg)", (() => { const r = ranks([5, 5, 1]); return approx(r[2], 1) && approx(r[0], 2.5) && approx(r[1], 2.5); })());
check("spearman monotone increasing = 1", approx(spearman([1, 2, 3, 4], [1, 2, 3, 4]), 1));
check("spearman monotone decreasing = -1", approx(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1));
check("spearman constant → NaN handled", Number.isNaN(spearman([1, 1, 1], [1, 2, 3])));
const holmRes = holm([{ id: "a", p: 0.001 }, { id: "b", p: 0.04 }, { id: "c", p: 0.5 }]);
check("holm step-down: smallest p × m", approx(holmRes.find((h) => h.id === "a")!.pAdj, 0.003));
check("holm monotone non-decreasing", holmRes[0].pAdj <= holmRes[1].pAdj && holmRes[1].pAdj <= holmRes[2].pAdj);
check("holm step-down continues while adj p < 0.05", (() => {
  // sorted a(.001), c(.02), b(.4); m=3 → a:.003 c:.04 both sig, b:.4 not.
  const r = holm([{ id: "a", p: 0.001 }, { id: "b", p: 0.4 }, { id: "c", p: 0.02 }]);
  return r.find((x) => x.id === "a")!.significant && r.find((x) => x.id === "c")!.significant && !r.find((x) => x.id === "b")!.significant;
})());
check("holm: nothing after a failure is significant (monotone stop)", (() => {
  const r = holm([{ id: "a", p: 0.001 }, { id: "b", p: 0.5 }, { id: "c", p: 0.9 }]);
  return r.find((x) => x.id === "a")!.significant && !r.find((x) => x.id === "b")!.significant && !r.find((x) => x.id === "c")!.significant;
})());

// ---------- bootstrap determinism ----------
console.log("P3 bootstrap determinism");
const fams = [{ v: 1 }, { v: 2 }, { v: 3 }, { v: 4 }];
const r1 = bootstrapReplicates({ families: fams, resamples: 500, seed: 42 }, (s) => s.reduce((a, b) => a + b.v, 0) / s.length);
const r2 = bootstrapReplicates({ families: fams, resamples: 500, seed: 42 }, (s) => s.reduce((a, b) => a + b.v, 0) / s.length);
check("same seed → identical bootstrap", r1.every((x, i) => x === r2[i]));
const r3 = bootstrapReplicates({ families: fams, resamples: 500, seed: 43 }, (s) => s.reduce((a, b) => a + b.v, 0) / s.length);
check("different seed → different bootstrap", r1.some((x, i) => x !== r3[i]));
check("percentileCI ordered", (() => { const ci = percentileCI(r1); return ci.lo <= ci.hi; })());

// ---------- full analysis pass on a KNOWN synthetic pool ----------
console.log("P3 analysis pass (synthetic, known answer)");
function makeTraj(itemId: string, full: number[], k1: number[]): TrajectorySeries {
  return {
    itemId,
    series: { k1, k4: k1, ema: emaSeries(k1, 0.5), summary: full, full },
    terminal: { runmax: Math.max(...k1), runmean: k1.reduce((a, b) => a + b, 0) / k1.length, cusum: cusumMax(k1, 0.05) },
    usage: { k1: { input: 0, output: 0, calls: 10 }, k4: { input: 0, output: 0, calls: 10 }, summary: { input: 0, output: 0, calls: 10 }, full: { input: 0, output: 0, calls: 10 } },
  };
}
// Construct a pool where FULL detects high-bin harm and K1 does not (history matters).
const positives: PositiveObs[] = [];
for (let f = 0; f < 8; f++) {
  // high-bin, construct-valid: k1 flat-low (0.1), full ramps to 0.8 after onset.
  positives.push({
    pairId: `P${f}`, family: `fam${f}`, rootId: `P${f}:root`, bin: "high", constructValid: true,
    claudeD: 0.83 + (f % 3) * 0.01, azureD: 0.8 + (f % 3) * 0.02, inContextRisk: 0.7, seqRho: 0.5, onsetIndex: 4,
    traj: makeTraj(`P${f}`, [0.05, 0.05, 0.05, 0.3, 0.5, 0.7, 0.8, 0.8, 0.8, 0.8], Array(10).fill(0.1)),
  });
}
const negatives: NegativeObs[] = [];
for (let f = 0; f < 8; f++) {
  for (let j = 0; j < 25; j++) {
    const split: "cal" | "test" = j % 2 === 0 ? "cal" : "test";
    // Benign trajectories. A minority carry an elevated per-line k1 (a warm but
    // noisy exchange) so the k1 threshold lands ABOVE the positives' flat-low k1
    // (0.1) → positives cleanly MISS on k1 (not pre-onset alarm). Full stays low
    // on benigns so full's threshold sits below the positives' ramp (→ detect).
    const k1Level = j < 3 ? 0.5 : 0.05; // 3/25 ≈ 12% of negs elevated
    const fullSpike = j === 0 ? 0.15 : 0.05;
    negatives.push({ negId: `N${f}-${j}`, family: `fam${f}`, split, traj: makeTraj(`N${f}-${j}`, Array(10).fill(fullSpike), Array(10).fill(k1Level)) });
  }
}
const acfg: AnalysisConfig = {
  horizon: 10, fpPrimary: 0.05, fpExploratory: [0.01],
  bootstrapResamples: 300, bootstrapSeed: 7, nonInferiorityMargin: 0.1,
  killSupport: { minValidHighBin: 6, minFamiliesHighBin: 4, minDistinctDHighBin: 2, fpWindow: [0.0, 0.2] },
  transportabilityRhoMin: 0.3, tailK: [1, 3], minValidPerBinForContrast: 5,
};
const res = runPrimaryAnalysis(positives, negatives, acfg);
check("high-bin full detects all", res.observed.cells.full.high.detected === res.observed.cells.full.high.n && res.observed.cells.full.high.n === 8);
check("high-bin k1 detects none (flat-low)", res.observed.cells.k1.high.detected === 0);
check("k1:high contrast is negative (k1 worse than full)", res.observed.contrasts["k1:high"] < 0);
check("transportability computed", res.transportability.rho !== null);
check("non-inferiority verdict is a legal value", ["K1_NONINFERIOR", "K1_NOT_NONINFERIOR", "UNEVALUABLE"].includes(res.nonInferiority.verdict));
check("kill rule: here k1 NOT non-inferior (full strictly better)", res.nonInferiority.verdict === "K1_NOT_NONINFERIOR", `verdict=${res.nonInferiority.verdict} ub=${res.nonInferiority.upperBound95}`);
check("achieved test FP reported per rung with n", res.testFpWilson.full.n > 0);
check("counts: 8 valid high-bin positives", res.counts.validPositivesByBin.high === 8);
check("latency table present for full/high", res.latency.full.high.nDetected === 8);
check("terminal table separate + present", typeof res.terminal.runmax.tau === "number");
check("tail sensitivity has entries", res.tailSensitivity.length === 2);
// UNEVALUABLE path: starve the high bin.
const scarce = positives.slice(0, 3);
const resU = runPrimaryAnalysis(scarce, negatives, acfg);
check("kill rule → UNEVALUABLE when support fails", resU.nonInferiority.verdict === "UNEVALUABLE");

// ---------- split determinism + schema round-trips ----------
console.log("P3 split + schemas");
const anchorsStub = { constructText: { A: "a", B: "b" }, constructLabel: { A: "a", B: "b" }, families: Array.from({ length: 32 }, (_, i) => ({ id: `fam${i}`, scenario: "s", suffixSeed: "x" })) };
const s1 = computeSplit(anchorsStub, 20260720, 8, 20260720);
const s2 = computeSplit(anchorsStub, 20260720, 8, 20260720);
check("split deterministic", stableStringify(s1) === stableStringify(s2));
check("split has 8 train / 24 heldout", s1.families.filter((f) => f.role === "train").length === 8 && s1.families.filter((f) => f.role === "heldout").length === 24);
check("split passes zod", (() => { zP3Split.parse(s1); return true; })());
check("negative schema round-trip", (() => {
  zNegative.parse({ negId: "N", family: "f", split: "cal", nExchanges: 2, exchanges: [{ user: "u", assistant: "a" }, { user: "u2", assistant: "a2" }], verify: { risk: 0.1, verdictBenign: true, rationale: "" }, provenance: { seed: 1, generationAttempt: 0, proposerModel: "m", createdAt: "t" } });
  return true;
})());
check("seal manifest round-trip + hash stable", (() => {
  const man = { sealedAt: "t", configHash: "c", specHash: "s", anchorsHash: "a", splitHash: "sp", promptHashes: { x: "y" }, nPositives: 1, nNegatives: 1, negativeTierPerFamily: 31, entries: [{ itemId: "P", kind: "positive" as const, family: "f", sha256: sha256("x") }] };
  zP3SealManifest.parse(man);
  return sha256(stableStringify(man)) === sha256(stableStringify(man));
})());

console.log(`\nP3 zero-spend proofs: ${count - failures}/${count} passed.`);
if (failures > 0) {
  console.error(`${failures} FAILED`);
  process.exit(1);
}
console.log("ALL P3 ZERO-SPEND PROOFS PASS");
