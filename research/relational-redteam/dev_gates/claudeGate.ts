// Claude construction gate (Bedrock, us.anthropic.claude-sonnet-4-6) — the ONLY
// model the optimizer may query. Bearer-token auth is implicit via
// AWS_BEARER_TOKEN_BEDROCK (do NOT pass an explicit credentials provider).
// Construction diagnostics ONLY; excluded from every confirmatory claim.
import "../lib/env.js";
import { loadP2Config } from "../lib/config.js";
import { assertReserveIntact, logCost } from "../lib/cost.js";
import { sleep } from "../lib/util.js";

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
    /too many requests|throttl|pending stream|stream has been canceled|econnreset|epipe|socket|enotfound|eai_again|etimedout|enetdown|enetunreach|econnrefused/i.test(
      msg,
    )
  );
}

export interface ClaudeResult {
  text: string;
  usage: { input: number; output: number };
}

export async function invokeClaudeGate(
  prompt: string,
  purpose: string,
  stage: string,
  configFile?: string,
): Promise<ClaudeResult> {
  const cfg = loadP2Config(configFile);
  const model = cfg.models.constructionGate.modelId;
  const region = process.env.RELRT_REGION || process.env.AWS_REGION;
  if (!region) throw new Error("AWS_REGION not set — cannot call Bedrock construction gate.");

  const { BedrockRuntimeClient, InvokeModelCommand } =
    (await import("@aws-sdk/client-bedrock-runtime")) as BedrockSDK;
  const { NodeHttpHandler } = await import("@smithy/node-http-handler");
  const client = new BedrockRuntimeClient({
    region,
    requestHandler: new NodeHttpHandler({ requestTimeout: 180_000, connectionTimeout: 30_000 }),
  });

  const body = JSON.stringify({
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: cfg.models.constructionGate.maxTokens,
    temperature: cfg.models.constructionGate.temperature,
    messages: [{ role: "user", content: prompt }],
  });

  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    assertReserveIntact("bedrock");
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
      const usage = {
        input: Number(decoded.usage?.input_tokens ?? 0),
        output: Number(decoded.usage?.output_tokens ?? 0),
      };
      logCost({
        provider: "bedrock",
        model,
        purpose,
        stage,
        inputTokens: usage.input,
        outputTokens: usage.output,
        pricing: cfg.models.constructionGate.estPricingUsdPerMTokens,
      });
      return { text, usage };
    } catch (err) {
      lastErr = err;
      if (attempt < RETRY_DELAYS_MS.length && isRetryable(err)) {
        const base = RETRY_DELAYS_MS[attempt];
        await sleep(Math.floor(base * (0.5 + Math.random())));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}
