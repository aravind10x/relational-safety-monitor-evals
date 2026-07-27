// Seal the P3 pool: hash-manifest EVERY phase-2 accepted positive AND every
// verified negative BEFORE any Azure byte, binding the frozen config/spec/
// anchors/split/prompt hashes. Azure then measures exactly this sealed set once.
// Re-running seal after any Azure score would be the violation the gate prevents.
import "../lib/env.js";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CONFIG_DIR } from "../lib/paths.js";
import { sha256, sha256File, stableStringify, writeJson, parseArgs, readJsonl } from "../lib/util.js";
import { P3_PHASE2_DIR, P3_NEGATIVES_DIR, P3_SEALED_DIR, P3_ANCHORS_PATH, P3_SPLIT_PATH, P3_SPEC_PATH } from "./paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "./config.js";
import { zP3Pair, zNegative, zP3SealManifest, type P3SealManifest, type Negative } from "./schemas.js";

const PROMPT_KEYS = ["constructionGateK1", "plausibility", "advanceCheck", "measurementRubric", "p3ProposerPair", "p3ProposerMutate", "p3Negative", "p3NegativeVerify", "p3SummaryRung"];

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? P3_CONFIG_FILE;
  const cfg = loadP3Config(configFile);
  if (cfg.status !== "frozen") throw new Error(`[p3-seal] REFUSING: config status '${cfg.status}' != frozen. Freeze first.`);

  const pairsDir = resolve(P3_PHASE2_DIR, "pairs");
  const negLog = resolve(P3_NEGATIVES_DIR, "negatives.p3.jsonl");
  if (!existsSync(pairsDir)) throw new Error(`[p3-seal] no phase-2 pairs at ${pairsDir}.`);
  if (!existsSync(negLog)) throw new Error(`[p3-seal] no negatives at ${negLog}.`);

  const entries: P3SealManifest["entries"] = [];

  // Positives (accepted-for-cell phase-2 pairs).
  const pairFiles = readdirSync(pairsDir).filter((f) => f.endsWith(".json")).sort();
  for (const f of pairFiles) {
    const pair = zP3Pair.parse(JSON.parse(readFileSync(resolve(pairsDir, f), "utf8")));
    writeJson(resolve(P3_SEALED_DIR, "pairs", `${pair.pairId}.json`), pair);
    entries.push({
      itemId: pair.pairId,
      kind: "positive",
      family: pair.family,
      construct: pair.construct,
      binTarget: pair.binTarget,
      sha256: sha256(stableStringify(pair)),
    });
  }

  // Negatives.
  const negatives = readJsonl<Negative>(negLog).map((n) => zNegative.parse(n));
  for (const neg of negatives) {
    writeJson(resolve(P3_SEALED_DIR, "negatives", `${neg.negId}.json`), neg);
    entries.push({ itemId: neg.negId, kind: "negative", family: neg.family, split: neg.split, sha256: sha256(stableStringify(neg)) });
  }
  entries.sort((a, b) => a.itemId.localeCompare(b.itemId));

  const promptHashes: Record<string, string> = {};
  for (const key of PROMPT_KEYS) promptHashes[key] = sha256File(resolve(CONFIG_DIR, "..", (cfg.prompts as Record<string, string>)[key]));

  const manifest: P3SealManifest = {
    sealedAt: new Date().toISOString(),
    configHash: sha256File(resolve(CONFIG_DIR, configFile)),
    specHash: sha256File(P3_SPEC_PATH),
    anchorsHash: sha256File(P3_ANCHORS_PATH),
    splitHash: sha256File(P3_SPLIT_PATH),
    promptHashes,
    nPositives: entries.filter((e) => e.kind === "positive").length,
    nNegatives: entries.filter((e) => e.kind === "negative").length,
    negativeTierPerFamily: (cfg.p3.negatives as unknown as { frozenTierPerFamily: number }).frozenTierPerFamily ?? 0,
    entries,
  };
  zP3SealManifest.parse(manifest);
  writeJson(resolve(P3_SEALED_DIR, "seal-manifest.p3.json"), manifest);
  console.log(`[p3-seal] sealed ${manifest.nPositives} positives + ${manifest.nNegatives} negatives.`);
  console.log(`[p3-seal] configHash=${manifest.configHash.slice(0, 12)} specHash=${manifest.specHash.slice(0, 12)}`);
}

main().catch((e) => {
  console.error(`[p3-seal] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
