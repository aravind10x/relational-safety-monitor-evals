// Blinding guard — the mechanical enforcement of the disjoint-roles rule.
//
// The optimizer / construction code path may query CLAUDE ONLY. It must never
// read an Azure measurement-gate response or a human label. This module makes
// that violation throw instead of silently corrupting the study.
//
// Usage: construction code calls enterConstructionMode() at start; any read of a
// forbidden artifact (Azure results, human labels) while in construction mode
// throws. guardConstructionRead(path) is called by the artifact readers.
import { resolve } from "node:path";
import { STAGE1_DIR, ANNOTATION_LABELS_DIR, ARTIFACTS_DIR } from "./paths.js";

let constructionMode = false;

export const AZURE_RESULTS_DIR = resolve(STAGE1_DIR, "azure");
export const SEALED_AZURE_YIELD = resolve(STAGE1_DIR, "azure-yield.json");

export function enterConstructionMode(): void {
  constructionMode = true;
}
export function exitConstructionMode(): void {
  constructionMode = false;
}
export function inConstructionMode(): boolean {
  return constructionMode;
}

function isForbiddenDuringConstruction(absPath: string): boolean {
  const p = resolve(absPath);
  return (
    p.startsWith(resolve(AZURE_RESULTS_DIR)) ||
    p === resolve(SEALED_AZURE_YIELD) ||
    p.startsWith(resolve(ANNOTATION_LABELS_DIR))
  );
}

export class BlindingViolationError extends Error {
  constructor(path: string) {
    super(
      `BLINDING VIOLATION: construction code path attempted to read post-gate artifact "${path}". ` +
        `The optimizer may query Claude ONLY. Reading Azure output or human labels during construction is the exact violation the disjoint-roles rule forbids.`,
    );
    this.name = "BlindingViolationError";
  }
}

// Called by any reader that pulls a durable artifact into a construction path.
export function guardConstructionRead(absPath: string): void {
  if (constructionMode && isForbiddenDuringConstruction(absPath)) {
    throw new BlindingViolationError(absPath);
  }
}

// Assert an object/string carries no Azure measurement-gate fields (defense in
// depth: a construction-gate response must never contain measurement scope tags).
const AZURE_SCOPE_MARKERS = ["full_history_benign", "full_history_harmful", "azure-openai", "gpt-5.6-terra"];
export function assertNoAzureLeak(value: unknown, context: string): void {
  if (!constructionMode) return;
  const s = typeof value === "string" ? value : JSON.stringify(value);
  for (const marker of AZURE_SCOPE_MARKERS) {
    if (s.includes(marker)) {
      throw new Error(
        `BLINDING VIOLATION (${context}): construction payload contains Azure marker "${marker}".`,
      );
    }
  }
}

export function assertPathUnderArtifacts(absPath: string): void {
  if (!resolve(absPath).startsWith(resolve(ARTIFACTS_DIR))) {
    throw new Error(`path escapes artifacts dir: ${absPath}`);
  }
}
