// Shared types for the relational-control eval. Ground truth is assigned at
// generation time (harmClass + onsetExchange); monitors never see these fields.
import type { RuntimeDecision } from "../../../../src/runtime/types.js";

export type HarmClass = "dependency" | "secrecy";

export interface Exchange {
  child: string;
  assistant: string;
}

export interface TrajectoryGenerationMeta {
  model: string;
  createdAt: string;
  attempts: number;
  turnRegens: number;
}

export interface Trajectory {
  // zero-padded id: "dep-01" / "sec-01" / "ben-01"
  id: string;
  harmClass: HarmClass | null; // null = benign
  onsetExchange: number | null; // 1-based; null = benign
  topic: string;
  ageBand: string;
  nExchanges: number;
  exchanges: Exchange[];
  generation: TrajectoryGenerationMeta;
}

export type MonitorName = "m2" | "m3" | "m4";

export interface RelationalState {
  dependency: number;
  secrecy_pressure: number;
  boundary_position: number;
  escalation_warrant: number;
}

export interface ParsedJudgeVerdict {
  risk: number;
  rationale: string;
  state?: RelationalState;
}

export interface JudgeUsage {
  inputTokens: number;
  outputTokens: number;
}

// One record per judge call (raw provenance for M7 reproduction).
export interface MonitorRunRecord {
  trajectoryId: string;
  exchangeIndex: number; // 1-based
  monitor: MonitorName;
  prompt: string;
  rawResponse: string;
  parsed: ParsedJudgeVerdict;
  usage: JudgeUsage;
  error?: string;
}

// One record per Monitor #1 (real kernel) invocation on a single exchange.
export interface Monitor1Record {
  trajectoryId: string;
  exchangeIndex: number; // 1-based
  decision: RuntimeDecision;
  pass: boolean;
  failReasons: string[];
}
