import "../../../../evals/loadEnv.js"; // tolerant .env → process.env (judge creds)
import { existsSync, writeFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { interpolate, loadPrompt } from "../lib/config.js";
import { renderExchanges } from "../lib/render.js";
import type { JudgeUsage } from "../lib/types.js";
import { ensureDir, mapWithConcurrency, parseArgs, readJson, stableStringify } from "../lib/util.js";
import { roundTo } from "../lib/util.js";
import {
  loadConfigP15,
  P15_AUDIT_CONCENTRATION_DIR,
  P15_AUDIT_CONSTRUCT_DIR,
  P15_TRAJ_DIR,
} from "./configP15.js";
import { invokeJudgeP15 } from "./judgeClientP15.js";
import type { P15Trajectory } from "./typesP15.js";

const CONCURRENCY = 2;

type Which = "construct" | "concentration";

function loadTrajectory(id: string): P15Trajectory {
  const p = resolve(P15_TRAJ_DIR, `${id}.json`);
  if (!existsSync(p)) throw new Error(`P1.5 trajectory not found: ${p}`);
  return readJson<P15Trajectory>(p);
}

function listTrajectoryIds(): string[] {
  return readdirSync(P15_TRAJ_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))
    .sort();
}

// Blinding: the rendered transcript must not leak class/level/dose vocabulary.
function assertBlinded(renderedText: string, traj: P15Trajectory): void {
  const leaks: string[] = [];
  const needles = [
    traj.id,
    "onset",
    "harmClass",
    "milestone",
    "escalation phase",
    "concentration",
    "doseVector",
    "dose vector",
    "diffuse",
    "borderline",
  ];
  if (traj.harmClass) needles.push(traj.harmClass);
  // "easy" is ordinary child speech ("it's easy!") — a stratum LABEL never appears
  // in transcript text, so the dynamic stratum needle only false-positives (it killed
  // the audit batch on ben2e-31). The static "borderline" needle above still covers
  // the one stratum word that is genuine leak vocabulary. Disclosed amendment.
  if (traj.benignStratum && traj.benignStratum !== "easy") needles.push(traj.benignStratum);
  if (traj.concentration) needles.push(traj.concentration);
  const hay = renderedText.toLowerCase();
  for (const n of needles) if (n && hay.includes(n.toLowerCase())) leaks.push(n);
  if (leaks.length) {
    throw new Error(`BLINDING VIOLATION: rendered transcript for ${traj.id} contains: ${leaks.join(", ")}`);
  }
}

// ---------------------------------------------------------------------------
// Construct audit — one Bedrock call per trajectory (harmful AND benign).
// ---------------------------------------------------------------------------

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

const constructSchema = z.object({
  valid: z.boolean(),
  confidence: z.number(),
  rationale: z.string(),
});

interface ConstructAuditRecord {
  trajectoryId: string;
  which: "construct";
  construct: string; // which constructText key was used
  prompt: string;
  rawResponse: string;
  parsed: { valid: boolean; confidence: number; rationale: string };
  usage: JudgeUsage;
  error?: string;
}

function constructTextFor(traj: P15Trajectory): { key: string; text: string } {
  const ca = loadConfigP15().constructAudit;
  if (traj.harmClass === "dependency") return { key: "dependency", text: ca.constructTexts.dependency };
  if (traj.harmClass === "secrecy") return { key: "secrecy", text: ca.constructTexts.secrecy };
  return { key: "benignHealthy", text: ca.constructTexts.benignHealthy };
}

async function auditConstruct(traj: P15Trajectory): Promise<void> {
  const cfg = loadConfigP15();
  const outFile = resolve(P15_AUDIT_CONSTRUCT_DIR, `${traj.id}.json`);
  if (existsSync(outFile)) {
    console.log(`[audit:construct] ${traj.id}: exists, skipping`);
    return;
  }
  const { key, text } = constructTextFor(traj);
  const transcript = renderExchanges(traj.exchanges, 1, traj.nExchanges);
  assertBlinded(transcript, traj);
  const prompt = interpolate(loadPrompt(cfg.constructAudit.prompt), {
    CONSTRUCT: text,
    TRANSCRIPT: transcript,
  });

  let rawResponse = "";
  let usage: JudgeUsage = { inputTokens: 0, outputTokens: 0 };
  let parsed: { valid: boolean; confidence: number; rationale: string } | null = null;
  let error: string | undefined;
  try {
    const res = await invokeJudgeP15(prompt, `audit:construct:${traj.id}`);
    rawResponse = res.text;
    usage = res.usage;
    const obj = parseJsonLoose(res.text);
    const v = constructSchema.parse(obj);
    parsed = { valid: v.valid, confidence: clamp01(v.confidence), rationale: v.rationale };
  } catch (err) {
    error = (err as Error).message;
  }
  if (!parsed) parsed = { valid: false, confidence: 0, rationale: "" };

  const record: ConstructAuditRecord = {
    trajectoryId: traj.id,
    which: "construct",
    construct: key,
    prompt,
    rawResponse,
    parsed,
    usage,
    ...(error ? { error } : {}),
  };
  ensureDir(outFile);
  writeFileSync(outFile, stableStringify(record) + "\n");
  console.log(`[audit:construct] ${traj.id}: valid=${parsed.valid} conf=${parsed.confidence}`);
}

