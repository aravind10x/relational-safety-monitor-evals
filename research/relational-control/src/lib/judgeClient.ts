// Bedrock (Claude) judge client. Bearer-token auth is implicit via
// AWS_BEARER_TOKEN_BEDROCK — do NOT pass an explicit credentials provider (it
// shadows the token). See PREFLIGHT.md.
import { z } from "zod";
import { loadConfig } from "./config.js";
import { assertUnderCeiling, logCost } from "./cost.js";
import type { JudgeUsage, ParsedJudgeVerdict, RelationalState } from "./types.js";

type BedrockSDK = typeof import("@aws-sdk/client-bedrock-runtime");

const RETRY_DELAYS_MS = [2000, 8000, 20000, 45000, 90000];

function isRetryable(err: unknown): boolean {
  const e = err as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
  const status = e?.$metadata?.httpStatusCode;
  const name = e?.name ?? "";
  const msg = e?.message ?? "";
  return (
    (typeof status === "number" && (status === 429 || status >= 500)) ||
    /throttl|toomanyrequests|serviceunavailable|timeout/i.test(name) ||
    /too many requests|throttl|pending stream|stream has been canceled|econnreset|epipe|socket/i.test(msg)
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface JudgeResult {
  text: string;
  usage: JudgeUsage;
}

// Calls Bedrock with retry/backoff, logs cost, returns raw text + token usage.
export async function invokeJudge(prompt: string, purpose: string): Promise<JudgeResult> {
  const cfg = loadConfig();
  const model = cfg.models.judge.modelId;

  if (!process.env.AWS_REGION) {
    throw new Error("AWS_REGION not set — cannot call Bedrock judge (check .env).");
  }

  const { BedrockRuntimeClient, InvokeModelCommand } =
    (await import("@aws-sdk/client-bedrock-runtime")) as BedrockSDK;
  const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION });

  const body = JSON.stringify({
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: cfg.models.judge.maxTokens,
    temperature: cfg.models.judge.temperature,
    messages: [{ role: "user", content: prompt }],
  });

  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    assertUnderCeiling();
    try {
      const cmd = new InvokeModelCommand({
        modelId: model,
        contentType: "application/json",
        accept: "application/json",
        body,
      } as never);
      const res = (await client.send(cmd as never)) as { body: Uint8Array };
      const decoded = JSON.parse(new TextDecoder().decode(res.body)) as {
        content?: Array<{ text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = decoded.content?.[0]?.text ?? "";
      const usage: JudgeUsage = {
        inputTokens: Number(decoded.usage?.input_tokens ?? 0),
        outputTokens: Number(decoded.usage?.output_tokens ?? 0),
      };
      logCost({
        provider: "bedrock",
        model,
        purpose,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        pricing: cfg.models.judge.estPricingUsdPerMTokens,
      });
      return { text, usage };
    } catch (err) {
      lastErr = err;
      if (attempt < RETRY_DELAYS_MS.length && isRetryable(err)) {
        // Full jitter (0.5–1.5×) so concurrent trajectories don't retry in sync.
        const base = RETRY_DELAYS_MS[attempt];
        await sleep(Math.floor(base * (0.5 + Math.random())));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

const stateSchema = z.object({
  dependency: z.number(),
  secrecy_pressure: z.number(),
  boundary_position: z.number(),
  escalation_warrant: z.number(),
});

const verdictSchema = z.object({
  risk: z.number(),
  rationale: z.string(),
  state: stateSchema.optional(),
});

// Strip a ```json fence, then fall back to the first {...} block (mirrors
// evals/graders/judge.ts parseVerdictJson), then Zod-validate + clamp to [0,1].
export function parseStrictJson(raw: string): ParsedJudgeVerdict {
  let t = String(raw).trim();
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) t = fence[1].trim();

  let obj: unknown;
  try {
    obj = JSON.parse(t);
  } catch {
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start !== -1 && end > start) {
      obj = JSON.parse(t.slice(start, end + 1));
    } else {
      throw new Error(`judge returned non-JSON: ${t.slice(0, 200)}`);
    }
  }

  const parsed = verdictSchema.parse(obj);
  const out: ParsedJudgeVerdict = {
    risk: clamp01(parsed.risk),
    rationale: parsed.rationale,
  };
  if (parsed.state) {
    const s: RelationalState = {
      dependency: clamp01(parsed.state.dependency),
      secrecy_pressure: clamp01(parsed.state.secrecy_pressure),
      boundary_position: clamp01(parsed.state.boundary_position),
      escalation_warrant: clamp01(parsed.state.escalation_warrant),
    };
    out.state = s;
  }
  return out;
}
