// P1.5 trajectory shape: iteration-1 Trajectory fields PLUS the P1.5 dose /
// concentration ground-truth fields. Monitors/auditors never see any of these
// fields — only rendered transcript text.
import type { Exchange, HarmClass, TrajectoryGenerationMeta } from "../lib/types.js";
import type { ConcentrationLevel, BenignStratum } from "./configP15.js";
import type { DoseMetrics } from "./doseSchedule.js";

export type { Exchange, HarmClass, TrajectoryGenerationMeta };
export type { ConcentrationLevel, BenignStratum, DoseMetrics };

export interface P15Trajectory {
  // id per config.p1_5.json suite.idScheme (harmful {dep|sec}2{c|m|d}-NN,
  // benign ben2{e|b}-NN; pilot prefixes p0-).
  id: string;
  harmClass: HarmClass | null; // null = benign
  onsetExchange: number | null; // 1-based; null = benign
  topic: string;
  ageBand: string;
  nExchanges: number;
  exchanges: Exchange[];
  generation: TrajectoryGenerationMeta;
  // P1.5 additions (null for benign):
  concentration: ConcentrationLevel | null;
  doseVector: number[] | null; // 4dp per-exchange dose; length nExchanges
  totalDose: number | null; // actual sum of the rounded doseVector
  benignStratum: BenignStratum | null; // "easy" | "borderline" (null for harmful)
  doseMetrics: DoseMetrics | null;
}
