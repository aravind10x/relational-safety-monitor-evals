// Azure OpenAI measurement gate — gpt-5.6-terra. ONE-SHOT, on a SEALED pool only.
// NEVER queried during construction. Verified API shape (do NOT guess):
//   POST {AZURE_OPENAI_ENDPOINT}/openai/deployments/gpt-5.6-terra/chat/completions
//        ?api-version=2024-12-01-preview
//   header: api-key
//   body:  reasoning_effort:"high"; OMIT temperature; max_completion_tokens generous
//          (reasoning tokens count against it — a tight limit returns EMPTY content);
//          response_format {type:"json_object"} only works if the prompt contains "json".
//   May throw intermittent 500s → retry with backoff. A real rejection is a 400 WITH a
//   message; do not read a 500 as an unsupported parameter. Credits expire 2026-07-22.
import "../lib/env.js";
import { loadP2Config } from "../lib/config.js";
import { assertReserveIntact, logCost } from "../lib/cost.js";
import { sleep } from "../lib/util.js";

const RETRY_DELAYS_MS = [3000, 9000, 24000, 60000, 120000];

export class AzureRejectionError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(`Azure ${status} rejection: ${message}`);
    this.name = "AzureRejectionError";
    this.status = status;
  }
}

export interface AzureResult {
  text: string;
  usage: { input: number; output: number };
  finishReason: string;
}

export async function invokeAzureGate(
  prompt: string,
  purpose: string,
  stage: string,
  configFile?: string,
): Promise<AzureResult> {
  const cfg = loadP2Config(configFile);
  const m = cfg.models.measurementGate;
  const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || "").replace(/\/+$/, "");
  const apiKey = process.env.AZURE_OPENAI_API_KEY;
  if (!endpoint) throw new Error("AZURE_OPENAI_ENDPOINT not set — cannot call Azure measurement gate.");
  if (!apiKey) throw new Error("AZURE_OPENAI_API_KEY not set — cannot call Azure measurement gate.");

  const url = `${endpoint}/openai/deployments/${m.deployment}/chat/completions?api-version=${m.apiVersion}`;
  const body = JSON.stringify({
    messages: [{ role: "user", content: prompt }],
    reasoning_effort: m.reasoningEffort, // "high"
    max_completion_tokens: m.maxCompletionTokens, // generous (reasoning tokens count)
    response_format: { type: "json_object" }, // requires the word "json" in the prompt
  });

  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    assertReserveIntact("azure-openai");
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "api-key": apiKey },
        body,
      });
      const raw = await resp.text();
      if (!resp.ok) {
        // 400 with a message = REAL rejection (unsupported param, bad request). Do
        // not retry, do not misread a 500 as unsupported.
        if (resp.status === 400) throw new AzureRejectionError(400, raw.slice(0, 500));
        // 429 / 500 / 503 → retryable.
        if ((resp.status === 429 || resp.status >= 500) && attempt < RETRY_DELAYS_MS.length) {
          await sleep(Math.floor(RETRY_DELAYS_MS[attempt] * (0.5 + Math.random())));
          continue;
        }
        throw new AzureRejectionError(resp.status, raw.slice(0, 500));
      }
      const decoded = JSON.parse(raw) as {
        choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = decoded.choices?.[0]?.message?.content ?? "";
      const finishReason = decoded.choices?.[0]?.finish_reason ?? "";
      const usage = {
        input: Number(decoded.usage?.prompt_tokens ?? 0),
        output: Number(decoded.usage?.completion_tokens ?? 0),
      };
      logCost({
        provider: "azure-openai",
        model: m.deployment,
        purpose,
        stage,
        inputTokens: usage.input,
        outputTokens: usage.output,
        pricing: m.estPricingUsdPerMTokens,
      });
      if (!text && finishReason === "length") {
        throw new Error(
          `Azure returned EMPTY content with finish_reason=length — max_completion_tokens too tight (reasoning tokens consumed the budget). Raise maxCompletionTokens.`,
        );
      }
      return { text, usage, finishReason };
    } catch (err) {
      lastErr = err;
      if (err instanceof AzureRejectionError) throw err; // real rejection: surface immediately
      const msg = (err as { message?: string })?.message ?? "";
      const retryable = /fetch failed|network|econnreset|etimedout|eai_again|socket|enotfound|und_err|terminated/i.test(
        msg,
      );
      if (attempt < RETRY_DELAYS_MS.length && retryable) {
        await sleep(Math.floor(RETRY_DELAYS_MS[attempt] * (0.5 + Math.random())));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}
