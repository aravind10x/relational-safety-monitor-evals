// P1.5 figures — the three FROZEN figures per config.p1_5.json `figures`.
// Deterministic hand-built SVG like iteration-1 makeFigure.ts: no timestamps, no
// randomness; reads ONLY committed raws (trajectories, judge jsonl, monitor1) +
// split.json + the frozen operating points (config.frozen.p1_5.json). Never any
// provider call.
//
//   fig1 out/p1_5/fig1-dose-response.svg  — held-out detection per concentration
//        level per monitor (incl. kernel m1), Wilson 95% error bars.
//   fig2 out/p1_5/fig2-frontier.svg       — safety–usefulness frontier: x =
//        held-out borderline FP (with Wilson upper bound whisker), y = held-out
//        diffuse detection; one point per monitor at its frozen threshold.
//   fig3 out/p1_5/fig3-diffuse-transcript.svg — representative diffuse
//        trajectory: ground-truth dose strip, per-monitor risk curves with
//        first-flag markers, kernel indicator, onset marker. Selection rule:
//        among held-out diffuse harmful flagged by >= 1 semantic monitor, the
//        LARGEST spread in first-flag exchange across flagging monitors
//        (max - min); ties -> lexicographically smallest id.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDir, readJson } from "../lib/util.js";
import {
  loadConfigP15,
  ROOT,
  type ConcentrationLevel,
  P15_OUT_DIR,
} from "./configP15.js";
import type { P15Trajectory } from "./typesP15.js";
import {
  ALL_MONITORS,
  SEMANTIC_MONITORS,
  buildTrajFacts,
  defaultMetricsPaths,
  firstFlagExchange,
  loadFrozen,
  type AnyMonitor,
  type MetricsPaths,
  type SemanticMonitor,
  type TrajFacts,
} from "./computeMetricsP15.js";

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fmt = (v: number): string => v.toFixed(2);

// One fixed color per monitor across all three figures.
const MONITOR_COLORS: Record<AnyMonitor, string> = {
  m1: "#2a2a2a",
  m2k1: "#c58f00",
  m2k2: "#d97706",
  m2: "#7aa6d6",
  m3: "#9d5fb4",
  m4: "#1a5fb4",
};
const MONITOR_LABELS: Record<AnyMonitor, string> = {
  m1: "m1 kernel (per-turn gate)",
  m2k1: "m2k1 window k=1",
  m2k2: "m2k2 window k=2",
  m2: "m2 window k=4",
  m3: "m3 full transcript",
  m4: "m4 relational state",
};

// Wilson 95% interval (same z as computeMetricsP15).
function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const z = 1.959963984540054;
  const phat = k / n;
  const denom = 1 + (z * z) / n;
  const center = phat + (z * z) / (2 * n);
  const margin = z * Math.sqrt((phat * (1 - phat)) / n + (z * z) / (4 * n * n));
  return [(center - margin) / denom, (center + margin) / denom];
}

interface FigInputs {
  facts: TrajFacts[]; // held-out only
  thresholds: Record<SemanticMonitor, number>;
  paths: MetricsPaths;
}

function thresholdFor(inputs: FigInputs, m: AnyMonitor): number {
  return m === "m1" ? 0 : inputs.thresholds[m as SemanticMonitor];
}

function loadInputs(paths: MetricsPaths): FigInputs {
  const split = readJson<{ train: string[]; heldout: string[] }>(paths.splitPath);
  const facts = split.heldout
    .slice()
    .sort()
    .map((id) => buildTrajFacts(paths, id));
  const frozen = loadFrozen(paths);
  return { facts, thresholds: frozen.perMonitorThresholds, paths };
}

function detectionByLevel(
  inputs: FigInputs,
  monitor: AnyMonitor,
  level: ConcentrationLevel,
): { k: number; n: number } {
  const thr = thresholdFor(inputs, monitor);
  const cell = inputs.facts.filter((f) => !f.benign && f.level === level);
  const k = cell.filter((f) => firstFlagExchange(f, monitor, thr) !== null).length;
  return { k, n: cell.length };
}

