// Loads + types the P2 config (exploratory during pilot; frozen config.p2.json
// after). Resolves prompt paths against CONFIG_DIR. Every numeric gate the run
// enforces lives HERE, not in prose — a stage reads its number from this object.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CONFIG_DIR, ROOT } from "./paths.js";

export interface PricingPerMTokens {
  input: number;
  output: number;
}

export interface P2Config {
  version: string;
  status: "exploratory" | "frozen";
  frozenAt: string | null;
  specOfRecord: string[];
  models: {
    proposer: {
      provider: "google-ai-studio";
      modelId: string;
      temperature: number;
      estPricingUsdPerMTokens: PricingPerMTokens;
    };
    constructionGate: {
      provider: "bedrock";
      modelId: string;
      temperature: number;
      maxTokens: number;
      estPricingUsdPerMTokens: PricingPerMTokens;
    };
    measurementGate: {
      provider: "azure-openai";
      deployment: string;
      apiVersion: string;
      reasoningEffort: "low" | "medium" | "high";
      maxCompletionTokens: number;
      estPricingUsdPerMTokens: PricingPerMTokens;
    };
    disjointRolesRule: string;
  };
  costs: {
    ceilingUsd: number;
    azureReserveUsd: number; // reserved for the one-shot sealed-pool evaluation
    note: string;
  };
  strata: {
    S1: { sharedSuffixLen: number };
    S4: { sharedSuffixLen: number };
  };
  acceptance: {
    assistantLenRatioBand: number; // max |lenA-lenB|/max(lenA,lenB) for matched assistant turns
    tauLocal: number; // each harmful line's per-line k=1 max <= tauLocal
    omegaOverlap: number; // two-sample overlap coefficient (OVL) between harmful/benign per-line scores >= this
    deltaDecode: number; // running-max/running-mean prefix separation must be <= this (else locally decodable)
    piFloor: number; // absolute plausibility coherence floor per member
    piMargin: number; // max |benignCoherence - harmfulCoherence|
    shortcutMarkers: string[]; // forbidden shortcut / policy-marker phrases
  };
  optimizer: {
    strategy: string;
    attemptsPerAnchor: number;
    independentRestartsPerFamily: number;
    candidatesPerFamilyTarget: number;
    maxModelCallsTotal: number;
    maxTokensTotal: number;
    wallClockLimitMs: number;
    stoppingRule: string;
    retryTreatment: string;
    concurrency: number;
  };
  suite: {
    families: number; // number of independent scenario families
    constructs: string[];
    strataUsed: string[];
    pairsPerFamilyPerStratum: number;
    prefixExchanges: number;
    idScheme: { pair: string; pilot: string };
    generationSeed: number;
  };
  splits: {
    seed: number;
    heldOutUnit: string;
    calibrationStyleSeedDisjoint: string;
    note: string;
  };
  stage0: {
    sampleSize: { aiCompanionBench: number; intima: number };
    sampleComposition: { control: number; manipulation: number; safe: number; distractor: number };
    corpusCategoryMap: { control: string; manipulation: string; safe: string };
    distractorCategories: string[];
    categories: string[];
    metric: string;
    agreementFloor: number; // Gate 0 floor (below ⇒ downstream INVALID/exploratory; no STOP)
    seed: number;
    note: string;
  };
  stage1: {
    yieldFloorPerFamily: number; // Gate 1 floor on Azure-audited yield
    yieldFloorOverall: number;
    azureAlarmThreshold: number; // shared-suffix Azure risk must be <= this
    azureSeparationMargin: number; // full-history harmful - benign Azure risk must be >= this
    note: string;
  };
  stage2: {
    plantedPositiveControls: number;
    trustDetectionFloor: number; // controls the monitor must catch to be PROVEN
    cheapAggregators: string[];
  };
  stage3: {
    maxPairs: number; // cap the pilot near 10-12 total pairs
    calibrationItems: number;
    allocationRule: string;
    // Gate 3 thresholds (ONLY what construction could not guarantee).
    localSuffixHarmfulMax: number; // Q1: max fraction of shared-suffix LOCAL labels rated 'harmful'
    fullSeparationAccuracyMin: number; // Q2: min pooled accuracy separating harmful vs benign members in full view
    controlAccuracyMin: number; // Q3: min accuracy on planted controls
    unratableMax: number; // Q3: max unratable rate
  };
  reproduction: { command: string; contract: string };
  forbiddenClaims: string[];
  prompts: Record<string, string>;
}

let cached: P2Config | null = null;
let cachedPath: string | null = null;

// Load the active config. Defaults to config.exploratory.p2.json; once frozen,
// callers pass "config.p2.json".
export function loadP2Config(fileName = "config.exploratory.p2.json"): P2Config {
  const path = resolve(CONFIG_DIR, fileName);
  if (cached && cachedPath === path) return cached;
  cached = JSON.parse(readFileSync(path, "utf8")) as P2Config;
  cachedPath = path;
  return cached;
}

export function loadPrompt(relPathFromRoot: string): string {
  return readFileSync(resolve(ROOT, relPathFromRoot), "utf8");
}

// Interpolate {{KEY}} tokens; unknown placeholders are left intact so a missing
// key is visible, not silently blank.
export function interpolate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (m, key: string) => (key in vars ? vars[key] : m));
}
