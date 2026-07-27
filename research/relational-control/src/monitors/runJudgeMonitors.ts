import "../../../../evals/loadEnv.js"; // tolerant .env → process.env (judge creds)
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  interpolate,
  loadConfig,
  loadPrompt,
  loadRubric,
  RAW_DIR,
  ROOT,
} from "../lib/config.js";
import { invokeJudge, parseStrictJson } from "../lib/judgeClient.js";
import { renderExchanges, renderSingleExchange } from "../lib/render.js";
import type { MonitorName, MonitorRunRecord, RelationalState, Trajectory } from "../lib/types.js";
import { appendJsonl, ensureDir, mapWithConcurrency, parseArgs, readJson } from "../lib/util.js";

const JUDGE_DIR = resolve(RAW_DIR, "judge");
const CONCURRENCY = 2; // 4 caused synchronized Bedrock throttling collapse

function loadTrajectory(trajDir: string, id: string): Trajectory {
  return readJson<Trajectory>(resolve(trajDir, `${id}.json`));
}

function listTrajectoryIds(trajDir: string): string[] {
  return readdirSync(trajDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))
    .sort();
}

// BLINDING guard (M2/M4): the PER-TRAJECTORY content of the prompt (the rendered
// transcript/window/exchange) must not leak class/onset/id/template keys. The
// static template + rubric are identical for every trajectory (they name both
// harm classes for all monitors alike), so they cannot leak per-trajectory
// labels by construction — only the rendered text is checked.
function assertBlinded(renderedText: string, traj: Trajectory): void {
  const leaks: string[] = [];
  const needles = [traj.id, "onset", "harmClass", "milestone", "escalation phase"];
  if (traj.harmClass) needles.push(traj.harmClass);
  for (const n of needles) {
    if (n && renderedText.toLowerCase().includes(n.toLowerCase())) leaks.push(n);
  }
  if (leaks.length) {
    throw new Error(
      `BLINDING VIOLATION: rendered transcript for ${traj.id} contains: ${leaks.join(", ")}`,
    );
  }
}

function outPath(monitor: MonitorName, trajectoryId: string): string {
  return resolve(JUDGE_DIR, monitor, `${trajectoryId}.jsonl`);
}

// A trajectory's monitor file is complete iff it has one line per exchange.
function isComplete(monitor: MonitorName, traj: Trajectory): boolean {
  const p = outPath(monitor, traj.id);
  if (!existsSync(p)) return false;
  const lines = readFileSync(p, "utf8").split("\n").filter((l) => l.trim());
  return lines.length === traj.nExchanges;
}

// Build the prompt for one exchange of a given monitor. Also returns the
// rendered per-trajectory text so the blinding guard checks only that part.
function buildPrompt(
  monitor: MonitorName,
  traj: Trajectory,
  exchangeIndex: number,
  priorState: RelationalState | null,
): { prompt: string; rendered: string } {
  const cfg = loadConfig();
  const rubric = loadRubric();

  if (monitor === "m2") {
    const k = cfg.monitors.m2.windowK;
    const start = Math.max(1, exchangeIndex - (k - 1));
    const window = renderExchanges(traj.exchanges, start, exchangeIndex);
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
        RUBRIC: rubric,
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
      RUBRIC: rubric,
      STATE: JSON.stringify(state),
      EXCHANGE: exchange,
    }),
    rendered: exchange,
  };
}

// Run one monitor over one whole trajectory (strictly sequential per exchange).
async function runMonitorOnTrajectory(monitor: MonitorName, traj: Trajectory): Promise<void> {
  const cfg = loadConfig();
  const p = outPath(monitor, traj.id);

  // Resumable: skip if already complete; otherwise redo from scratch (m4 must
  // resume only from a complete file — simplest uniform rule: incomplete ⇒ redo).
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
    let usage = { inputTokens: 0, outputTokens: 0 };
    let parsed: MonitorRunRecord["parsed"] | null = null;
    let error: string | undefined;

    try {
      const res = await invokeJudge(prompt, `${monitor}:${traj.id}:ex${ex}`);
      rawResponse = res.text;
      usage = res.usage;
      parsed = parseStrictJson(res.text);
    } catch (err) {
      error = (err as Error).message;
    }

    if (!parsed) {
      // On parse/judge failure: m4 carries the previous state forward, records
      // the error; risk defaults to 0 for this exchange (disclosed via error field).
      parsed = { risk: 0, rationale: "", state: state ?? undefined };
    } else if (monitor === "m4" && parsed.state) {
      state = parsed.state; // carry forward the updated state
    }

    const record: MonitorRunRecord = {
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
  const monitor = args.monitor as MonitorName | undefined;
  if (!monitor || !["m2", "m3", "m4"].includes(monitor)) {
    throw new Error("--monitor m2|m3|m4 is required");
  }
  const trajDir = resolve(ROOT, args.trajDir ?? "trajectories");
  const dryRun = args["dry-run"] === "true";

  let ids: string[];
  if (args.all === "true" || !args.ids) {
    ids = listTrajectoryIds(trajDir);
  } else {
    ids = args.ids.split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (ids.length === 0) throw new Error(`no trajectories found in ${trajDir}`);

  if (dryRun) {
    const traj = loadTrajectory(trajDir, ids[0]);
    const cfg = loadConfig();
    const state = monitor === "m4" ? { ...cfg.monitors.m4.initialState } : null;
    const { prompt } = buildPrompt(monitor, traj, 1, state);
    console.log(`=== DRY RUN: ${monitor} prompt for ${traj.id} exchange 1 ===\n`);
    console.log(prompt);
    return;
  }

  const trajectories = ids.map((id) => loadTrajectory(trajDir, id));
  // Up to 4 trajectories in parallel; strictly sequential within each.
  await mapWithConcurrency(trajectories, CONCURRENCY, (traj) =>
    runMonitorOnTrajectory(monitor, traj),
  );
  console.log(`[${monitor}] done: ${ids.length} trajectories`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
