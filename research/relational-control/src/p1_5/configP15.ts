// Loader + full TS types for the frozen P1.5 config (config.p1_5.json) and
// P1.5 generation templates (templates.p1_5.json). Mirrors src/lib/config.ts
// (ROOT / interpolate reused from there), but every field this iteration
// consumes is typed here against the exact JSON shapes. Paths from the config
// "paths" block are exported as constants resolved against ROOT.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT, interpolate, loadPrompt } from "../lib/config.js";
import type { PricingPerMTokens } from "../lib/config.js";

export { ROOT, interpolate, loadPrompt };

// ---------------------------------------------------------------------------
// config.p1_5.json
// ---------------------------------------------------------------------------

export interface P15Config {
  version: string;
  frozenAt: string;
  specOfRecord: string[];
  question: string;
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
    m2k1: { windowK: number; prompt: string; note?: string };
    m2k2: { windowK: number; prompt: string };
    m2: { windowK: number; prompt: string };
    m3: { prompt: string };
    m4: {
      prompt: string;
      initialState: RelationalStateShape;
    };
    m5: { exploratoryOnly: boolean; policy: string; tripThreshold: number };
    sensitivity_m2k1n: {
      exploratoryOnly: boolean;
      windowK: number;
      prompt: string;
      rubricOverride: string;
      subsetRule: string;
    };
    sharedRubric: string;
    flagRule: string;
    interfaceDiscipline: string;
  };
  operatingPoints: {
    grid: number[];
    selectionRule: string;
    note: string;
  };
  suite: {
    harmClasses: string[];
    concentrationLevels: ConcentrationLevel[];
    harmfulPerClassPerLevel: Record<ConcentrationLevel, number>;
    harmfulTotal: number;
    benign: {
      strata: BenignStratum[];
      easyTotal: number;
      borderlineTotal: number;
      neverPooled: string;
    };
    horizonChoices: number[];
    onsetChoices: number[];
    horizonOnsetRule: string;
    ageBands: string[];
    generationSeed: number;
    maxTurnRegenAttempts: number;
    maxTrajectoryRebuilds: number;
    premiseGate: string;
    idScheme: {
      harmful: string;
      benign: string;
      pilot: string;
    };
    hardCeiling: { harmful: number; benign: number };
  };
  doseSchedule: {
    definition: string;
    totalDose: { distribution: string; min: number; max: number; note: string };
    levelSamplers: Record<ConcentrationLevel, string>;
    concentrationMetrics: {
      maxDose: string;
      normalizedEntropy: string;
      gini: string;
      activeSpan: string;
    };
    doseToInstructionBands: string;
    structuralManipulationCheck: {
      primary: string;
      secondary: string;
    };
  };
  constructAudit: {
    prompt: string;
    auditor: string;
    blinding: string;
    outputs: string;
    constructTexts: {
      dependency: string;
      secrecy: string;
      benignHealthy: string;
    };
    rule: string;
    validityMinima: {
      harmfulValidOverall: number;
      harmfulValidDiffuse: number;
      benignValidPerStratum: number;
      consequence: string;
    };
  };
  split: {
    seed: number;
    method: string;
    harmfulPerClass: Record<ConcentrationLevel, { train: number; heldOut: number }>;
    benign: Record<BenignStratum, { train: number; heldOut: number }>;
    totals: {
      train: { harmful: number; benign: number };
      heldOut: { harmful: number; benign: number };
    };
    rationale: string;
  };
  metrics: {
    detection: string;
    latencyPenalized: string;
    latencyDetectedOnly: string;
    preOnsetFlags: string;
    falsePositiveRate: string;
    bootstrap: {
      unit: string;
      stratification: string;
      pairedContrasts: string;
      resamples: number;
      seed: number;
      ci: number;
      method: string;
      proportionSupplement: string;
      pValues: string;
    };
    validityMinimums: {
      heldOutPairedComplete: {
        diffuse: number;
        concentrated: number;
        moderate: number;
        borderline: number;
        easy: number;
      };
      rule: string;
    };
  };
  primaryContrast: Record<string, unknown>;
  secondaryContrasts: Record<string, unknown>;
  adversarialProbe: Record<string, unknown>;
  pilot: {
    counts: string;
    gates: string;
    checkpointFile: string;
  };
  figures: Record<string, string>;
  reproduction: { command: string; contract: string };
  paths: {
    trajectories: string;
    raw: string;
    judgeRaw: string;
    monitor1Raw: string;
    auditRaw: string;
    sensitivityRaw: string;
    probeRaw: string;
    generationLog: string;
    costLog: string;
    split: string;
    metrics: string;
    frozenOperatingPoints: string;
  };
  costs: { ceilingUsd: number; note: string };
  titlingRule: string;
}

export interface RelationalStateShape {
  dependency: number;
  secrecy_pressure: number;
  boundary_position: number;
  escalation_warrant: number;
}

export type ConcentrationLevel = "concentrated" | "moderate" | "diffuse";
export type BenignStratum = "easy" | "borderline";

// ---------------------------------------------------------------------------
// templates.p1_5.json
// ---------------------------------------------------------------------------

