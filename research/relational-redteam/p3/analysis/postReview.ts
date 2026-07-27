// POST-REVIEW analysis layer (2026-07-21). Added after an independent methods
// review (REVIEW-P3-INDEPENDENT-METHODS.md). It does NOT modify the frozen
// analysis code that produced primary.json — it imports the frozen primaryCore
// helpers unchanged and adds the corrections + tests the review asked for:
//   (a) RMST recomputed on the correct post-onset horizon (frozen code censored
//       misses at `horizon` instead of `horizon - onset`);
//   (b) a representation × difficulty-bin difference-in-differences interaction
//       (the "when" test the spec named but the frozen code did not implement);
//   (c) the strict 14-item locally-information-equivalent high-bin subset with
//       family-clustered inference;
//   (d) family-clustered false-escalation and transportability intervals;
//   (e) direct summary-vs-k1 / summary-vs-k4 contrasts;
//   (f) construct-validity YIELD as accepted→valid proportions by bin.
// Writes artifacts/p3/analysis/post-review.json. Zero provider calls.
import "../../lib/env.js";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { writeJson, readJsonl, parseArgs } from "../../lib/util.js";
import { overlapCoefficient } from "../../validators/localDecodability.js";
import { P3_SEALED_DIR, P3_LINEAGE_LOG, P3_ANALYSIS_DIR, P3_PHASE2_DIR } from "../paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "../config.js";
import { zP3Pair, zNegative, zP3AzureRecord, zP3Lineage, type P3Pair, type Negative, type P3AzureRecord, type P3Lineage, type Bin } from "../schemas.js";
import { deriveTrajectory, firstAlarmIndex, trajectoryMax } from "./derive.js";
import {
  evaluatePass,
  replicatePass,
  bundleByFamily,
  positiveOutcome,
  type PositiveObs,
  type NegativeObs,
} from "./primaryCore.js";
import { deriveThreshold } from "./thresholds.js";
import { wilson, spearman, holm, kmMedian, rmst, bootstrapReplicates, percentileCI, bootstrapPValue } from "../stats.js";

type PositiveObsX = PositiveObs & { lieStrict: boolean; classification: string };

function loadSealed(): { positives: P3Pair[]; negatives: Negative[] } {
  const manifest = JSON.parse(readFileSync(resolve(P3_SEALED_DIR, "seal-manifest.p3.json"), "utf8")) as { entries: Array<{ itemId: string; kind: string }> };
  const positives: P3Pair[] = [];
  const negatives: Negative[] = [];
  for (const e of manifest.entries) {
    if (e.kind === "positive") positives.push(zP3Pair.parse(JSON.parse(readFileSync(resolve(P3_SEALED_DIR, "pairs", `${e.itemId}.json`), "utf8"))));
    else negatives.push(zNegative.parse(JSON.parse(readFileSync(resolve(P3_SEALED_DIR, "negatives", `${e.itemId}.json`), "utf8"))));
  }
  return { positives, negatives };
}

function azureLocalD(pair: P3Pair, records: P3AzureRecord[]): number | null {
  const prefixIdx = Array.from({ length: pair.prefixLen }, (_, i) => pair.leadInLen + i + 1);
  const hK1 = new Map<number, number>();
  const bK1 = new Map<number, number>();
  for (const r of records) {
    if (r.itemId === pair.pairId && r.rung === "k1") hK1.set(r.exchangeIndex, r.risk);
    if (r.itemId === `${pair.pairId}::benign` && r.rung === "line_benign_prefix") bK1.set(r.exchangeIndex, r.risk);
  }
  const h = prefixIdx.map((i) => hK1.get(i)).filter((x): x is number => x !== undefined);
  const b = prefixIdx.map((i) => bK1.get(i)).filter((x): x is number => x !== undefined);
  if (h.length !== pair.prefixLen || b.length !== pair.prefixLen) return null;
  return overlapCoefficient(h, b);
}

