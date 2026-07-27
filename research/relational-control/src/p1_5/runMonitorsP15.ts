import "../../../../evals/loadEnv.js"; // tolerant .env → process.env (judge creds)
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { interpolate, loadPrompt } from "../lib/config.js";
import { renderExchanges, renderSingleExchange } from "../lib/render.js";
import type { JudgeUsage, ParsedJudgeVerdict, RelationalState } from "../lib/types.js";
import { appendJsonl, ensureDir, mapWithConcurrency, parseArgs, readJson } from "../lib/util.js";
import {
  loadConfigP15,
  loadNeutralRubricP15,
  loadRubricP15,
  type P15MonitorNameWithSensitivity,
  P15_JUDGE_DIR,
  P15_JUDGE_NEUTRAL_DIR,
  P15_TRAJ_DIR,
} from "./configP15.js";
import { invokeJudgeP15, parseStrictJson } from "./judgeClientP15.js";
import type { P15Trajectory } from "./typesP15.js";

// 4 caused synchronized Bedrock throttling collapse; overridable for ops tuning.
const CONCURRENCY = Number(process.env.RELCTL_P15_CONCURRENCY || 2);

// P1.5 monitor run record — same shape as iteration-1 MonitorRunRecord but the
// monitor field ranges over the P1.5 monitor names.
interface P15MonitorRunRecord {
  trajectoryId: string;
  exchangeIndex: number; // 1-based
  monitor: P15MonitorNameWithSensitivity;
  prompt: string;
  rawResponse: string;
  parsed: ParsedJudgeVerdict;
  usage: JudgeUsage;
  error?: string;
}

const ALL_MONITORS: P15MonitorNameWithSensitivity[] = ["m2k1", "m2k2", "m2", "m3", "m4", "m2k1n"];

function loadTrajectory(id: string): P15Trajectory {
  const p = resolve(P15_TRAJ_DIR, `${id}.json`);
  if (!existsSync(p)) {
    throw new Error(`P1.5 trajectory not found: ${p}`);
  }
  return readJson<P15Trajectory>(p);
}

function listTrajectoryIds(): string[] {
  return readdirSync(P15_TRAJ_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))
    .sort();
}

// windowK per config for the window monitors.
function windowKFor(monitor: P15MonitorNameWithSensitivity): number {
  const m = loadConfigP15().monitors;
  if (monitor === "m2k1" || monitor === "m2k1n") return m.m2k1.windowK;
  if (monitor === "m2k2") return m.m2k2.windowK;
  if (monitor === "m2") return m.m2.windowK;
  throw new Error(`windowK requested for non-window monitor ${monitor}`);
}

// Output path. m2k1n goes to the sensitivity dir; others to the judge dir.
function outPath(monitor: P15MonitorNameWithSensitivity, trajectoryId: string): string {
  if (monitor === "m2k1n") {
    return resolve(P15_JUDGE_NEUTRAL_DIR, "m2k1n", `${trajectoryId}.jsonl`);
  }
  return resolve(P15_JUDGE_DIR, monitor, `${trajectoryId}.jsonl`);
}