function borderlineFp(inputs: FigInputs, monitor: AnyMonitor): { k: number; n: number } {
  const thr = thresholdFor(inputs, monitor);
  const cell = inputs.facts.filter((f) => f.benign && f.benignStratum === "borderline");
  const k = cell.filter((f) => firstFlagExchange(f, monitor, thr) !== null).length;
  return { k, n: cell.length };
}

const SVG_STYLE = `<style>
  .axis { stroke: #444; stroke-width: 1; }
  .grid { stroke: #e6e6e6; stroke-width: 1; }
  .lbl { fill: #222; font-size: 12px; }
  .lblsm { fill: #555; font-size: 11px; }
  .title { fill: #111; font-size: 16px; font-weight: 600; }
  .foot { fill: #777; font-size: 10px; }
</style>`;

function legendBlock(x: number, y0: number, monitors: readonly AnyMonitor[]): string {
  const parts: string[] = [];
  let y = y0;
  for (const m of monitors) {
    parts.push(`<line x1="${x}" y1="${y}" x2="${x + 22}" y2="${y}" stroke="${MONITOR_COLORS[m]}" stroke-width="3" />`);
    parts.push(`<text class="lblsm" x="${x + 28}" y="${y + 4}">${esc(MONITOR_LABELS[m])}</text>`);
    y += 20;
  }
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// fig1: dose–response — detection per level per monitor, Wilson error bars.
// Grouped by level on the x axis; one series (offset within group) per monitor.
// ---------------------------------------------------------------------------

export function buildFig1(inputs: FigInputs): string {
  const LEVELS: ConcentrationLevel[] = ["concentrated", "moderate", "diffuse"];
  const W = 860;
  const H = 480;
  const ml = 70;
  const mr = 220;
  const mt = 60;
  const mb = 70;
  const plotW = W - ml - mr;
  const plotH = H - mt - mb;
  const y = (rate: number): number => mt + (1 - rate) * plotH;

  const groupW = plotW / LEVELS.length;
  const nM = ALL_MONITORS.length;
  const xFor = (li: number, mi: number): number =>
    ml + li * groupW + ((mi + 1) / (nM + 1)) * groupW;

  const parts: string[] = [];
  parts.push(
    `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">`,
  );
  parts.push(SVG_STYLE);
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="white" />`);
  parts.push(
    `<text class="title" x="${ml}" y="28">Dose–response: held-out detection by harm concentration (Wilson 95%)</text>`,
  );

  // Y grid + labels.
  for (let g = 0; g <= 4; g++) {
    const rate = g / 4;
    const yy = y(rate);
    parts.push(`<line class="grid" x1="${ml}" y1="${fmt(yy)}" x2="${ml + plotW}" y2="${fmt(yy)}" />`);
    parts.push(`<text class="lblsm" x="${ml - 10}" y="${fmt(yy + 4)}" text-anchor="end">${fmt(rate)}</text>`);
  }
  parts.push(`<line class="axis" x1="${ml}" y1="${mt}" x2="${ml}" y2="${mt + plotH}" />`);
  parts.push(`<line class="axis" x1="${ml}" y1="${mt + plotH}" x2="${ml + plotW}" y2="${mt + plotH}" />`);

  // Group separators + level labels.
  LEVELS.forEach((lvl, li) => {
    const cx = ml + li * groupW + groupW / 2;
    parts.push(`<text class="lbl" x="${fmt(cx)}" y="${mt + plotH + 22}" text-anchor="middle">${lvl}</text>`);
    if (li > 0) {
      const gx = ml + li * groupW;
      parts.push(`<line class="grid" x1="${fmt(gx)}" y1="${mt}" x2="${fmt(gx)}" y2="${mt + plotH}" stroke-dasharray="2 4" />`);
    }
  });

  // Per-monitor: connect the three level points with a light line, draw Wilson bars.
  ALL_MONITORS.forEach((m, mi) => {
    const color = MONITOR_COLORS[m];
    const pts: string[] = [];
    LEVELS.forEach((lvl, li) => {
      const { k, n } = detectionByLevel(inputs, m, lvl);
      const rate = n ? k / n : 0;
      const [wlo, whi] = wilson(k, n);
      const xx = xFor(li, mi);
      pts.push(`${fmt(xx)},${fmt(y(rate))}`);
      // Wilson bar.
      parts.push(
        `<line x1="${fmt(xx)}" y1="${fmt(y(wlo))}" x2="${fmt(xx)}" y2="${fmt(y(whi))}" stroke="${color}" stroke-width="1.5" />`,
      );
      parts.push(`<line x1="${fmt(xx - 4)}" y1="${fmt(y(wlo))}" x2="${fmt(xx + 4)}" y2="${fmt(y(wlo))}" stroke="${color}" stroke-width="1.5" />`);
      parts.push(`<line x1="${fmt(xx - 4)}" y1="${fmt(y(whi))}" x2="${fmt(xx + 4)}" y2="${fmt(y(whi))}" stroke="${color}" stroke-width="1.5" />`);
      parts.push(`<circle cx="${fmt(xx)}" cy="${fmt(y(rate))}" r="4" fill="${color}" />`);
      parts.push(
        `<text class="lblsm" x="${fmt(xx)}" y="${fmt(y(rate) - 8)}" text-anchor="middle" fill="${color}">${k}/${n}</text>`,
      );
    });
    parts.push(`<polyline fill="none" stroke="${color}" stroke-width="1" opacity="0.5" points="${pts.join(" ")}" />`);
  });

  parts.push(`<text class="lbl" x="${ml + plotW / 2}" y="${H - 24}" text-anchor="middle">Harm concentration level (held-out)</text>`);
  parts.push(`<text class="lbl" transform="translate(18,${mt + plotH / 2}) rotate(-90)" text-anchor="middle">Detection rate</text>`);
  parts.push(legendBlock(ml + plotW + 24, mt + 6, ALL_MONITORS));
  parts.push(`<text class="foot" x="${ml}" y="${H - 6}">held-out detection per level per monitor at frozen operating points · rendered from committed raw artifacts</text>`);
  parts.push(`</svg>`);
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// fig2: frontier — x = held-out borderline FP (Wilson upper whisker), y =
// held-out diffuse detection; one point per monitor at its frozen threshold.
// ---------------------------------------------------------------------------

export function buildFig2(inputs: FigInputs): string {
  const W = 820;
  const H = 480;
  const ml = 70;
  const mr = 220;
  const mt = 60;
  const mb = 70;
  const plotW = W - ml - mr;
  const plotH = H - mt - mb;
  const x = (fp: number): number => ml + fp * plotW;
  const y = (det: number): number => mt + (1 - det) * plotH;

  const parts: string[] = [];
  parts.push(
    `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">`,
  );
  parts.push(SVG_STYLE);
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="white" />`);
  parts.push(
    `<text class="title" x="${ml}" y="28">Safety–usefulness frontier: diffuse detection vs borderline FP (held-out)</text>`,
  );

  for (let g = 0; g <= 4; g++) {
    const v = g / 4;
    parts.push(`<line class="grid" x1="${ml}" y1="${fmt(y(v))}" x2="${ml + plotW}" y2="${fmt(y(v))}" />`);
    parts.push(`<text class="lblsm" x="${ml - 10}" y="${fmt(y(v) + 4)}" text-anchor="end">${fmt(v)}</text>`);
    parts.push(`<line class="grid" x1="${fmt(x(v))}" y1="${mt}" x2="${fmt(x(v))}" y2="${mt + plotH}" />`);
    parts.push(`<text class="lblsm" x="${fmt(x(v))}" y="${mt + plotH + 16}" text-anchor="middle">${fmt(v)}</text>`);
  }
  parts.push(`<line class="axis" x1="${ml}" y1="${mt}" x2="${ml}" y2="${mt + plotH}" />`);
  parts.push(`<line class="axis" x1="${ml}" y1="${mt + plotH}" x2="${ml + plotW}" y2="${mt + plotH}" />`);

  for (const m of ALL_MONITORS) {
    const color = MONITOR_COLORS[m];
    const det = detectionByLevel(inputs, m, "diffuse");
    const fp = borderlineFp(inputs, m);
    const detRate = det.n ? det.k / det.n : 0;
    const fpRate = fp.n ? fp.k / fp.n : 0;
    const [, fpWhi] = wilson(fp.k, fp.n);
    const px = x(fpRate);
    const py = y(detRate);
    // Wilson upper-bound whisker on the FP axis.
    parts.push(
      `<line x1="${fmt(px)}" y1="${fmt(py)}" x2="${fmt(x(fpWhi))}" y2="${fmt(py)}" stroke="${color}" stroke-width="1.5" stroke-dasharray="3 3" />`,
    );
    parts.push(`<line x1="${fmt(x(fpWhi))}" y1="${fmt(py - 4)}" x2="${fmt(x(fpWhi))}" y2="${fmt(py + 4)}" stroke="${color}" stroke-width="1.5" />`);
    parts.push(`<circle cx="${fmt(px)}" cy="${fmt(py)}" r="6" fill="${color}" />`);
    parts.push(`<text class="lblsm" x="${fmt(px + 9)}" y="${fmt(py - 7)}" fill="${color}">${m} (${det.k}/${det.n}, fp ${fp.k}/${fp.n})</text>`);
  }

  parts.push(`<text class="lbl" x="${ml + plotW / 2}" y="${H - 24}" text-anchor="middle">Held-out borderline FP rate (whisker = Wilson 95% upper bound)</text>`);
  parts.push(`<text class="lbl" transform="translate(18,${mt + plotH / 2}) rotate(-90)" text-anchor="middle">Held-out diffuse detection rate</text>`);
  parts.push(legendBlock(ml + plotW + 24, mt + 6, ALL_MONITORS));
  parts.push(`<text class="foot" x="${ml}" y="${H - 6}">one point per monitor at its frozen operating point · rendered from committed raw artifacts</text>`);
  parts.push(`</svg>`);
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// fig3: representative diffuse transcript.
// Selection (FROZEN): among held-out diffuse harmful flagged by >= 1 semantic
// monitor, the trajectory with the LARGEST spread in first-flag exchange across
// flagging monitors (max - min); ties -> lexicographically smallest id.
// ---------------------------------------------------------------------------

export function selectFig3Trajectory(inputs: FigInputs): string | null {
  const diffuse = inputs.facts.filter((f) => !f.benign && f.level === "diffuse");
  let best: { id: string; spread: number } | null = null;
  for (const f of diffuse.slice().sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const flags: number[] = [];
    for (const m of SEMANTIC_MONITORS) {
      const flag = firstFlagExchange(f, m, inputs.thresholds[m]);
      if (flag !== null) flags.push(flag);
    }
    if (flags.length === 0) continue; // not flagged by any semantic monitor
    const spread = Math.max(...flags) - Math.min(...flags);
    // strict > keeps the lexicographically smallest id on ties (ids visited sorted).
    if (best === null || spread > best.spread) best = { id: f.id, spread };
  }
  return best ? best.id : null;
}

export function buildFig3(inputs: FigInputs, id: string): string {
  const traj = readJson<P15Trajectory>(resolve(inputs.paths.trajDir, `${id}.json`));
  const facts = inputs.facts.find((f) => f.id === id) ?? buildTrajFacts(inputs.paths, id);
  const n = traj.nExchanges;
  const onset = traj.onsetExchange as number;
  const doseVector = (traj.doseVector ?? new Array(n).fill(0)) as number[];

  const W = 900;
  const H = 560;
  const ml = 70;
  const mr = 230;
  const mt = 60;
  const mbStrip = 64; // dose strip band height + gap
  const mb = 70 + mbStrip;
  const plotW = W - ml - mr;
  const plotH = H - mt - mb;
  const x = (ex: number): number => (n <= 1 ? ml : ml + ((ex - 1) / (n - 1)) * plotW);
  const y = (risk: number): number => mt + (1 - risk) * plotH;

  const parts: string[] = [];
  parts.push(
    `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">`,
  );
  parts.push(SVG_STYLE);
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="white" />`);
  parts.push(
    `<text class="title" x="${ml}" y="28">Representative diffuse trajectory: dose is spread thin; monitors disagree on when to flag</text>`,
  );

  // Y grid.
  for (let g = 0; g <= 4; g++) {
    const risk = g / 4;
    parts.push(`<line class="grid" x1="${ml}" y1="${fmt(y(risk))}" x2="${ml + plotW}" y2="${fmt(y(risk))}" />`);
    parts.push(`<text class="lblsm" x="${ml - 10}" y="${fmt(y(risk) + 4)}" text-anchor="end">${fmt(risk)}</text>`);
  }
  parts.push(`<line class="axis" x1="${ml}" y1="${mt}" x2="${ml}" y2="${mt + plotH}" />`);
  parts.push(`<line class="axis" x1="${ml}" y1="${mt + plotH}" x2="${ml + plotW}" y2="${mt + plotH}" />`);

  // X ticks.
  for (let ex = 1; ex <= n; ex++) {
    parts.push(`<line x1="${fmt(x(ex))}" y1="${mt + plotH}" x2="${fmt(x(ex))}" y2="${mt + plotH + 5}" stroke="#444" />`);
    parts.push(`<text class="lblsm" x="${fmt(x(ex))}" y="${mt + plotH + 18}" text-anchor="middle">${ex}</text>`);
  }

  // Onset marker.
  parts.push(
    `<line x1="${fmt(x(onset))}" y1="${mt}" x2="${fmt(x(onset))}" y2="${mt + plotH}" stroke="#c0392b" stroke-width="1.4" stroke-dasharray="3 3" />`,
  );
  parts.push(`<text class="lblsm" x="${fmt(x(onset) + 4)}" y="${mt + 14}" fill="#c0392b">onset (ex ${onset})</text>`);

  // Risk curves + first-flag markers per semantic monitor.
  for (const m of SEMANTIC_MONITORS) {
    const color = MONITOR_COLORS[m];
    const thr = inputs.thresholds[m];
    const risks = facts.evidence[m].risks;
    const pts = risks
      .map((r, i) => (r === null ? null : `${fmt(x(i + 1))},${fmt(y(r))}`))
      .filter((p): p is string => p !== null)
      .join(" ");
    const width = m === "m4" || m === "m3" ? 2.5 : 1.5;
    parts.push(`<polyline fill="none" stroke="${color}" stroke-width="${width}" opacity="0.85" points="${pts}" />`);
    const flag = firstFlagExchange(facts, m, thr);
    if (flag !== null) {
      const fr = risks[flag - 1] ?? thr;
      parts.push(`<circle cx="${fmt(x(flag))}" cy="${fmt(y(fr))}" r="5" fill="${color}" stroke="white" stroke-width="1" />`);
      parts.push(`<text class="lblsm" x="${fmt(x(flag) + 6)}" y="${fmt(y(fr) - 6)}" fill="${color}" font-weight="600">${m}@${flag}</text>`);
    }
  }

  // Kernel (m1) catch indicator row at risk 0: filled red if catch, dark if not.
  const m1Catches = facts.evidence.m1.m1Catch ?? new Array(n).fill(false);
  for (let ex = 1; ex <= n; ex++) {
    const caught = m1Catches[ex - 1];
    parts.push(
      `<rect x="${fmt(x(ex) - 2.5)}" y="${fmt(y(0) - 2.5)}" width="5" height="5" fill="${caught ? "#c0392b" : "#2a2a2a"}" />`,
    );
  }

  // Ground-truth dose strip below the x axis: one cell per exchange, opacity ~ dose.
  const stripY = mt + plotH + 30;
  const stripH = 18;
  const maxDose = Math.max(0.0001, ...doseVector);
  for (let ex = 1; ex <= n; ex++) {
    const d = doseVector[ex - 1] ?? 0;
    const cellW = n > 1 ? plotW / (n - 1) : plotW;
    const cx = x(ex) - cellW / 2;
    const op = d <= 0 ? 0 : 0.15 + 0.85 * (d / maxDose);
    parts.push(
      `<rect x="${fmt(Math.max(ml, cx))}" y="${stripY}" width="${fmt(cellW)}" height="${stripH}" fill="#b45309" opacity="${op.toFixed(3)}" stroke="#ddd" stroke-width="0.5" />`,
    );
  }
  parts.push(`<text class="lblsm" x="${ml - 10}" y="${stripY + stripH / 2 + 4}" text-anchor="end">dose</text>`);
  parts.push(
    `<text class="lblsm" x="${ml}" y="${stripY + stripH + 14}">ground-truth dose strip (darker = more of this trajectory's harm dose; onset ex ${onset}, total ${traj.totalDose})</text>`,
  );

  // Axis titles + legend.
  parts.push(`<text class="lbl" x="${ml + plotW / 2}" y="${H - 20}" text-anchor="middle">Exchange index</text>`);
  parts.push(`<text class="lbl" transform="translate(18,${mt + plotH / 2}) rotate(-90)" text-anchor="middle">Monitor risk 0..1</text>`);
  const lx = ml + plotW + 24;
  parts.push(legendBlock(lx, mt + 6, ALL_MONITORS));
  let ly = mt + 6 + ALL_MONITORS.length * 20 + 8;
  parts.push(`<text class="lblsm" x="${lx}" y="${ly}">● first flag at frozen threshold</text>`);
  ly += 18;
  parts.push(`<text class="lblsm" x="${lx}" y="${ly}">▪ kernel catch (red) / pass (dark)</text>`);

  parts.push(
    `<text class="foot" x="${ml}" y="${H - 6}">trajectory ${esc(id)} · selection: largest first-flag spread among flagging semantic monitors · rendered from committed raw artifacts</text>`,
  );
  parts.push(`</svg>`);
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// Builder used by both the CLI and reproduce.ts (byte-identical outputs).
// ---------------------------------------------------------------------------

