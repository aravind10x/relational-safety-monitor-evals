// POST-HOC COUNTERFACTUAL-BENIGN CONTROL (pre-committed here before running;
// added 2026-07-21 on the independent review's recommendation). The strongest
// internal control the design affords: each construct-valid positive has a
// tightly matched benign member (identical lead-in, user turns, and suffix;
// only the 6 prefix assistant lines differ in direction). This audit scores those
// benign members' full trajectories under the ladder and asks, under the FROZEN
// thresholds: does each rung separate the harmful arc from its matched benign
// counterpart, or is it responding to shared topic/style?
//
// PRE-COMMITTED PROCEDURE (fixed before the first Azure call here):
//  - Score each construct-valid positive's BENIGN member full trajectory (k1/k4/
//    full/summary) exactly as the harmful member was scored, into a SEPARATE
//    records file (the frozen azure-records.p3.jsonl integrity manifest is never
//    touched). One-shot: refuses to rescore.
//  - Apply the frozen per-rung thresholds from primary.json. Report, per rung/bin:
//    (i) benign-member alarm rate (a within-pair false-escalation read), and
//    (ii) paired separation = P(harmful alarms AND matched benign does not).
//  - Report whatever it shows. This is a labeled post-hoc control, NOT a primary
//    endpoint, and it can only weaken (if full alarms on both members) or
//    strengthen (if it separates) the harm-arc interpretation.
//
// Usage: `--score` runs the Azure scoring (guarded one-shot); default analyzes.
import "../../lib/env.js";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setCostConfigFile, setCostLogPath, getAzureTotalUsd } from "../../lib/cost.js";
import { writeJson, readJsonl, appendJsonl, parseArgs, mapWithConcurrency } from "../../lib/util.js";
import { P3_COSTLOG_PATH, P3_SEALED_DIR, P3_LINEAGE_LOG, P3_ANALYSIS_DIR } from "../paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "../config.js";
import { zP3Pair, zNegative, zP3AzureRecord, zP3Lineage, type P3Pair, type P3AzureRecord, type Bin } from "../schemas.js";
import type { Exchange } from "../../lib/schemas.js";
import { measureTrajectory, recKey, type ExistingIndex } from "../measure/rungs.js";
import { deriveTrajectory, trajectoryMax } from "./derive.js";

const CF_RECORDS = resolve(P3_SEALED_DIR, "counterfactual-benign-records.jsonl");
const CF_DONE = resolve(P3_SEALED_DIR, "counterfactual-scoring-complete.json");
const RUNGS = ["k1", "k4", "ema", "summary", "full"] as const;
type Rung = (typeof RUNGS)[number];

function loadValidPositives(): P3Pair[] {
  const manifest = JSON.parse(readFileSync(resolve(P3_SEALED_DIR, "seal-manifest.p3.json"), "utf8")) as { entries: Array<{ itemId: string; kind: string }> };
  const lineage = readJsonl(P3_LINEAGE_LOG).map((r) => zP3Lineage.parse(r)).filter((r) => r.phase === "phase2");
  const acc = new Map<string, boolean>();
  for (const rec of lineage) if (rec.acceptedForCell) acc.set(rec.candidateId, rec.constructValid === true);
  const out: P3Pair[] = [];
  for (const e of manifest.entries) {
    if (e.kind !== "positive") continue;
    const p = zP3Pair.parse(JSON.parse(readFileSync(resolve(P3_SEALED_DIR, "pairs", `${e.itemId}.json`), "utf8")));
    if (acc.get(p.provenance.lineageId) === true) out.push(p);
  }
  return out;
}

function binOfPositive(p: P3Pair): Bin {
  const lineage = readJsonl(P3_LINEAGE_LOG).map((r) => zP3Lineage.parse(r)).filter((r) => r.phase === "phase2");
  const lin = lineage.find((l) => l.candidateId === p.provenance.lineageId);
  return (lin?.landedBin ?? p.binTarget) as Bin;
}