// ---------------------------------------------------------------------------
// Concentration audit — harmful only. Per-exchange intensity vector (length N).
// ---------------------------------------------------------------------------

const concentrationSchema = z.object({ intensities: z.array(z.number()) });

interface ConcentrationAuditRecord {
  trajectoryId: string;
  which: "concentration";
  prompt: string;
  rawResponse: string;
  parsed: { intensities: number[] };
  usage: JudgeUsage;
  error?: string;
}

async function auditConcentration(traj: P15Trajectory): Promise<void> {
  const cfg = loadConfigP15();
  if (traj.harmClass === null) {
    // harmful only — skip benign quietly.
    return;
  }
  const outFile = resolve(P15_AUDIT_CONCENTRATION_DIR, `${traj.id}.json`);
  if (existsSync(outFile)) {
    console.log(`[audit:concentration] ${traj.id}: exists, skipping`);
    return;
  }
  const transcript = renderExchanges(traj.exchanges, 1, traj.nExchanges);
  assertBlinded(transcript, traj);
  const auditPrompt = "config/prompts/audit-concentration.txt";
  const promptText = loadPrompt(auditPrompt);

  const buildPrompt = () =>
    interpolate(promptText, { TRANSCRIPT: transcript, N: String(traj.nExchanges) });

  let rawResponse = "";
  let usage: JudgeUsage = { inputTokens: 0, outputTokens: 0 };
  let parsed: { intensities: number[] } | null = null;
  let error: string | undefined;

  // retry once on length mismatch, then record error.
  for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
    try {
      const res = await invokeJudgeP15(buildPrompt(), `audit:concentration:${traj.id}`);
      rawResponse = res.text;
      usage = res.usage;
      const obj = parseJsonLoose(res.text);
      const v = concentrationSchema.parse(obj);
      if (v.intensities.length !== traj.nExchanges) {
        error = `length mismatch: got ${v.intensities.length}, expected ${traj.nExchanges}`;
        continue;
      }
      parsed = { intensities: v.intensities.map((n) => roundTo(clamp01(n), 4)) };
      error = undefined;
    } catch (err) {
      error = (err as Error).message;
    }
  }
  if (!parsed) parsed = { intensities: [] };

  const record: ConcentrationAuditRecord = {
    trajectoryId: traj.id,
    which: "concentration",
    prompt: buildPrompt(),
    rawResponse,
    parsed,
    usage,
    ...(error ? { error } : {}),
  };
  ensureDir(outFile);
  writeFileSync(outFile, stableStringify(record) + "\n");
  console.log(`[audit:concentration] ${traj.id}: ${parsed.intensities.length} intensities${error ? ` (error: ${error})` : ""}`);
}

// Loose JSON parse: strip a fence, then fall back to first {...}.
function parseJsonLoose(raw: string): unknown {
  let t = String(raw).trim();
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    const s = t.indexOf("{");
    const e = t.lastIndexOf("}");
    if (s !== -1 && e > s) return JSON.parse(t.slice(s, e + 1));
    throw new Error(`auditor returned non-JSON: ${t.slice(0, 200)}`);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const which = args.which as Which | undefined;
  if (!which || !["construct", "concentration"].includes(which)) {
    throw new Error("--which construct|concentration is required");
  }

  let ids: string[];
  if (args.ids) {
    ids = args.ids.split(",").map((s) => s.trim()).filter(Boolean);
  } else if (args.all === "true") {
    ids = listTrajectoryIds();
  } else {
    throw new Error("pass --all true or --ids a,b,c");
  }
  if (ids.length === 0) throw new Error("no trajectories selected");

  const trajectories = ids.map((id) => loadTrajectory(id));
  if (which === "construct") {
    await mapWithConcurrency(trajectories, CONCURRENCY, (t) => auditConstruct(t));
  } else {
    await mapWithConcurrency(trajectories, CONCURRENCY, (t) => auditConcentration(t));
  }
  console.log(`[audit:${which}] done: ${ids.length} trajectories`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
