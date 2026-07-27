// Small shared utilities: CLI arg parsing, JSONL IO, deterministic JSON.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

// Minimal flag parser: --key value and --flag (boolean). Returns a map where
// boolean flags map to "true".
export function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      out[key] = "true";
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

export function ensureDir(filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
}

export function appendJsonl(filePath: string, obj: unknown): void {
  ensureDir(filePath);
  appendFileSync(filePath, JSON.stringify(obj) + "\n");
}

export function readJsonl<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as T);
}

export function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

// Deterministic JSON.stringify: object keys sorted recursively, fixed formatting.
// Numbers are emitted as-is; callers should pre-round floats (see roundTo).
export function stableStringify(value: unknown, indent = 2): string {
  const seen = new WeakSet<object>();
  function sort(v: unknown): unknown {
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v as object)) throw new Error("circular reference in stableStringify");
    seen.add(v as object);
    if (Array.isArray(v)) return v.map(sort);
    const obj = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) out[k] = sort(obj[k]);
    return out;
  }
  return JSON.stringify(sort(value), null, indent);
}

// Round to `decimals` places, returning a Number (so JSON emits e.g. 0.3333).
export function roundTo(n: number, decimals = 4): number {
  if (!Number.isFinite(n)) return n;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

// Concurrency: run tasks with at most `limit` in flight. Preserves input order in
// the returned results array.
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function runner(): Promise<void> {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  }
  const runners = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(runners);
  return results;
}