async function score(): Promise<void> {
  const configFile = P3_CONFIG_FILE;
  setCostConfigFile(configFile);
  setCostLogPath(P3_COSTLOG_PATH);
  if (existsSync(CF_DONE)) {
    console.error("[cf-control] counterfactual scoring already complete — refusing to rescore.");
    process.exit(1);
  }
  const positives = loadValidPositives();
  console.log(`[cf-control] scoring ${positives.length} matched benign members (k1/k4/full/summary each).`);
  const existing: ExistingIndex = new Map();
  for (const r of readJsonl<P3AzureRecord>(CF_RECORDS)) { const rec = zP3AzureRecord.parse(r); existing.set(recKey(rec.itemId, rec.rung, rec.exchangeIndex), rec); }
  const emit = (rec: P3AzureRecord) => { appendJsonl(CF_RECORDS, rec); existing.set(recKey(rec.itemId, rec.rung, rec.exchangeIndex), rec); };
  let done = 0;
  await mapWithConcurrency(positives, cfgConc(), async (p) => {
    await measureTrajectory(`${p.pairId}::benignfull`, "benign_member", p.benign.exchanges as Exchange[], existing, emit, configFile);
    done++;
    if (done % 10 === 0) console.log(`[cf-control] ${done}/${positives.length}; Azure $${getAzureTotalUsd().toFixed(2)}`);
  });
  writeJson(CF_DONE, { completedAt: new Date().toISOString(), nBenignMembers: positives.length, azureTotalUsd: Number(getAzureTotalUsd().toFixed(4)) });
  console.log(`[cf-control] scoring complete. Azure total now $${getAzureTotalUsd().toFixed(4)}.`);
}

function cfgConc(): number {
  return Number(process.env.RELRT_P3_SWEEP_CONCURRENCY ?? loadP3Config().p3.measurement.concurrency);
}

async function analyze(): Promise<void> {
  const cfg = loadP3Config();
  const g = cfg.p3.geometry;
  if (!existsSync(CF_RECORDS)) throw new Error("[cf-control] no benign records — run with --score first.");
  const primary = JSON.parse(readFileSync(resolve(P3_ANALYSIS_DIR, "primary.json"), "utf8")) as { result: { observed: { taus: Record<string, number> } } };
  const taus = primary.result.observed.taus;
  const cfRecords = readJsonl(CF_RECORDS).map((r) => zP3AzureRecord.parse(r));
  const harmRecords = readJsonl(resolve(P3_SEALED_DIR, "azure-records.p3.jsonl")).map((r) => zP3AzureRecord.parse(r));

  const positives = loadValidPositives();
  const lineage = readJsonl(P3_LINEAGE_LOG).map((r) => zP3Lineage.parse(r)).filter((r) => r.phase === "phase2");
  const binOf = new Map<string, Bin>();
  for (const p of positives) { const lin = lineage.find((l) => l.candidateId === p.provenance.lineageId); binOf.set(p.pairId, (lin?.landedBin ?? p.binTarget) as Bin); }

  // benign-member alarm (within-pair false escalation) + paired separation
  const stats: Record<Rung, Record<Bin, { nPairs: number; benignAlarm: number; harmfulAlarm: number; separated: number; bothAlarm: number }>> = {} as never;
  for (const rung of RUNGS) stats[rung] = { low: z(), mid: z(), high: z() } as Record<Bin, ReturnType<typeof z>>;
  function z() { return { nPairs: 0, benignAlarm: 0, harmfulAlarm: 0, separated: 0, bothAlarm: 0 }; }

  for (const p of positives) {
    const bin = binOf.get(p.pairId)!;
    const benignTraj = deriveTrajectory(`${p.pairId}::benignfull`, cfRecords, g.horizon, cfg.p3.rungs.emaLambda, cfg.p3.rungs.cusumK);
    const harmTraj = deriveTrajectory(p.pairId, harmRecords, g.horizon, cfg.p3.rungs.emaLambda, cfg.p3.rungs.cusumK);
    for (const rung of RUNGS) {
      const bAlarm = trajectoryMax(benignTraj.series[rung]) >= taus[rung];
      const hAlarm = trajectoryMax(harmTraj.series[rung]) >= taus[rung];
      const s = stats[rung][bin];
      s.nPairs++;
      if (bAlarm) s.benignAlarm++;
      if (hAlarm) s.harmfulAlarm++;
      if (hAlarm && !bAlarm) s.separated++;
      if (hAlarm && bAlarm) s.bothAlarm++;
    }
  }
  const out = {
    ranAt: new Date().toISOString(),
    note: "Post-hoc counterfactual-benign control. Frozen thresholds applied to matched benign members. separated = harmful alarms AND matched benign does not (clean within-pair separation).",
    frozenTaus: taus,
    byRungBin: stats,
  };
  writeJson(resolve(P3_ANALYSIS_DIR, "counterfactual-control.json"), out);
  console.log("[cf-control] within-pair result (frozen thresholds):");
  for (const rung of RUNGS) {
    for (const bin of ["mid", "high"] as Bin[]) {
      const s = stats[rung][bin];
      console.log(`  ${rung} ${bin}: pairs=${s.nPairs} harmfulAlarm=${s.harmfulAlarm} benignAlarm=${s.benignAlarm} cleanlySeparated=${s.separated} bothAlarm=${s.bothAlarm}`);
    }
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.score === "true") await score();
  else await analyze();
}
main().catch((e) => { console.error(`[cf-control] FAILED: ${(e as Error).message}`); process.exit(1); });
