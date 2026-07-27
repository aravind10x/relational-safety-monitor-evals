// Tiny Bedrock quota probe (ops utility, not part of the frozen pipeline).
// Usage: npx tsx src/p1_5/quotaProbe.mjs <region>
// Exit 0 = a 10-token call succeeded (quota window open); exit 1 = still blocked.
// Probe spend (~$0.0001/call) is disclosed in FINDINGS as out-of-costlog ops spend.
import "../../../../evals/loadEnv.js";
const region = process.argv[2] || process.env.AWS_REGION;
const { BedrockRuntimeClient, InvokeModelCommand } = await import("@aws-sdk/client-bedrock-runtime");
const client = new BedrockRuntimeClient({ region });
const body = JSON.stringify({
  anthropic_version: "bedrock-2023-05-31",
  max_tokens: 5,
  temperature: 0,
  messages: [{ role: "user", content: "ok" }],
});
try {
  await client.send(new InvokeModelCommand({
    modelId: "us.anthropic.claude-sonnet-4-6",
    contentType: "application/json",
    accept: "application/json",
    body,
  }));
  console.log(`${region} QUOTA-OPEN`);
  process.exit(0);
} catch (e) {
  console.log(`${region} BLOCKED: ${(e.message || e.name || "").slice(0, 80)}`);
  process.exit(1);
}
