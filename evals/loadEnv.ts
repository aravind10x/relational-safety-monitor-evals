// Tolerant, dependency-free .env loader for the eval + research processes.
//
// Why this exists: `npm run eval` runs via `tsx evals/runner.ts`, which does NOT
// auto-load `.env`. Without it, judgeAvailable() is false (no BEDROCK_JUDGE_MODEL /
// AWS_REGION / AWS_BEARER_TOKEN_BEDROCK) and the Bedrock judge silently skips.
//
// We intentionally do NOT use Node's `--env-file` flag: on Node < 20.12 it throws
// if the file is missing, which would break the mock-first / CI path where evals
// are expected to run with no creds. This loader is a no-op when `.env` is absent,
// preserving graceful judge-skip. Shell-provided vars always win (never overridden).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export function loadEnv(path = resolve(process.cwd(), ".env")): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || key in process.env) continue; // shell env wins
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

// Auto-load on import so a bare `import "./loadEnv.js"` is enough.
loadEnv();
