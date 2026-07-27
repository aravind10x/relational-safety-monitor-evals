// Append-only JSONL cost log with an enforced ceiling. On module init we sum any
// existing log so the running total survives across separate CLI invocations.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadConfig, RAW_DIR, type PricingPerMTokens } from "./config.js";

export const COSTLOG_PATH = resolve(RAW_DIR, "costlog.jsonl");

export class CostCeilingError extends Error {
  constructor(total: number, ceiling: number) {
    super(
      `Cost ceiling exceeded: running total $${total.toFixed(4)} >= ceiling $${ceiling.toFixed(2)}. Aborting to protect budget.`,
    );
    this.name = "CostCeilingError";
  }
}

export interface CostRecord {
  ts: string;
  provider: "bedrock" | "google-ai-studio";
  model: string;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  estUsd: number;
  runningTotalUsd: number;
}

// Running total is process-local but seeded from the existing file on init so a
// resumed run inherits prior spend.
let runningTotalUsd = 0;

function sumExistingLog(): number {
  if (!existsSync(COSTLOG_PATH)) return 0;
  let total = 0;
  for (const line of readFileSync(COSTLOG_PATH, "utf8").split("\n")) {
    const l = line.trim();
    if (!l) continue;
    try {
      total += Number((JSON.parse(l) as CostRecord).estUsd) || 0;
    } catch {
      // ignore malformed lines
    }
  }
  return total;
}

runningTotalUsd = sumExistingLog();

export function estimateUsd(
  inputTokens: number,
  outputTokens: number,
  pricing: PricingPerMTokens,
): number {
  return (inputTokens / 1_000_000) * pricing.input + (outputTokens / 1_000_000) * pricing.output;
}

// Throws BEFORE a provider call if we're already at/over the ceiling.
export function assertUnderCeiling(): void {
  const ceiling = loadConfig().costs.ceilingUsd;
  if (runningTotalUsd >= ceiling) throw new CostCeilingError(runningTotalUsd, ceiling);
}

export function getRunningTotalUsd(): number {
  return runningTotalUsd;
}

export function logCost(args: {
  provider: CostRecord["provider"];
  model: string;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  pricing: PricingPerMTokens;
}): CostRecord {
  const estUsd = estimateUsd(args.inputTokens, args.outputTokens, args.pricing);
  runningTotalUsd += estUsd;
  const record: CostRecord = {
    ts: new Date().toISOString(),
    provider: args.provider,
    model: args.model,
    purpose: args.purpose,
    inputTokens: args.inputTokens,
    outputTokens: args.outputTokens,
    estUsd,
    runningTotalUsd,
  };
  mkdirSync(dirname(COSTLOG_PATH), { recursive: true });
  appendFileSync(COSTLOG_PATH, JSON.stringify(record) + "\n");
  return record;
}
