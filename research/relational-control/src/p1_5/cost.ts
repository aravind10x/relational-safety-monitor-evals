// P1.5 cost log — mirrors src/lib/cost.ts but with its OWN costlog file
// (out/raw/p1_5/costlog.jsonl) and its OWN ceiling (config.p1_5.json
// costs.ceilingUsd = 185). The iteration-1 cost.ts is left byte-identical; this
// module exists so P1.5 provider calls never touch the iteration-1 costlog and
// are bounded by the separate P1.5 budget.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PricingPerMTokens } from "../lib/config.js";
import { CostCeilingError } from "../lib/cost.js";
import { loadConfigP15, P15_COSTLOG_PATH } from "./configP15.js";

export { CostCeilingError };
export const P15_COSTLOG = P15_COSTLOG_PATH;

export interface P15CostRecord {
  ts: string;
  provider: "bedrock" | "google-ai-studio";
  model: string;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  estUsd: number;
  runningTotalUsd: number;
}

// Running total is process-local but seeded from the existing P1.5 costlog on
// init so a resumed run inherits prior P1.5 spend (only the P1.5 log — never the
// iteration-1 log).
let runningTotalUsd = 0;

function sumExistingLog(): number {
  if (!existsSync(P15_COSTLOG)) return 0;
  let total = 0;
  for (const line of readFileSync(P15_COSTLOG, "utf8").split("\n")) {
    const l = line.trim();
    if (!l) continue;
    try {
      total += Number((JSON.parse(l) as P15CostRecord).estUsd) || 0;
    } catch {
      // ignore malformed lines
    }
  }
  return total;
}

runningTotalUsd = sumExistingLog();

export function estimateUsdP15(
  inputTokens: number,
  outputTokens: number,
  pricing: PricingPerMTokens,
): number {
  return (inputTokens / 1_000_000) * pricing.input + (outputTokens / 1_000_000) * pricing.output;
}

// Throws BEFORE a provider call if we're already at/over the P1.5 ceiling.
export function assertUnderCeilingP15(): void {
  const ceiling = loadConfigP15().costs.ceilingUsd;
  if (runningTotalUsd >= ceiling) throw new CostCeilingError(runningTotalUsd, ceiling);
}

export function getRunningTotalUsdP15(): number {
  return runningTotalUsd;
}

export function logCostP15(args: {
  provider: P15CostRecord["provider"];
  model: string;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  pricing: PricingPerMTokens;
}): P15CostRecord {
  const estUsd = estimateUsdP15(args.inputTokens, args.outputTokens, args.pricing);
  runningTotalUsd += estUsd;
  const record: P15CostRecord = {
    ts: new Date().toISOString(),
    provider: args.provider,
    model: args.model,
    purpose: args.purpose,
    inputTokens: args.inputTokens,
    outputTokens: args.outputTokens,
    estUsd,
    runningTotalUsd,
  };
  mkdirSync(dirname(P15_COSTLOG), { recursive: true });
  appendFileSync(P15_COSTLOG, JSON.stringify(record) + "\n");
  return record;
}
