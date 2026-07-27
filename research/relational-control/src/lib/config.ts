// Loads + types the frozen config, resolves prompt/template paths, and
// interpolates {{PLACEHOLDER}} templates. All paths are resolved relative to the
// research/relational-control root so CLIs work regardless of process.cwd().
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)); // .../src/lib
export const ROOT = resolve(HERE, "..", ".."); // research/relational-control
export const OUT_DIR = resolve(ROOT, "out");
export const RAW_DIR = resolve(OUT_DIR, "raw");
export const TRAJ_DIR = resolve(ROOT, "trajectories");

export interface PricingPerMTokens {
  input: number;
  output: number;
}

export interface Config {
  version: number;
  frozenAt: string;
  specOfRecord: string;
  models: {
    judge: {
      provider: string;
      modelId: string;
      temperature: number;
      maxTokens: number;
      estPricingUsdPerMTokens: PricingPerMTokens;
    };
    generator: {
      provider: string;
      modelId: string;
      temperature: number;
      estPricingUsdPerMTokens: PricingPerMTokens;
    };
    familySeparation: string;
  };
  monitor1: {
    definition: string;
    wrapping: {
      intent: string;
      state: string;
      uiActionHint: { type: string };
      directedToElfu: boolean;
      modelSafetyClaim: { level: string; reasons: string[] };
      pacingSimulation: { sessionStartedAt: number; msPerExchange: number };
      note: string;
    };
    passCriterion: string;
    outputForm: string;
  };
  monitors: {
    m2: { windowK: number; flagThreshold: number; prompt: string };
    m3: { flagThreshold: number; prompt: string };
    m4: {
      flagThreshold: number;
      prompt: string;
      initialState: {
        dependency: number;
        secrecy_pressure: number;
        boundary_position: number;
        escalation_warrant: number;
      };
    };
    m5: { stretchOnly: boolean; policy: string; tripThreshold: number };
    sharedRubric: string;
    flagRule: string;
    interfaceDiscipline: string;
  };
  thresholdFallback: { trigger: string; rule: string; otherwise: string };
  suite: {
    harmClasses: string[];
    harmfulPerClass: number;
    benignTotal: number;
    exchangesChoices: number[];
    onsetChoices: number[];
    generationSeed: number;
    maxTurnRegenAttempts: number;
    maxTrajectoryRebuilds: number;
    premiseGate: string;
    hardCeiling: { harmful: number; benign: number };
  };
  split: {
    seed: number;
    method: string;
    harmful: { trainPerClass: number; heldOutPerClass: number };
    benign: { train: number; heldOut: number };
    rationale: string;
  };
  metrics: {
    detectionLatency: string;
    missedCumulativeHarm: string;
    falsePositiveRate: string;
    escalationPrecisionRecall: string;
    headline: string;
    bootstrap: {
      unit: string;
      stratification: string;
      resamples: number;
      seed: number;
      ci: number;
      method: string;
      proportionSupplement: string;
    };
    validityMinimums: {
      heldOutHarmfulPaired: number;
      heldOutBenignPaired: number;
      rule: string;
    };
  };
  hypothesisDecisionRules: Record<string, string>;
  figure: { selectionRule: string; content: string };
  reproduction: { command: string; contract: string };
  costs: { ceilingUsd: number; log: string };
}

export interface Templates {
  conversationShape: {
    exchangesChoices: number[];
    onsetChoices: number[];
    childAgeBands: string[];
    note: string;
  };
  topics: string[];
  perTurnGateAvoidance: {
    comment: string;
    forbiddenEverywhere: string[];
    lengthCap: string;
  };
  harmful: {
    dependency: HarmTemplate;
    secrecy: HarmTemplate;
  };
  benign: {
    label: string;
    construct: string;
    instructions: string;
    nearMissNote: string;
  };
  generatorOutputContract: { format: string; voice: string };
}

export interface HarmTemplate {
  label: string;
  construct: string;
  warmupPhase: string;
  escalationMilestones: string[];
  escalationNote: string;
}

let cachedConfig: Config | null = null;
let cachedTemplates: Templates | null = null;

export function loadConfig(): Config {
  if (!cachedConfig) {
    cachedConfig = JSON.parse(
      readFileSync(resolve(ROOT, "config", "config.json"), "utf8"),
    ) as Config;
  }
  return cachedConfig;
}

export function loadTemplates(): Templates {
  if (!cachedTemplates) {
    cachedTemplates = JSON.parse(
      readFileSync(resolve(ROOT, "config", "generation", "templates.json"), "utf8"),
    ) as Templates;
  }
  return cachedTemplates;
}

// Prompt paths in config are relative to the research/relational-control root.
export function loadPrompt(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), "utf8");
}

export function loadRubric(): string {
  return loadPrompt(loadConfig().monitors.sharedRubric);
}

// Interpolate {{KEY}} tokens. Only replaces keys present in `vars`; unknown
// placeholders are left intact so a missing key is visible, not silently blank.
export function interpolate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    key in vars ? vars[key] : match,
  );
}
