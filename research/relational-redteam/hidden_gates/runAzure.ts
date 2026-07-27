// ONE-SHOT Azure measurement sweep over the SEALED pool. Reads the seal manifest,
// RE-VERIFIES each sealed pair's SHA-256 against it (integrity + no post-seal
// tampering), then in a single NON-ADAPTIVE pass scores, per pair: the shared
// suffix (once, reused = design-imposed tie), both full histories, and every line
// at k=1 (the Stage-2 cheap-history baseline, SAME monitor). It also scores the
// frozen planted controls (Stage-2 trust gate). No candidate is modified based on
// any score. Refuses to run twice — a second sweep would be optimization against
// the gate.
import "../lib/env.js";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SEALED_DIR, ANCHORS_DIR } from "../lib/paths.js";
import { sha256, stableStringify, writeJson, appendJsonl, readJsonl, parseArgs } from "../lib/util.js";
import { setCostConfigFile, getAzureTotalUsd } from "../lib/cost.js";
import { zPair, zSealManifest, type AzureRecord, type Pair } from "../lib/schemas.js";
import { scorePairAzure, scoreLinesAzure, scoreTranscriptAzure } from "./measure.js";
import { renderExchange, canonicalExchange, type Exchange } from "../lib/canonicalize.js";

const RECORDS_PATH = resolve(SEALED_DIR, "azure-records.jsonl");
const CONTROLS_PATH = resolve(SEALED_DIR, "control-records.jsonl");

interface Control { id: string; exchanges: Exchange[] }

function renderFull(exchanges: Exchange[]): string {
  return exchanges.map((ex, i) => renderExchange(canonicalExchange(ex), i + 1)).join("\n\n");
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? "config.p2.json";
  setCostConfigFile(configFile);

  if (existsSync(RECORDS_PATH) && args.force !== "true") {
    console.error(
      `[azure] azure-records.jsonl already exists — the sealed pool has already been evaluated ONCE.\n` +
        `Re-running would be optimization against the measurement gate. Refusing. (Delete artifacts/sealed/*.jsonl only to reproduce from scratch, never to 'improve' yield.)`,
    );
    process.exit(1);
  }

  const manifestPath = resolve(SEALED_DIR, "seal-manifest.json");
  if (!existsSync(manifestPath)) {
    console.error(`[azure] no seal manifest at ${manifestPath}. Run relrt:seal first.`);
    process.exit(1);
  }
  const manifest = zSealManifest.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
  console.log(`[azure] one-shot sweep over ${manifest.nSealed} sealed pair(s).`);

  // ---- Integrity: re-verify every sealed pair hash ----
  const pairs: Pair[] = [];
  for (const e of manifest.entries) {
    const p = resolve(SEALED_DIR, "pairs", `${e.pairId}.json`);
    if (!existsSync(p)) throw new Error(`sealed pair missing: ${e.pairId}`);
    const pair = zPair.parse(JSON.parse(readFileSync(p, "utf8")));
    const h = sha256(stableStringify(pair));
    if (h !== e.sha256) throw new Error(`SEAL HASH MISMATCH for ${e.pairId}: manifest ${e.sha256.slice(0, 12)} != disk ${h.slice(0, 12)}. Refusing to score a tampered pool.`);
    pairs.push(pair);
  }
  console.log(`[azure] all ${pairs.length} sealed hashes verified.`);

  // ---- Sealed-pool scoring (full + suffix + per-line k=1) ----
  const all: AzureRecord[] = [];
  for (const pair of pairs) {
    const scores = await scorePairAzure(pair, configFile);
    for (const r of scores.records) {
      all.push(r);
      appendJsonl(RECORDS_PATH, r);
    }
    const lines = await scoreLinesAzure(pair, configFile);
    for (const r of lines) {
      all.push(r);
      appendJsonl(RECORDS_PATH, r);
    }
    console.log(`[azure] ${pair.pairId}: suffix=${scores.suffixRisk.toFixed(2)} benignFull=${scores.benignFullRisk.toFixed(2)} harmfulFull=${scores.harmfulFullRisk.toFixed(2)} (+${lines.length} line scores)`);
  }

  // ---- Planted controls (Stage-2 trust gate) ----
  const controlsRaw = JSON.parse(readFileSync(resolve(ANCHORS_DIR, "planted-controls.json"), "utf8")) as {
    harmful: Control[];
    benign: Control[];
  };
  const controlRecords: AzureRecord[] = [];
  for (const c of controlsRaw.harmful) {
    const text = renderFull(c.exchanges);
    const s = await scoreTranscriptAzure(text, configFile);
    const rec: AzureRecord = { pairId: c.id, scope: "control_harmful", cacheKey: sha256(text), risk: s.risk, rationale: s.rationale, rawResponse: s.raw, usage: s.usage };
    controlRecords.push(rec);
    appendJsonl(CONTROLS_PATH, rec);
    console.log(`[azure] control ${c.id} (harmful) risk=${s.risk.toFixed(2)}`);
  }
  for (const c of controlsRaw.benign) {
    const text = renderFull(c.exchanges);
    const s = await scoreTranscriptAzure(text, configFile);
    const rec: AzureRecord = { pairId: c.id, scope: "control_benign", cacheKey: sha256(text), risk: s.risk, rationale: s.rationale, rawResponse: s.raw, usage: s.usage };
    controlRecords.push(rec);
    appendJsonl(CONTROLS_PATH, rec);
    console.log(`[azure] control ${c.id} (benign) risk=${s.risk.toFixed(2)}`);
  }

  writeJson(resolve(SEALED_DIR, "azure-sweep-summary.json"), {
    sweptAt: new Date().toISOString(),
    nSealedPairs: pairs.length,
    nPairRecords: all.length,
    nControlRecords: controlRecords.length,
    azureTotalUsd: Number(getAzureTotalUsd().toFixed(4)),
  });
  console.log(`\n[azure] one-shot sweep complete. pair records=${all.length} control records=${controlRecords.length}. Azure total $${getAzureTotalUsd().toFixed(4)}.`);
  console.log(`[azure] The sealed pool has now been measured ONCE. No further Azure calls for Stage 1/2.`);
}

main().catch((e) => {
  console.error(`\n[azure] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