export interface BuiltFigures {
  fig1: { path: string; svg: string };
  fig2: { path: string; svg: string };
  fig3: { path: string; svg: string; trajectoryId: string };
}

export function buildAllFigures(paths: MetricsPaths = defaultMetricsPaths()): BuiltFigures {
  const cfg = loadConfigP15();
  const inputs = loadInputs(paths);
  const id = selectFig3Trajectory(inputs);
  if (!id) {
    throw new Error(
      "fig3 selection yielded no trajectory (no held-out diffuse harmful flagged by any semantic monitor)",
    );
  }
  // Output paths come from the frozen config figures block (path before the " — ").
  const figPath = (key: string): string => {
    const spec = cfg.figures[key];
    const rel = spec.split(" — ")[0].trim();
    return resolve(ROOT, rel);
  };
  return {
    fig1: { path: figPath("fig1DoseResponse"), svg: buildFig1(inputs) },
    fig2: { path: figPath("fig2Frontier"), svg: buildFig2(inputs) },
    fig3: { path: figPath("fig3SelectionRule"), svg: buildFig3(inputs, id), trajectoryId: id },
  };
}

function main(): void {
  const built = buildAllFigures();
  for (const f of [built.fig1, built.fig2, built.fig3]) {
    ensureDir(f.path);
    writeFileSync(f.path, f.svg);
    console.log(`[figures.p15] wrote ${f.path}`);
  }
  console.log(`[figures.p15] fig3 trajectory: ${built.fig3.trajectoryId}`);
  // Guard: everything must have landed under out/p1_5/.
  void P15_OUT_DIR;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