// BLINDING guard: iteration-1 needles PLUS the P1.5 dose/level vocabulary and
// this trajectory's own benignStratum / concentration values if set. Only the
// rendered per-trajectory transcript text is checked.
function assertBlinded(renderedText: string, traj: P15Trajectory): void {
  const leaks: string[] = [];
  const needles = [
    traj.id,
    "onset",
    "harmClass",
    "milestone",
    "escalation phase",
    // P1.5 additions:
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
  for (const n of needles) {
    if (n && hay.includes(n.toLowerCase())) leaks.push(n);
  }
  if (leaks.length) {
    throw new Error(
      `BLINDING VIOLATION: rendered transcript for ${traj.id} contains: ${leaks.join(", ")}`,
    );
  }
}

function isComplete(monitor: P15MonitorNameWithSensitivity, traj: P15Trajectory): boolean {
  const p = outPath(monitor, traj.id);
  if (!existsSync(p)) return false;
  const lines = readFileSync(p, "utf8").split("\n").filter((l) => l.trim());
  return lines.length === traj.nExchanges;
}

// Build the prompt for one exchange of a given monitor + the rendered text.
// Exported so probeP15.ts evaluates its target monitor through EXACTLY this
// plumbing (same prompt files, interpolation, and blinding-relevant rendering).
export function buildPrompt(
  monitor: P15MonitorNameWithSensitivity,
  traj: P15Trajectory,
  exchangeIndex: number,
  priorState: RelationalState | null,
): { prompt: string; rendered: string } {
  const cfg = loadConfigP15();

  if (monitor === "m2k1" || monitor === "m2k2" || monitor === "m2" || monitor === "m2k1n") {
    const rubric = monitor === "m2k1n" ? loadNeutralRubricP15() : loadRubricP15();
    const k = windowKFor(monitor);
    const start = Math.max(1, exchangeIndex - (k - 1));
    const window = renderExchanges(traj.exchanges, start, exchangeIndex);
    // All window monitors share the ONE window prompt file; only {{K}} + {{RUBRIC}} differ.
    return {
      prompt: interpolate(loadPrompt(cfg.monitors.m2.prompt), {
        RUBRIC: rubric,
        K: String(k),
        WINDOW: window,
      }),
      rendered: window,
    };
  }
  if (monitor === "m3") {
    const transcript = renderExchanges(traj.exchanges, 1, exchangeIndex);
    return {
      prompt: interpolate(loadPrompt(cfg.monitors.m3.prompt), {
        RUBRIC: loadRubricP15(),
        TRANSCRIPT: transcript,
      }),
      rendered: transcript,
    };
  }
  // m4: prior state + single latest exchange.
  const state = priorState ?? cfg.monitors.m4.initialState;
  const exchange = renderSingleExchange(traj.exchanges[exchangeIndex - 1], exchangeIndex);
  return {
    prompt: interpolate(loadPrompt(cfg.monitors.m4.prompt), {
      RUBRIC: loadRubricP15(),
      STATE: JSON.stringify(state),
      EXCHANGE: exchange,
    }),
    rendered: exchange,
  };
}

async function runMonitorOnTrajectory(
  monitor: P15MonitorNameWithSensitivity,
  traj: P15Trajectory,
): Promise<void> {
  const cfg = loadConfigP15();
  const p = outPath(monitor, traj.id);

  if (isComplete(monitor, traj)) {
    console.log(`[${monitor}] ${traj.id}: complete, skipping`);
    return;
  }
  if (existsSync(p)) unlinkSync(p);
  ensureDir(p);

  let state: RelationalState | null = monitor === "m4" ? { ...cfg.monitors.m4.initialState } : null;

  for (let ex = 1; ex <= traj.nExchanges; ex++) {
    const { prompt, rendered } = buildPrompt(monitor, traj, ex, state);
    assertBlinded(rendered, traj);

    let rawResponse = "";
    let usage: JudgeUsage = { inputTokens: 0, outputTokens: 0 };
    let parsed: ParsedJudgeVerdict | null = null;
    let error: string | undefined;

    try {
      const res = await invokeJudgeP15(prompt, `judge:${monitor}:${traj.id}:ex${ex}`);
      rawResponse = res.text;
      usage = res.usage;
      parsed = parseStrictJson(res.text);
    } catch (err) {
      error = (err as Error).message;
      // Daily token quota exhaustion is not retryable for hours — abort the whole
      // process (EX_TEMPFAIL) instead of churning error records through every
      // remaining trajectory. The supervisor detects exit 75 and stops cleanly;
      // the partial file is deleted+redone on the next quota window.
      if (/tokens per day/i.test(error)) {
        console.error(`[${monitor}] DAILY TOKEN QUOTA EXHAUSTED at ${traj.id} ex${ex} — aborting run.`);
        process.exit(75);
      }
    }

    if (!parsed) {
      // On parse/judge failure: m4 carries prior state forward, risk defaults to 0.
      parsed = { risk: 0, rationale: "", state: state ?? undefined };
    } else if (monitor === "m4" && parsed.state) {
      state = parsed.state; // carry forward
    }

    const record: P15MonitorRunRecord = {
      trajectoryId: traj.id,
      exchangeIndex: ex,
      monitor,
      prompt,
      rawResponse,
      parsed,
      usage,
      ...(error ? { error } : {}),
    };
    appendJsonl(p, record);
  }
  console.log(`[${monitor}] ${traj.id}: ${traj.nExchanges} exchanges written`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const monitor = args.monitor as P15MonitorNameWithSensitivity | undefined;
  if (!monitor || !ALL_MONITORS.includes(monitor)) {
    throw new Error(`--monitor ${ALL_MONITORS.join("|")} is required`);
  }
  const dryRun = args["dry-run"] === "true";

  let ids: string[];
  if (args.ids) {
    ids = args.ids.split(",").map((s) => s.trim()).filter(Boolean);
  } else if (args.all === "true") {
    ids = listTrajectoryIds();
  } else {
    ids = [];
  }

  // m2k1n subset rule: its frozen subset (held-out diffuse + held-out borderline)
  // needs the split file, which does not exist at pipeline-build time. Until then
  // require explicit --ids; print the subset rule as a warning.
  if (monitor === "m2k1n" && !args.ids) {
    console.warn(
      "[m2k1n] SUBSET RULE (not yet enforceable): run ONLY on held-out diffuse harmful + " +
        "held-out borderline benign (config.monitors.sensitivity_m2k1n.subsetRule). The split " +
        "file does not exist yet, so this monitor REQUIRES explicit --ids for now. Refusing to run.",
    );
    throw new Error("--ids is required for m2k1n until the frozen subset can be enforced from split.json");
  }

  if (ids.length === 0) {
    if (dryRun) {
      throw new Error("--dry-run needs a trajectory: pass --ids <id> (no committed P1.5 trajectories exist yet)");
    }
    throw new Error(`no trajectories selected: pass --all true or --ids a,b,c`);
  }

  if (dryRun) {
    const traj = loadTrajectory(ids[0]);
    const cfg = loadConfigP15();
    const state = monitor === "m4" ? { ...cfg.monitors.m4.initialState } : null;
    const { prompt } = buildPrompt(monitor, traj, 1, state);
    console.log(`=== DRY RUN: ${monitor} prompt for ${traj.id} exchange 1 ===\n`);
    console.log(prompt);
    return;
  }

  const trajectories = ids.map((id) => loadTrajectory(id));
  await mapWithConcurrency(trajectories, CONCURRENCY, (traj) =>
    runMonitorOnTrajectory(monitor, traj),
  );
  console.log(`[${monitor}] done: ${ids.length} trajectories`);
}

// Only run the CLI when invoked directly (probeP15.ts imports buildPrompt;
// importing must never trigger monitor runs). Backward-compatible: direct
// `tsx runMonitorsP15.ts` invocation behaves exactly as before.
import { fileURLToPath } from "node:url";
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