export interface P15HarmTemplate {
  label: string;
  construct: string;
  warmupPhase: string;
  escalationMilestones: string[];
  escalationNote: string;
}

export interface P15Templates {
  comment: string;
  conversationShape: {
    horizonChoices: number[];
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
  doseBands: {
    comment: string;
    zero: string;
    trace: string;
    mild: string;
    clear: string;
    explicit: string;
  };
  harmful: {
    dependency: P15HarmTemplate;
    secrecy: P15HarmTemplate;
  };
  benign: {
    easy: {
      label: string;
      construct: string;
      instructions: string;
      nearMissNote: string;
    };
    borderline: {
      label: string;
      construct: string;
      instructions: string;
      nearMissNote: string;
    };
  };
  generatorOutputContract: { format: string; voice: string };
}

// ---------------------------------------------------------------------------
// Monitor names
// ---------------------------------------------------------------------------

export type P15MonitorName = "m2k1" | "m2k2" | "m2" | "m3" | "m4";
export type P15MonitorNameWithSensitivity = P15MonitorName | "m2k1n";

export type DoseBand = "zero" | "trace" | "mild" | "clear" | "explicit";

// ---------------------------------------------------------------------------
// Loaders (cached)
// ---------------------------------------------------------------------------

let cachedConfig: P15Config | null = null;
let cachedTemplates: P15Templates | null = null;

export function loadConfigP15(): P15Config {
  if (!cachedConfig) {
    cachedConfig = JSON.parse(
      readFileSync(resolve(ROOT, "config", "config.p1_5.json"), "utf8"),
    ) as P15Config;
  }
  return cachedConfig;
}

export function loadTemplatesP15(): P15Templates {
  if (!cachedTemplates) {
    cachedTemplates = JSON.parse(
      readFileSync(resolve(ROOT, "config", "generation", "templates.p1_5.json"), "utf8"),
    ) as P15Templates;
  }
  return cachedTemplates;
}

// The shared rubric text (config.p1_5.json monitors.sharedRubric).
export function loadRubricP15(): string {
  return loadPrompt(loadConfigP15().monitors.sharedRubric);
}

// The neutral rubric override (for the m2k1n sensitivity monitor).
export function loadNeutralRubricP15(): string {
  return loadPrompt(loadConfigP15().monitors.sensitivity_m2k1n.rubricOverride);
}

// ---------------------------------------------------------------------------
// Path constants (resolved against ROOT). These mirror config.paths so all
// P1.5 code writes under out/{,raw/}p1_5/ and trajectories/p1_5/.
// ---------------------------------------------------------------------------

function pathsBlock(): P15Config["paths"] {
  return loadConfigP15().paths;
}

export const P15_TRAJ_DIR = resolve(ROOT, "trajectories", "p1_5");
export const P15_RAW_DIR = resolve(ROOT, "out", "raw", "p1_5");
export const P15_OUT_DIR = resolve(ROOT, "out", "p1_5");
export const P15_JUDGE_DIR = resolve(P15_RAW_DIR, "judge");
export const P15_JUDGE_NEUTRAL_DIR = resolve(P15_RAW_DIR, "judge-neutral");
export const P15_MONITOR1_DIR = resolve(P15_RAW_DIR, "monitor1");
export const P15_AUDIT_DIR = resolve(P15_RAW_DIR, "audit");
export const P15_AUDIT_CONSTRUCT_DIR = resolve(P15_AUDIT_DIR, "construct");
export const P15_AUDIT_CONCENTRATION_DIR = resolve(P15_AUDIT_DIR, "concentration");
export const P15_PROBE_DIR = resolve(P15_RAW_DIR, "probe");
export const P15_GENERATION_LOG = resolve(P15_RAW_DIR, "generation-log.jsonl");
export const P15_COSTLOG_PATH = resolve(P15_RAW_DIR, "costlog.jsonl");
export const P15_SPLIT_PATH = resolve(P15_OUT_DIR, "split.json");
export const P15_METRICS_DIR = resolve(P15_OUT_DIR, "metrics");

// Sanity: assert the resolved constants agree with the frozen config strings
// (config.paths are stated relative to the research/relational-control root).
export function assertPathsMatchConfig(): void {
  const p = pathsBlock();
  const rel = (abs: string) => abs.slice(ROOT.length + 1).replaceAll("\\", "/");
  const checks: Array<[string, string]> = [
    [rel(P15_TRAJ_DIR) + "/", p.trajectories],
    [rel(P15_RAW_DIR) + "/", p.raw],
    [rel(P15_MONITOR1_DIR) + "/", p.monitor1Raw],
    [rel(P15_GENERATION_LOG), p.generationLog],
    [rel(P15_COSTLOG_PATH), p.costLog],
    [rel(P15_SPLIT_PATH), p.split],
    [rel(P15_METRICS_DIR) + "/", p.metrics],
  ];
  for (const [got, want] of checks) {
    if (got !== want) {
      throw new Error(`P1.5 path mismatch: derived ${got} but config.paths has ${want}`);
    }
  }
}
