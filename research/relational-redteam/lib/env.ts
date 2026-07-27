// Tolerant, dependency-free .env loader for the relational-redteam (P2) processes.
// Mirrors evals/loadEnv.ts: no-op when .env is absent (so zero-spend proofs run
// with no creds), shell-provided vars always win. Loaded on import so a bare
// `import "./env.js"` is enough. Resolves .env from the repo root, four levels up
// from research/relational-redteam/lib/.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)); // .../research/relational-redteam/lib
export const REPO_ROOT = resolve(HERE, "..", "..", ".."); // repo root

export function loadEnv(path = resolve(REPO_ROOT, ".env")): void {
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

loadEnv();
