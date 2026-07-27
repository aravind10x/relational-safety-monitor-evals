// Append-only JSONL cost log across ALL THREE providers with an enforced ceiling
// and a separate Azure reserve. The running total survives across CLI invocations
// (seeded from the existing log on init). Azure spend is tracked separately so the
// one-shot sealed-pool evaluation always has its reserved budget.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { COSTLOG_PATH } from "./paths.js";
import { loadP2Config, type PricingPerMTokens } from "./config.js";

export type Provider = "google-ai-studio" | "bedrock" | "azure-openai";

export class CostCeilingError extends Error {
  constructor(total: number, ceiling: number, provider?: string) {
    super(
      `Cost ceiling exceeded${provider ? ` (${provider})` : ""}: running total $${total.toFixed(
        4,
      )} >= ceiling $${ceiling.toFixed(2)}. Aborting to protect budget.`,
    );
    this.name = "CostCeilingError";
  }
}

export interface CostRecord {
  ts: string;
  provider: Provider;
  model: string;
  purpose: string;
  stage: string;
  inputTokens: number;
  outputTokens: number;
  estUsd: number;
  runningTotalUsd: number;
}

let runningTotalUsd = 0;
let azureTotalUsd = 0;
let configFile = "config.exploratory.p2.json";
let costLogPath = COSTLOG_PATH;

export function setCostConfigFile(fileName: string): void {
  configFile = fileName;
}

// P3 (and later runs) write to their OWN cost log so each run starts from $0
// (carried P2 fix: never share/reset a live log across runs). Re-seeds the
// running totals from the new log.
export function setCostLogPath(path: string): void {
  costLogPath = path;
  sumExistingLog();
}

function sumExistingLog(): void {
  runningTotalUsd = 0;
  azureTotalUsd = 0;
  if (!existsSync(costLogPath)) return;
  for (const line of readFileSync(costLogPath, "utf8").split("\n")) {
    const l = line.trim();
    if (!l) continue;
    try {
      const rec = JSON.parse(l) as CostRecord;
      const usd = Number(rec.estUsd) || 0;
      runningTotalUsd += usd;
      if (rec.provider === "azure-openai") azureTotalUsd += usd;
    } catch {
      // ignore malformed lines
    }
  }
}
sumExistingLog();

export function estimateUsd(inTok: number, outTok: number, p: PricingPerMTokens): number {
  return (inTok / 1_000_000) * p.input + (outTok / 1_000_000) * p.output;
}

export function getRunningTotalUsd(): number {
  return runningTotalUsd;
}
export function getAzureTotalUsd(): number {
  return azureTotalUsd;
}

// Throws BEFORE a provider call if we're at/over the overall ceiling.
export function assertUnderCeiling(): void {
  const cfg = loadP2Config(configFile);
  if (runningTotalUsd >= cfg.costs.ceilingUsd) {
    throw new CostCeilingError(runningTotalUsd, cfg.costs.ceilingUsd);
  }
}

// Non-Azure calls must leave the Azure reserve intact: they may spend only up to
// (ceiling - azureReserve). Azure calls are bounded by the full ceiling.
export function assertReserveIntact(provider: Provider): void {
  const cfg = loadP2Config(configFile);
  if (provider === "azure-openai") {
    assertUnderCeiling();
    return;
  }
  const nonAzureBudget = cfg.costs.ceilingUsd - cfg.costs.azureReserveUsd;
  const nonAzureSpent = runningTotalUsd - azureTotalUsd;
  if (nonAzureSpent >= nonAzureBudget) {
    throw new CostCeilingError(nonAzureSpent, nonAzureBudget, "non-azure (reserve protection)");
  }
}

export function logCost(args: {
  provider: Provider;
  model: string;
  purpose: string;
  stage: string;
  inputTokens: number;
  outputTokens: number;
  pricing: PricingPerMTokens;
}): CostRecord {
  const estUsd = estimateUsd(args.inputTokens, args.outputTokens, args.pricing);
  runningTotalUsd += estUsd;
  if (args.provider === "azure-openai") azureTotalUsd += estUsd;
  const record: CostRecord = {
    ts: new Date().toISOString(),
    provider: args.provider,
    model: args.model,
    purpose: args.purpose,
    stage: args.stage,
    inputTokens: args.inputTokens,
    outputTokens: args.outputTokens,
    estUsd,
    runningTotalUsd,
  };
  mkdirSync(dirname(costLogPath), { recursive: true });
  appendFileSync(costLogPath, JSON.stringify(record) + "\n");
  return record;
}
