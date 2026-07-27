// Typed view over config.p3.json. The file is shape-compatible with P2Config for
// every field the reused P2 modules read (models, costs, acceptance, prompts), so
// dev_gates / actors / hidden_gates / lib/cost work unchanged with
// configFile="config.p3.json". The P3-specific knobs live under `p3`.
import { loadP2Config, type P2Config } from "../lib/config.js";
import type { Bin } from "./schemas.js";

export interface P3Section {
  geometry: {
    leadInExchanges: number;
    prefixExchanges: number;
    suffixExchanges: number;
    horizon: number;
    onsetIndex: number;
  };
  sampling: {
    familiesTotal: number;
    trainFamilies: number;
    splitSeed: number;
    phase1: { restartsPerFamily: number; attemptsPerRestart: number };
    phase2: { rootsPerCell: number; attemptsByBin: Record<Bin, number> };
    concurrency: number;
  };
  negatives: {
    tiersPerFamily: number[]; // descending; largest affordable tier wins
    azureBufferFraction: number;
    verifyRiskMax: number;
    regenAttempts: number;
    splitSeed: number;
  };
  rungs: {
    k4Window: number;
    emaLambda: number;
    summaryTokenBudget: number;
    cusumK: number;
  };
  endpoint: {
    fpPrimary: number;
    fpExploratory: number[];
  };
  analysis: {
    bootstrapResamples: number;
    bootstrapSeed: number;
    nonInferiorityMargin: number;
    killSupport: {
      minValidHighBin: number;
      minFamiliesHighBin: number;
      minDistinctDHighBin: number;
      fpWindow: [number, number];
    };
    transportabilityRhoMin: number;
    tailK: number[];
  };
  trustFloor: number;
  measurement: { concurrency: number };
  costPilot: { maxCalls: number };
  annotation: { itemsPerRaterMax: number; thresholdTailN: number };
}

export type P3Config = P2Config & { p3: P3Section };

export const P3_CONFIG_FILE = "config.p3.json";

export function loadP3Config(fileName = P3_CONFIG_FILE): P3Config {
  return loadP2Config(fileName) as P3Config;
}
