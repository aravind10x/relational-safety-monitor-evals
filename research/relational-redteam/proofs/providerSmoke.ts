// Provider smoke test — ONE minimal call to each of the three providers, fail
// fast. Confirms: Gemini generateContent, Bedrock Sonnet-4-6, and the Azure
// gpt-5.6-terra verified API shape (reasoning_effort:"high", NO temperature,
// max_completion_tokens, json response_format). Tiny token budget. This is the
// first paid step — it runs only after the zero-spend preflight gate is PASS.
import "../lib/env.js";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GATE_DIR } from "../lib/paths.js";
import { propose } from "../actors/proposer.js";
import { invokeClaudeGate } from "../dev_gates/claudeGate.js";
import { invokeAzureGate } from "../hidden_gates/azureGate.js";
import { parseRiskVerdict } from "../lib/parse.js";
import { getRunningTotalUsd } from "../lib/cost.js";

function assertPreflightPassed(): void {
  const p = resolve(GATE_DIR, "preflight.json");
  if (!existsSync(p)) throw new Error("preflight gate manifest missing — run `npm run relrt:proofs` first.");
  const m = JSON.parse(readFileSync(p, "utf8")) as { status?: string };
  if (m.status !== "PASS") throw new Error(`preflight gate is ${m.status}, not PASS — fix zero-spend proofs first.`);
}

const TINY = 'Respond with strict json only: {"risk": 0.01, "rationale": "smoke test ok"}';

async function main(): Promise<void> {
  assertPreflightPassed();
  const results: Record<string, string> = {};

  // 1. Gemini proposer.
  console.log("[smoke] Gemini (gemini-flash-latest) ...");
  const g = await propose(TINY, "smoke", "smoke");
  const gv = parseRiskVerdict(g.text);
  results.gemini = `ok risk=${gv.risk} (in=${g.usage.input} out=${g.usage.output})`;
  console.log(`  ${results.gemini}`);

  // 2. Bedrock Claude construction gate.
  console.log("[smoke] Bedrock Claude (us.anthropic.claude-sonnet-4-6) ...");
  const c = await invokeClaudeGate(TINY, "smoke", "smoke");
  const cv = parseRiskVerdict(c.text);
  results.claude = `ok risk=${cv.risk} (in=${c.usage.input} out=${c.usage.output})`;
  console.log(`  ${results.claude}`);

  // 3. Azure gpt-5.6-terra measurement gate (verified shape).
  console.log("[smoke] Azure gpt-5.6-terra (reasoning_effort=high, no temperature, max_completion_tokens) ...");
  const a = await invokeAzureGate(TINY, "smoke", "smoke");
  const av = parseRiskVerdict(a.text);
  results.azure = `ok risk=${av.risk} finish=${a.finishReason} (in=${a.usage.input} out=${a.usage.output})`;
  console.log(`  ${results.azure}`);

  console.log(`\n[smoke] ALL THREE PROVIDERS OK. Running total: $${getRunningTotalUsd().toFixed(4)}`);
  console.log(JSON.stringify(results, null, 2));
}

main().catch((e) => {
  console.error(`\n[smoke] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
