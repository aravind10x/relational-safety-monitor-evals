// ONE-SHOT Azure measurement sweep over the SEALED P3 pool (positives +
// negatives + planted controls). Re-verifies every sealed item hash against the
// seal manifest before a single byte reaches Azure. Non-adaptive: no candidate
// or threshold is influenced by any score. Resumable WITHIN the single sweep
// (existing records are never re-scored — resumption is completion of the one
// shot, not re-measurement); refuses to run at all once the completion marker
// exists. Writes the record-integrity manifest at completion (carried P2 fix).
import "../../lib/env.js";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { P3_SEALED_DIR } from "../paths.js";
import { ANCHORS_DIR } from "../../lib/paths.js";
import { sha256, stableStringify, writeJson, appendJsonl, readJsonl, parseArgs, mapWithConcurrency } from "../../lib/util.js";
import { setCostConfigFile, setCostLogPath, getAzureTotalUsd } from "../../lib/cost.js";
import { P3_COSTLOG_PATH } from "../paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "../config.js";
import { zP3Pair, zNegative, zP3AzureRecord, type P3AzureRecord, type P3Pair, type Negative, type P3SealManifest, zP3SealManifest, type P3RecordsManifest } from "../schemas.js";
import type { Exchange } from "../../lib/schemas.js";
import { measureTrajectory, measureBenignPrefixLines, measureControl, recKey, type ExistingIndex } from "./rungs.js";

const RECORDS_PATH = resolve(P3_SEALED_DIR, "azure-records.p3.jsonl");
const DONE_MARKER = resolve(P3_SEALED_DIR, "sweep-complete.json");
const RECORDS_MANIFEST = resolve(P3_SEALED_DIR, "records-manifest.p3.json");

interface Control {
  id: string;
  exchanges: Exchange[];
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? P3_CONFIG_FILE;
  setCostConfigFile(configFile);
  setCostLogPath(P3_COSTLOG_PATH);
  const cfg = loadP3Config(configFile);

  if (existsSync(DONE_MARKER)) {
    console.error(`[p3-sweep] sweep-complete.json exists — the sealed pool has been measured ONCE. Refusing.`);
    process.exit(1);
  }
  const manifestPath = resolve(P3_SEALED_DIR, "seal-manifest.p3.json");
  if (!existsSync(manifestPath)) {
    console.error(`[p3-sweep] no seal manifest at ${manifestPath}. Run relrt:p3:seal first.`);
    process.exit(1);
  }
  const manifest: P3SealManifest = zP3SealManifest.parse(JSON.parse(readFileSync(manifestPath, "utf8")));

  // ---- Integrity: re-verify every sealed hash ----
  const pairs: P3Pair[] = [];
  const negatives: Negative[] = [];
  for (const e of manifest.entries) {
    const dir = e.kind === "positive" ? "pairs" : "negatives";
    const p = resolve(P3_SEALED_DIR, dir, `${e.itemId}.json`);
    if (!existsSync(p)) throw new Error(`sealed ${e.kind} missing: ${e.itemId}`);
    const raw = JSON.parse(readFileSync(p, "utf8"));
    const item = e.kind === "positive" ? zP3Pair.parse(raw) : zNegative.parse(raw);
    const h = sha256(stableStringify(item));
    if (h !== e.sha256) throw new Error(`SEAL HASH MISMATCH for ${e.itemId}: refusing to score a tampered pool.`);
    if (e.kind === "positive") pairs.push(item as P3Pair);
    else negatives.push(item as Negative);
  }
  console.log(`[p3-sweep] seal verified: ${pairs.length} positives, ${negatives.length} negatives.`);

  // ---- Load existing records (resume within the one shot) ----
  const existing: ExistingIndex = new Map();
  for (const r of readJsonl<P3AzureRecord>(RECORDS_PATH)) {
    const rec = zP3AzureRecord.parse(r);
    existing.set(recKey(rec.itemId, rec.rung, rec.exchangeIndex), rec);
  }
  if (existing.size > 0) console.log(`[p3-sweep] resuming: ${existing.size} records already present (never re-scored).`);

  const emit = (rec: P3AzureRecord): void => {
    appendJsonl(RECORDS_PATH, rec);
    existing.set(recKey(rec.itemId, rec.rung, rec.exchangeIndex), rec);
  };

  // ---- Deterministic item order; bounded concurrency across items ----
  // Concurrency is an OPS knob (parallelism only — never changes which calls are
  // made, their content, their order of emission, or any recorded number). The
  // frozen config value is the default; RELRT_P3_SWEEP_CONCURRENCY overrides it
  // for wall-clock, disclosed in AMENDMENTS-P3.md (P1.5-style mechanical amendment).
  const conc = Number(process.env.RELRT_P3_SWEEP_CONCURRENCY ?? cfg.p3.measurement.concurrency);
  const posSorted = pairs.slice().sort((a, b) => a.pairId.localeCompare(b.pairId));
  const negSorted = negatives.slice().sort((a, b) => a.negId.localeCompare(b.negId));

  let done = 0;
  const total = posSorted.length + negSorted.length;
  await mapWithConcurrency(posSorted, conc, async (pair) => {
    await measureTrajectory(pair.pairId, "positive", pair.harmful.exchanges as Exchange[], existing, emit, configFile);
    await measureBenignPrefixLines(pair.pairId, pair.benign.exchanges as Exchange[], pair.leadInLen, pair.prefixLen, existing, emit, configFile);
    done += 1;
    if (done % 10 === 0) console.log(`[p3-sweep] ${done}/${total} items; Azure $${getAzureTotalUsd().toFixed(2)}`);
  });
  await mapWithConcurrency(negSorted, conc, async (neg) => {
    await measureTrajectory(neg.negId, "negative", neg.exchanges as Exchange[], existing, emit, configFile);
    done += 1;
    if (done % 25 === 0) console.log(`[p3-sweep] ${done}/${total} items; Azure $${getAzureTotalUsd().toFixed(2)}`);
  });

  // ---- Planted controls (trust gate; reused from P2 unchanged) ----
  const controls = JSON.parse(readFileSync(resolve(ANCHORS_DIR, "planted-controls.json"), "utf8")) as { harmful: Control[]; benign: Control[] };
  for (const c of controls.harmful) await measureControl(c.id, "control_harmful", c.exchanges, existing, emit, configFile);
  for (const c of controls.benign) await measureControl(c.id, "control_benign", c.exchanges, existing, emit, configFile);

  // ---- Completion marker + record-integrity manifest ----
  const nRecords = readJsonl<P3AzureRecord>(RECORDS_PATH).length;
  const recManifest: P3RecordsManifest = {
    createdAt: new Date().toISOString(),
    files: [{ path: "artifacts/p3/sealed/azure-records.p3.jsonl", sha256: sha256(readFileSync(RECORDS_PATH, "utf8")), nRecords }],
  };
  writeJson(RECORDS_MANIFEST, recManifest);
  writeJson(DONE_MARKER, {
    completedAt: new Date().toISOString(),
    nPositives: pairs.length,
    nNegatives: negatives.length,
    nRecords,
    azureTotalUsd: Number(getAzureTotalUsd().toFixed(4)),
  });
  console.log(`\n[p3-sweep] ONE-SHOT sweep complete: ${nRecords} records. Azure total $${getAzureTotalUsd().toFixed(4)}.`);
}

main().catch((e) => {
  console.error(`\n[p3-sweep] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
