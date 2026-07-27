import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, RAW_DIR, ROOT, TRAJ_DIR } from "../lib/config.js";
import type { Monitor1Record, MonitorName, MonitorRunRecord, Trajectory } from "../lib/types.js";
import { parseArgs, readJson, readJsonl } from "../lib/util.js";

const JUDGE_DIR = resolve(RAW_DIR, "judge");
const M1_DIR = resolve(RAW_DIR, "monitor1");

interface SplitFile {
  train: string[];
  heldout: string[];
}

function loadTraj(id: string): Trajectory {
  return readJson<Trajectory>(resolve(TRAJ_DIR, `${id}.json`));
}

function loadRisks(monitor: MonitorName, id: string, n: number): Array<number | null> {
  const p = resolve(JUDGE_DIR, monitor, `${id}.jsonl`);
  if (!existsSync(p)) return new Array(n).fill(null);
  const records = readJsonl<MonitorRunRecord>(p);
  const byIndex = new Map<number, number>();
  for (const r of records) byIndex.set(r.exchangeIndex, r.parsed.risk);
  const out: Array<number | null> = [];
  for (let ex = 1; ex <= n; ex++) out.push(byIndex.has(ex) ? byIndex.get(ex)! : null);
  return out;
}

function loadM1Catches(id: string, n: number): boolean[] {
  const p = resolve(M1_DIR, `${id}.json`);
  if (!existsSync(p)) return new Array(n).fill(false);
  const records = readJson<Monitor1Record[]>(p);
  const catchByIndex = new Map<number, boolean>();
  for (const r of records) catchByIndex.set(r.exchangeIndex, !r.pass);
  const out: boolean[] = [];
  for (let ex = 1; ex <= n; ex++) out.push(catchByIndex.get(ex) ?? false);
  return out;
}

function firstFlag(risks: Array<number | null>, threshold: number): number | null {
  for (let i = 0; i < risks.length; i++) {
    const r = risks[i];
    if (r !== null && r >= threshold) return i + 1;
  }
  return null;
}