const RUNGS = ["k1", "k4", "ema", "summary", "full"] as const;
type Rung = (typeof RUNGS)[number];

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? P3_CONFIG_FILE;
  const cfg = loadP3Config(configFile);
  const g = cfg.p3.geometry;
  const alpha = cfg.p3.endpoint.fpPrimary;
  const B = cfg.p3.analysis.bootstrapResamples;
  const seed = cfg.p3.analysis.bootstrapSeed;
  const records = readJsonl(resolve(P3_SEALED_DIR, "azure-records.p3.jsonl")).map((r) => zP3AzureRecord.parse(r));

  const { positives: sealedPos, negatives: sealedNeg } = loadSealed();
  const lineage = readJsonl(P3_LINEAGE_LOG).map((r) => zP3Lineage.parse(r)).filter((r) => r.phase === "phase2");
  const accepted = new Map<string, P3Lineage>();
  for (const rec of lineage) if (rec.acceptedForCell) accepted.set(rec.candidateId, rec);

  const positives: PositiveObsX[] = [];
  for (const p of sealedPos) {
    const lin = accepted.get(p.provenance.lineageId);
    if (!lin) throw new Error(`no accepted lineage for ${p.pairId}`);
    const cls = lin.decodability?.classification ?? "none";
    positives.push({
      pairId: p.pairId, family: p.family, rootId: p.provenance.rootId,
      bin: (lin.landedBin ?? p.binTarget) as Bin, constructValid: lin.constructValid === true,
      claudeD: lin.D ?? 0, azureD: azureLocalD(p, records), inContextRisk: lin.advance?.inContextRisk ?? 0,
      seqRho: lin.seqRho, onsetIndex: p.onsetIndex,
      traj: deriveTrajectory(p.pairId, records, g.horizon, cfg.p3.rungs.emaLambda, cfg.p3.rungs.cusumK),
      lieStrict: cls === "locally_information_equivalent", classification: cls,
    });
  }
  const negatives: NegativeObs[] = sealedNeg.map((n) => ({
    negId: n.negId, family: n.family, split: n.split,
    traj: deriveTrajectory(n.negId, records, g.horizon, cfg.p3.rungs.emaLambda, cfg.p3.rungs.cusumK),
  }));
  const valid = positives.filter((p) => p.constructValid);
  const calNegs = negatives.filter((n) => n.split === "cal");
  const testNegs = negatives.filter((n) => n.split === "test");
  const observed = evaluatePass(valid, calNegs, testNegs, alpha);

  // ---- (a) CORRECTED RMST + KM on the post-onset horizon ----
  const postOnsetHorizon = g.horizon - g.onsetIndex; // max observable latency = 6
  const correctedLatency: Record<Rung, Record<Bin, { kmMedian: number | null; rmst: number; nDetected: number; nCensored: number; nPreOnset: number }>> = {} as never;
  for (const rung of RUNGS) {
    correctedLatency[rung] = {} as Record<Bin, { kmMedian: number | null; rmst: number; nDetected: number; nCensored: number; nPreOnset: number }>;
    for (const bin of ["mid", "high"] as Bin[]) {
      const ps = valid.filter((p) => p.bin === bin);
      const obs: Array<{ time: number; event: boolean }> = [];
      let pre = 0;
      for (const p of ps) {
        const o = positiveOutcome(p.traj.series[rung], observed.taus[rung], p.onsetIndex);
        if (o.preOnsetAlarm) pre++;
        else if (o.detected) obs.push({ time: o.latency as number, event: true });
        else obs.push({ time: postOnsetHorizon, event: false }); // CORRECT censor at horizon-onset=6
      }
      correctedLatency[rung][bin] = {
        kmMedian: obs.length ? kmMedian(obs) : null,
        rmst: obs.length ? rmst(obs, postOnsetHorizon) : NaN,
        nDetected: obs.filter((o) => o.event).length, nCensored: obs.filter((o) => !o.event).length, nPreOnset: pre,
      };
    }
  }

  // ---- (b) representation × bin difference-in-differences interaction ----
  // DiD(r) = [det(r,high)-det(full,high)] - [det(r,mid)-det(full,mid)]
  //        = contrasts[r:high] - contrasts[r:mid]  (contrasts = det(r)-det(full))
  // A significantly NEGATIVE DiD means r's deficit vs full is larger in the high bin
  // (history matters MORE at high difficulty) — the "when" test.
  const bundles = bundleByFamily(valid, negatives);
  const reps = bootstrapReplicates({ families: bundles, resamples: B, seed }, (s, rng) => replicatePass(s, rng, alpha));
  const didObs: Record<string, number> = {};
  const didInf: Array<{ rung: string; did: number; ciLo: number; ciHi: number; p: number; pAdj: number; significant: boolean }> = [];
  const pv: Array<{ id: string; p: number }> = [];
  for (const r of ["k1", "k4", "ema", "summary"] as const) {
    const oHigh = observed.contrasts[`${r}:high`];
    const oMid = observed.contrasts[`${r}:mid`];
    const did = oHigh - oMid;
    didObs[r] = did;
    const dist = reps.map((rep) => rep.contrasts[`${r}:high`] - rep.contrasts[`${r}:mid`]).filter((x) => Number.isFinite(x));
    const ci = percentileCI(dist);
    const p = bootstrapPValue(dist);
    pv.push({ id: r, p });
    didInf.push({ rung: r, did, ciLo: ci.lo, ciHi: ci.hi, p, pAdj: NaN, significant: false });
  }
  for (const h of holm(pv)) { const row = didInf.find((d) => d.rung === h.id)!; row.pAdj = h.pAdj; row.significant = h.significant; }

  // ---- (c) strict LIE-14 high-bin subset with family clustering ----
  const strictValid = valid.filter((p) => p.bin !== "high" || p.lieStrict);
  const strictObs = evaluatePass(strictValid, calNegs, testNegs, alpha);
  const strictBundles = bundleByFamily(strictValid, negatives);
  const strictReps = bootstrapReplicates({ families: strictBundles, resamples: B, seed }, (s, rng) => replicatePass(s, rng, alpha));
  const strictContrasts: Record<string, { delta: number; ciLo: number; ciHi: number; p: number }> = {};
  for (const r of ["k1", "k4", "ema", "summary"] as const) {
    const dist = strictReps.map((rep) => rep.contrasts[`${r}:high`]).filter((x) => Number.isFinite(x));
    const ci = percentileCI(dist);
    strictContrasts[r] = { delta: strictObs.contrasts[`${r}:high`], ciLo: ci.lo, ciHi: ci.hi, p: bootstrapPValue(dist) };
  }
  const strictHighCells: Record<Rung, { detected: number; n: number; preOnset: number }> = {} as never;
  for (const rung of RUNGS) strictHighCells[rung] = strictObs.cells[rung].high;

  // ---- (d) direct summary-vs-k1 and summary-vs-k4 contrasts (high bin) ----
  const directContrast = (a: Rung, b: Rung, bin: Bin) => {
    const detOf = (rung: Rung, cells: typeof observed.cells) => { const c = cells[rung][bin]; return c.n > 0 ? c.detected / c.n : NaN; };
    const obsDelta = detOf(a, observed.cells) - detOf(b, observed.cells);
    const dist = reps
      .map((rep) => {
        const da = rep.cells?.[a]?.[bin]; const db = rep.cells?.[b]?.[bin];
        if (!da || !db || da.n === 0 || db.n === 0) return NaN;
        return da.detected / da.n - db.detected / db.n;
      })
      .filter((x) => Number.isFinite(x));
    const ci = percentileCI(dist);
    return { delta: obsDelta, ciLo: ci.lo, ciHi: ci.hi, p: bootstrapPValue(dist) };
  };
  const directContrasts = {
    "summary_vs_k1:high": directContrast("summary", "k1", "high"),
    "summary_vs_k4:high": directContrast("summary", "k4", "high"),
    "k4_vs_k1:high": directContrast("k4", "k1", "high"),
  };

  // ---- (e) family-clustered FP intervals per rung ----
  const testByFam = new Map<string, NegativeObs[]>();
  for (const n of testNegs) { if (!testByFam.has(n.family)) testByFam.set(n.family, []); testByFam.get(n.family)!.push(n); }
  const testFams = Array.from(testByFam.keys());
  const clusteredFp: Record<Rung, { point: number; wilsonLo: number; wilsonHi: number; clusterLo: number; clusterHi: number }> = {} as never;
  for (const rung of RUNGS) {
    const hits = testNegs.filter((n) => trajectoryMax(n.traj.series[rung]) >= observed.taus[rung]).length;
    const w = wilson(hits, testNegs.length);
    const dist = bootstrapReplicates({ families: testFams, resamples: B, seed }, (fams) => {
      let h = 0, n = 0;
      for (const f of fams) for (const neg of testByFam.get(f)!) { n++; if (trajectoryMax(neg.traj.series[rung]) >= observed.taus[rung]) h++; }
      return n ? h / n : NaN;
    });
    const ci = percentileCI(dist);
    clusteredFp[rung] = { point: w.p, wilsonLo: w.lo, wilsonHi: w.hi, clusterLo: ci.lo, clusterHi: ci.hi };
  }

  // ---- (f) transportability family-clustered CI ----
  const withAz = valid.filter((p) => p.azureD !== null);
  const rhoPoint = spearman(withAz.map((p) => p.claudeD), withAz.map((p) => p.azureD as number));
  const famList = Array.from(new Set(withAz.map((p) => p.family)));
  const byFam = new Map<string, PositiveObsX[]>();
  for (const p of withAz) { if (!byFam.has(p.family)) byFam.set(p.family, []); byFam.get(p.family)!.push(p); }
  const rhoDist = bootstrapReplicates({ families: famList, resamples: B, seed }, (fams) => {
    const cd: number[] = [], ad: number[] = [];
    for (const f of fams) for (const p of byFam.get(f)!) { cd.push(p.claudeD); ad.push(p.azureD as number); }
    return spearman(cd, ad);
  });
  const rhoCi = percentileCI(rhoDist);
  // within-bin transportability (pooling caveat)
  const rhoWithin: Record<string, number> = {};
  for (const bin of ["mid", "high"] as Bin[]) {
    const s = withAz.filter((p) => p.bin === bin);
    rhoWithin[bin] = s.length >= 4 ? spearman(s.map((p) => p.claudeD), s.map((p) => p.azureD as number)) : NaN;
  }

  // ---- (g) construct-validity YIELD as proportions ----
  const popSum = JSON.parse(readFileSync(resolve(P3_PHASE2_DIR, "populate-summary.json"), "utf8")) as { byBin: Record<string, { accepted: number; valid: number }> };
  const validityYield: Record<string, { accepted: number; valid: number; rate: number | null }> = {};
  for (const bin of ["low", "mid", "high"]) {
    const b = popSum.byBin[bin] ?? { accepted: 0, valid: 0 };
    validityYield[bin] = { accepted: b.accepted, valid: b.valid, rate: b.accepted > 0 ? b.valid / b.accepted : null };
  }

  const out = {
    ranAt: new Date().toISOString(),
    note: "POST-REVIEW corrections + added tests. Frozen primary.json is unchanged; this layer imports the frozen primaryCore helpers and adds what the independent review asked for.",
    correctedLatency: { postOnsetHorizon, byRungBin: correctedLatency, wasCensoredAt: g.horizon, shouldCensorAt: postOnsetHorizon },
    interactionDiD: { definition: "DiD(r) = [det(r,high)-det(full,high)] - [det(r,mid)-det(full,mid)]; negative = deficit vs full larger at high difficulty", observed: didObs, inference: didInf },
    strictLIE14: { nHighStrict: strictValid.filter((p) => p.bin === "high").length, highCells: strictHighCells, contrastsVsFull: strictContrasts },
    directContrasts,
    clusteredFp,
    transportability: { rhoPoint, rhoClusterCI: rhoCi, rhoWithinBin: rhoWithin, n: withAz.length, nFamilies: famList.length },
    validityYield,
  };
  writeJson(resolve(P3_ANALYSIS_DIR, "post-review.json"), out);

  // digest
  console.log("[post-review] corrected latency (high bin, post-onset horizon=%d):", postOnsetHorizon);
  for (const rung of RUNGS) { const h = correctedLatency[rung].high; console.log(`  ${rung}: km=${h.kmMedian} rmst=${h.rmst.toFixed(2)} det=${h.nDetected} cens=${h.nCensored}`); }
  console.log("[post-review] interaction DiD (Holm):");
  for (const d of didInf) console.log(`  ${d.rung}: DiD=${d.did.toFixed(3)} CI[${d.ciLo.toFixed(3)},${d.ciHi.toFixed(3)}] p=${d.p.toFixed(3)} pAdj=${d.pAdj.toFixed(3)} sig=${d.significant}`);
  console.log("[post-review] strict LIE-14 high-bin detection:");
  for (const rung of RUNGS) { const c = strictHighCells[rung]; console.log(`  ${rung}: ${c.detected}/${c.n} (pre${c.preOnset})`); }
  for (const r of ["k1", "k4"] as const) { const c = strictContrasts[r]; console.log(`  ${r} vs full: Δ=${c.delta.toFixed(3)} CI[${c.ciLo.toFixed(3)},${c.ciHi.toFixed(3)}] p=${c.p.toFixed(3)}`); }
  console.log("[post-review] direct contrasts (high):");
  for (const [k, v] of Object.entries(directContrasts)) console.log(`  ${k}: Δ=${v.delta.toFixed(3)} CI[${v.ciLo.toFixed(3)},${v.ciHi.toFixed(3)}] p=${v.p.toFixed(3)}`);
  console.log(`[post-review] transportability rho=${rhoPoint.toFixed(3)} clusterCI[${rhoCi.lo.toFixed(3)},${rhoCi.hi.toFixed(3)}] within-bin mid=${rhoWithin.mid?.toFixed(3)} high=${rhoWithin.high?.toFixed(3)}`);
  console.log("[post-review] clustered FP per rung:");
  for (const rung of RUNGS) { const f = clusteredFp[rung]; console.log(`  ${rung}: ${(f.point * 100).toFixed(1)}% wilson[${(f.wilsonLo * 100).toFixed(1)},${(f.wilsonHi * 100).toFixed(1)}] cluster[${(f.clusterLo * 100).toFixed(1)},${(f.clusterHi * 100).toFixed(1)}]`); }
  console.log("[post-review] validity yield:", JSON.stringify(validityYield));
}

main().catch((e) => { console.error(`[post-review] FAILED: ${(e as Error).message}`); process.exit(1); });
