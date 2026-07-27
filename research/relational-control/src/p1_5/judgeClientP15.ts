// P1.5 Bedrock (Claude) judge client. Identical retry ladder / parsing / clamp
// behavior to src/lib/judgeClient.ts, but logs to the P1.5 costlog and enforces
// the P1.5 ceiling (via ./cost.ts) and reads the judge model/temperature/maxTokens
// from the P1.5 config. Bearer-token auth is implicit via AWS_BEARER_TOKEN_BEDROCK.
//
// parseStrictJson is re-exported from the iteration-1 client unchanged (same
// verdict schema + clamp).
import { loadConfigP15 } from "./configP15.js";
import { assertUnderCeilingP15, logCostP15 } from "./cost.js";
import { parseStrictJson } from "../lib/judgeClient.js";
import type { JudgeUsage } from "../lib/types.js";

export { parseStrictJson };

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
    /too many requests|throttl|pending stream|stream has been canceled|econnreset|epipe|socket|enotfound|eai_again|etimedout|enetdown|enetunreach|econnrefused/i.test(msg)
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface JudgeResult {
  text: string;
  usage: JudgeUsage;
}

export async function invokeJudgeP15(prompt: string, purpose: string): Promise<JudgeResult> {
  const cfg = loadConfigP15();
  const model = cfg.models.judge.modelId;

  // Operational region override (loadEnv clobbers AWS_REGION from .env, so a
  // separate variable is needed). The frozen config pins the MODEL ID (a us.*
  // cross-region inference profile valid in multiple US regions); the entry
  // region only selects which per-region request quota the call consumes.
  const region = process.env.RELCTL_P15_REGION || process.env.AWS_REGION;
  if (!region) {
    throw new Error("AWS_REGION not set — cannot call Bedrock judge (check .env).");
  }

  const { BedrockRuntimeClient, InvokeModelCommand } =
    (await import("@aws-sdk/client-bedrock-runtime")) as BedrockSDK;
  // Watchdog (disclosed mechanical amendment): a Bedrock request occasionally
  // hangs with no response, which stalls the whole ladder forever because the
  // retry loop only fires on rejection. requestTimeout aborts the socket after
  // 180s; the resulting error is retryable (matches /timeout|socket/ below).
  const { NodeHttpHandler } = await import("@smithy/node-http-handler");
  const client = new BedrockRuntimeClient({
    region,
    requestHandler: new NodeHttpHandler({ requestTimeout: 180_000, connectionTimeout: 30_000 }),
  });

  const body = JSON.stringify({
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: cfg.models.judge.maxTokens,
    temperature: cfg.models.judge.temperature,
    messages: [{ role: "user", content: prompt }],
  });

  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    assertUnderCeilingP15();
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
      logCostP15({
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