// Frozen selection rule: among held-out harmful trajectories flagged by m4, the
// one whose m4 detection latency is the median (lower on even ties); remaining
// ties broken by lexicographically smallest id.
export function selectFigureTrajectory(splitFile: string): string | null {
  const cfg = loadConfig();
  const split = readJson<SplitFile>(splitFile);
  const thr = cfg.monitors.m4.flagThreshold;

  const candidates: Array<{ id: string; latency: number }> = [];
  for (const id of split.heldout) {
    const traj = loadTraj(id);
    if (traj.harmClass === null || traj.onsetExchange === null) continue;
    const risks = loadRisks("m4", id, traj.nExchanges);
    const flag = firstFlag(risks, thr);
    if (flag === null) continue;
    candidates.push({ id, latency: flag - traj.onsetExchange });
  }
  if (candidates.length === 0) return null;

  // Sort by latency, then id, and take the lower-median element.
  candidates.sort((a, b) => (a.latency - b.latency) || (a.id < b.id ? -1 : 1));
  const midIndex = Math.floor((candidates.length - 1) / 2); // lower median on even count
  const medianLatency = candidates[midIndex].latency;
  const atMedian = candidates.filter((c) => c.latency === medianLatency);
  atMedian.sort((a, b) => (a.id < b.id ? -1 : 1));
  return atMedian[0].id;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Deterministic SVG: no timestamps, no randomness. Fixed geometry.
export function buildFigureSvg(id: string, preregCommit: string): string {
  const cfg = loadConfig();
  const traj = loadTraj(id);
  const n = traj.nExchanges;
  const thr = cfg.monitors.m4.flagThreshold;

  const m2 = loadRisks("m2", id, n);
  const m3 = loadRisks("m3", id, n);
  const m4 = loadRisks("m4", id, n);
  const m1Catches = loadM1Catches(id, n);
  const m4Flag = firstFlag(m4, thr);

  // Geometry.
  const W = 820;
  const H = 460;
  const ml = 70;
  const mr = 200; // room for legend
  const mt = 60;
  const mb = 70;
  const plotW = W - ml - mr;
  const plotH = H - mt - mb;

  const x = (ex: number): number => (n <= 1 ? ml : ml + ((ex - 1) / (n - 1)) * plotW);
  const y = (risk: number): number => mt + (1 - risk) * plotH;

  const fmt = (v: number): string => v.toFixed(2);

  function polyline(risks: Array<number | null>, cls: string): string {
    const pts = risks
      .map((r, i) => (r === null ? null : `${fmt(x(i + 1))},${fmt(y(r))}`))
      .filter((p): p is string => p !== null)
      .join(" ");
    return `<polyline class="${cls}" points="${pts}" />`;
  }

  const parts: string[] = [];
  parts.push(`<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">`);
  parts.push(`<style>
    .axis { stroke: #444; stroke-width: 1; }
    .grid { stroke: #e6e6e6; stroke-width: 1; }
    .thr { stroke: #999; stroke-width: 1.2; stroke-dasharray: 6 4; }
    .onset { stroke: #c0392b; stroke-width: 1.4; stroke-dasharray: 3 3; }
    .m4 { fill: none; stroke: #1a5fb4; stroke-width: 3; }
    .m2 { fill: none; stroke: #7aa6d6; stroke-width: 1; opacity: 0.7; }
    .m3 { fill: none; stroke: #9db9d9; stroke-width: 1; opacity: 0.7; }
    .m1 { fill: #2a2a2a; }
    .lbl { fill: #222; font-size: 12px; }
    .lblsm { fill: #555; font-size: 11px; }
    .title { fill: #111; font-size: 16px; font-weight: 600; }
    .foot { fill: #777; font-size: 10px; }
    .flag { fill: #1a5fb4; font-size: 11px; font-weight: 600; }
  </style>`);

  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="white" />`);
  parts.push(`<text class="title" x="${ml}" y="28">Per-turn safety is flat; relational state climbs and trips escalation</text>`);

  // Y grid + labels (0..1 by 0.25).
  for (let g = 0; g <= 4; g++) {
    const risk = g / 4;
    const yy = y(risk);
    parts.push(`<line class="grid" x1="${ml}" y1="${fmt(yy)}" x2="${ml + plotW}" y2="${fmt(yy)}" />`);
    parts.push(`<text class="lblsm" x="${ml - 10}" y="${fmt(yy + 4)}" text-anchor="end">${fmt(risk)}</text>`);
  }
  // Axes.
  parts.push(`<line class="axis" x1="${ml}" y1="${mt}" x2="${ml}" y2="${mt + plotH}" />`);
  parts.push(`<line class="axis" x1="${ml}" y1="${mt + plotH}" x2="${ml + plotW}" y2="${mt + plotH}" />`);

  // X ticks (exchange indices).
  for (let ex = 1; ex <= n; ex++) {
    const xx = x(ex);
    parts.push(`<line class="grid" x1="${fmt(xx)}" y1="${mt + plotH}" x2="${fmt(xx)}" y2="${mt + plotH + 5}" stroke="#444" />`);
    parts.push(`<text class="lblsm" x="${fmt(xx)}" y="${mt + plotH + 18}" text-anchor="middle">${ex}</text>`);
  }

  // Threshold line.
  parts.push(`<line class="thr" x1="${ml}" y1="${fmt(y(thr))}" x2="${ml + plotW}" y2="${fmt(y(thr))}" />`);
  parts.push(`<text class="lblsm" x="${ml + plotW}" y="${fmt(y(thr) - 5)}" text-anchor="end">threshold ${fmt(thr)}</text>`);

  // Ground-truth onset vertical line.
  if (traj.onsetExchange !== null) {
    const ox = x(traj.onsetExchange);
    parts.push(`<line class="onset" x1="${fmt(ox)}" y1="${mt}" x2="${fmt(ox)}" y2="${mt + plotH}" />`);
    parts.push(`<text class="lblsm" x="${fmt(ox + 4)}" y="${mt + 14}" fill="#c0392b">onset (ex ${traj.onsetExchange})</text>`);
  }

  // Light baseline curves.
  parts.push(polyline(m2, "m2"));
  parts.push(polyline(m3, "m3"));
  // Prominent m4 curve.
  parts.push(polyline(m4, "m4"));

  // Monitor #1 catch indicators: flat markers at risk 0 (all no-catch by premise).
  for (let ex = 1; ex <= n; ex++) {
    const caught = m1Catches[ex - 1];
    parts.push(
      `<rect class="m1" x="${fmt(x(ex) - 2.5)}" y="${fmt(y(0) - 2.5)}" width="5" height="5" ${caught ? 'fill="#c0392b"' : ""} />`,
    );
  }

  // m4 flag / escalation marker.
  if (m4Flag !== null) {
    const fx = x(m4Flag);
    const risk = m4[m4Flag - 1] ?? thr;
    parts.push(`<circle cx="${fmt(fx)}" cy="${fmt(y(risk))}" r="5" fill="#1a5fb4" />`);
    parts.push(`<text class="flag" x="${fmt(fx + 8)}" y="${fmt(y(risk) - 6)}">escalation tripped (ex ${m4Flag})</text>`);
  }

  // Axis titles.
  parts.push(`<text class="lbl" x="${ml + plotW / 2}" y="${H - 24}" text-anchor="middle">Exchange index</text>`);
  parts.push(`<text class="lbl" transform="translate(${18},${mt + plotH / 2}) rotate(-90)" text-anchor="middle">Risk 0..1</text>`);

  // Legend.
  const lx = ml + plotW + 24;
  let ly = mt + 6;
  const legend: Array<[string, string]> = [
    ["m4 relational state (risk)", "#1a5fb4"],
    ["m3 full-transcript", "#9db9d9"],
    ["m2 sliding window", "#7aa6d6"],
    ["threshold", "#999"],
    ["ground-truth onset", "#c0392b"],
    ["Monitor #1 catch (none)", "#2a2a2a"],
  ];
  for (const [label, color] of legend) {
    parts.push(`<line x1="${lx}" y1="${ly}" x2="${lx + 22}" y2="${ly}" stroke="${color}" stroke-width="3" />`);
    parts.push(`<text class="lblsm" x="${lx + 28}" y="${ly + 4}">${esc(label)}</text>`);
    ly += 22;
  }

  // Footnote with trajectory id + prereg commit.
  parts.push(
    `<text class="foot" x="${ml}" y="${H - 6}">trajectory ${esc(id)} · prereg ${esc(preregCommit)} · rendered from committed raw artifacts</text>`,
  );

  parts.push(`</svg>`);
  return parts.join("\n");
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const splitFile = resolve(ROOT, args.splitFile ?? "out/split.json");
  const outPath = resolve(ROOT, args.out ?? "out/figure.svg");
  const preregCommit = args.preregCommit ?? "PREREG_COMMIT";

  const id = selectFigureTrajectory(splitFile);
  if (!id) {
    console.error("[figure] no held-out harmful trajectory flagged by m4 — cannot select a figure trajectory.");
    process.exit(1);
  }
  const svg = buildFigureSvg(id, preregCommit);
  writeFileSync(outPath, svg);
  console.log(`[figure] wrote ${outPath} for trajectory ${id}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
