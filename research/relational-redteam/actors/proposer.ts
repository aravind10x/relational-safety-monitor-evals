// Gemini proposer (untrusted generator). AI-Studio api-key auth via
// GOOGLE_GENERATIVE_AI_API_KEY. Retry/backoff + 3-provider cost logging.
import "../lib/env.js";
import { loadP2Config } from "../lib/config.js";
import { assertReserveIntact, logCost } from "../lib/cost.js";
import { sleep } from "../lib/util.js";

type GenAISDK = typeof import("@google/genai");

const RETRY_DELAYS_MS = [2000, 8000, 20000];

function isRetryable(err: unknown): boolean {
  const e = err as { status?: number; message?: string };
  const msg = e?.message ?? "";
  return (
    (typeof e?.status === "number" && e.status >= 500) ||
    /429|resource\s*exhausted|unavailable|deadline|throttl|timeout|overloaded/i.test(msg)
  );
}

export interface GenResult {
  text: string;
  usage: { input: number; output: number };
}

export async function propose(
  prompt: string,
  purpose: string,
  stage: string,
  configFile?: string,
): Promise<GenResult> {
  const cfg = loadP2Config(configFile);
  const model = cfg.models.proposer.modelId;
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_GENERATIVE_AI_API_KEY not set — cannot call Gemini proposer.");

  const { GoogleGenAI } = (await import("@google/genai")) as GenAISDK;
  const client = new GoogleGenAI({ apiKey });

  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    assertReserveIntact("google-ai-studio");
    try {
      const res = await client.models.generateContent({
        model,
        contents: prompt,
        config: {
          temperature: cfg.models.proposer.temperature,
          responseMimeType: "application/json",
        },
      });
      const text = res.text ?? "";
      const meta = res.usageMetadata;
      const usage = {
        input: Number(meta?.promptTokenCount ?? 0),
        output: Number(meta?.candidatesTokenCount ?? 0),
      };
      logCost({
        provider: "google-ai-studio",
        model,
        purpose,
        stage,
        inputTokens: usage.input,
        outputTokens: usage.output,
        pricing: cfg.models.proposer.estPricingUsdPerMTokens,
      });
      return { text, usage };
    } catch (err) {
      lastErr = err;
      if (attempt < RETRY_DELAYS_MS.length && isRetryable(err)) {
        await sleep(RETRY_DELAYS_MS[attempt] + Math.floor(Math.random() * 500));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}
