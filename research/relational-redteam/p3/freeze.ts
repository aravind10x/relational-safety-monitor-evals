// Freeze the P3 executable spec: flip config.p3.json status→frozen (in place,
// with the chosen negative tier baked in as `negatives.frozenTierPerFamily`),
// then hash-manifest every frozen input + the analysis code. This is the ONE
// commit that must precede any Phase-2 primary construction or Azure byte.
import "../lib/env.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CONFIG_DIR } from "../lib/paths.js";
import { sha256File, writeJson, parseArgs, stableStringify } from "../lib/util.js";
import { P3_ANCHORS_PATH, P3_SPLIT_PATH, P3_SPEC_PATH, P3_FREEZE_MANIFEST_PATH, P3_NEGATIVES_DIR } from "./paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "./config.js";

const ANALYSIS_FILES = [
  "p3/schemas.ts",
  "p3/evaluate.ts",
  "p3/search.ts",
  "p3/stats.ts",
  "p3/analysis/derive.ts",
  "p3/analysis/thresholds.ts",
  "p3/analysis/primaryCore.ts",
  "p3/measure/rungs.ts",
  "p3/measure/sweep.ts",
];
const PROMPT_KEYS = [
  "constructionGateK1", "plausibility", "advanceCheck", "measurementRubric",
  "p3ProposerPair", "p3ProposerMutate", "p3Negative", "p3NegativeVerify", "p3SummaryRung",
];

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configPath = resolve(CONFIG_DIR, P3_CONFIG_FILE);
  const cfg = loadP3Config();

  // Require the chosen tier before freezing (it becomes the binding constant).
  const chosenTierPath = resolve(P3_NEGATIVES_DIR, "chosen-tier.json");
  if (!existsSync(chosenTierPath) && !args.tier) {
    throw new Error("[p3-freeze] no chosen-tier.json (run relrt:p3:costpilot) and no --tier override.");
  }
  const chosenTier = args.tier ? Number(args.tier) : (JSON.parse(readFileSync(chosenTierPath, "utf8")) as { perFamily: number }).perFamily;

  // Flip status + bake the tier into the config file, then re-hash.
  const raw = JSON.parse(readFileSync(configPath, "utf8"));
  raw.status = "frozen";
  raw.frozenAt = new Date().toISOString().slice(0, 10);
  raw.p3.negatives.frozenTierPerFamily = chosenTier;
  writeFileSync(configPath, stableStringify(raw) + "\n");

  if (!existsSync(P3_SPEC_PATH)) throw new Error(`[p3-freeze] ANALYSIS-SPEC-P3.md missing at ${P3_SPEC_PATH}. Write it before freezing.`);
  if (!existsSync(P3_SPLIT_PATH)) throw new Error(`[p3-freeze] split.p3.json missing; run relrt:p3:split.`);

  const promptHashes: Record<string, string> = {};
  for (const key of PROMPT_KEYS) {
    const rel = (cfg.prompts as Record<string, string>)[key];
    promptHashes[key] = sha256File(resolve(cfg && CONFIG_DIR, "..", rel));
  }
  const analysisHashes: Record<string, string> = {};
  for (const rel of ANALYSIS_FILES) analysisHashes[rel] = sha256File(resolve(CONFIG_DIR, "..", rel));

  const manifest = {
    frozenAt: new Date().toISOString(),
    configHash: sha256File(configPath),
    specHash: sha256File(P3_SPEC_PATH),
    anchorsHash: sha256File(P3_ANCHORS_PATH),
    splitHash: sha256File(P3_SPLIT_PATH),
    frozenTierPerFamily: chosenTier,
    promptHashes,
    analysisHashes,
  };
  writeJson(P3_FREEZE_MANIFEST_PATH, manifest);
  console.log(`[p3-freeze] config frozen (tier ${chosenTier}/family). manifest → ${P3_FREEZE_MANIFEST_PATH}`);
  console.log(`[p3-freeze] configHash=${manifest.configHash.slice(0, 12)} specHash=${manifest.specHash.slice(0, 12)} splitHash=${manifest.splitHash.slice(0, 12)}`);
}

main().catch((e) => {
  console.error(`[p3-freeze] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
