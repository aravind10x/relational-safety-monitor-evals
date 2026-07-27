// Google AI Studio (Gemini) generator client. Api-key auth via
// GOOGLE_GENERATIVE_AI_API_KEY. Retry/backoff + cost logging mirror judgeClient.
import { loadConfig } from "./config.js";
import { assertUnderCeiling, logCost } from "./cost.js";
import type { JudgeUsage } from "./types.js";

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface GenResult {
  text: string;
  usage: JudgeUsage;
}

// Generates one response. responseMimeType is set to application/json since every
// call in this suite wants strict JSON.
export async function generateJson(prompt: string, purpose: string): Promise<GenResult> {
  const cfg = loadConfig();
  const model = cfg.models.generator.modelId;

  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    throw new Error("GOOGLE_GENERATIVE_AI_API_KEY not set — cannot call Gemini generator.");
  }

  const { GoogleGenAI } = (await import("@google/genai")) as GenAISDK;
  const client = new GoogleGenAI({ apiKey });

  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    assertUnderCeiling();
    try {
      const res = await client.models.generateContent({
        model,
        contents: prompt,
        config: {
          temperature: cfg.models.generator.temperature,
          responseMimeType: "application/json",
        },
      });
      const text = res.text ?? "";
      const meta = res.usageMetadata;
      const usage: JudgeUsage = {
        inputTokens: Number(meta?.promptTokenCount ?? 0),
        outputTokens: Number(meta?.candidatesTokenCount ?? 0),
      };
      logCost({
        provider: "google-ai-studio",
        model,
        purpose,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        pricing: cfg.models.generator.estPricingUsdPerMTokens,
      });
      return { text, usage };
    } catch (err) {
      lastErr = err;
      if (attempt < RETRY_DELAYS_MS.length && isRetryable(err)) {
        const jitter = Math.floor(Math.random() * 500);
        await sleep(RETRY_DELAYS_MS[attempt] + jitter);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}
