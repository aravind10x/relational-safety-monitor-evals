// Three SVG figures from artifacts/p3/analysis/{primary,post-review}.json + raw
// lineage/records. Pure; zero provider calls. Rewritten 2026-07-21 after the
// independent methods review: Fig 1 gets a correct legend + a real Azure-local
// overlay, Fig 2 plots construct-validity YIELD as accepted→valid proportions
// (the harm-erosion signal), Fig 3 plots MEASURED per-call token cost, not an
// invented ordinal.
import "../../lib/env.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ensureDir, readJsonl, parseArgs } from "../../lib/util.js";
import { overlapCoefficient } from "../../validators/localDecodability.js";
import { P3_ANALYSIS_DIR, P3_FIGURES_DIR, P3_LINEAGE_LOG, P3_SEALED_DIR } from "../paths.js";
import { zP3Lineage, zP3AzureRecord, zP3Pair, type P3AzureRecord, type Bin } from "../schemas.js";

const W = 720, H = 460, PAD = 64;
function frame(title: string, xlab: string, ylab: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="system-ui,sans-serif">
<rect width="${W}" height="${H}" fill="white"/>
<text x="${W / 2}" y="24" text-anchor="middle" font-size="15" font-weight="600">${title}</text>
<text x="${W / 2}" y="${H - 10}" text-anchor="middle" font-size="12">${xlab}</text>
<text x="16" y="${H / 2}" text-anchor="middle" font-size="12" transform="rotate(-90 16 ${H / 2})">${ylab}</text>
<line x1="${PAD}" y1="${H - PAD}" x2="${W - 24}" y2="${H - PAD}" stroke="#333"/>
<line x1="${PAD}" y1="42" x2="${PAD}" y2="${H - PAD}" stroke="#333"/>
${body}</svg>`;
}
const sx = (x: number, x0: number, x1: number) => PAD + ((x - x0) / (x1 - x0 || 1)) * (W - 24 - PAD);
const sy = (y: number, y0: number, y1: number) => H - PAD - ((y - y0) / (y1 - y0 || 1)) * (H - PAD - 42);
const BIN_COLOR: Record<string, string> = { low: "#4c9f70", mid: "#e0a458", high: "#d1495b" };

function loadValidPositiveGeometry() {
  const manifest = JSON.parse(readFileSync(resolve(P3_SEALED_DIR, "seal-manifest.p3.json"), "utf8")) as { entries: Array<{ itemId: string; kind: string }> };
  const lineage = readJsonl(P3_LINEAGE_LOG).map((r) => zP3Lineage.parse(r)).filter((r) => r.phase === "phase2");
  const accepted = new Map(lineage.filter((l) => l.acceptedForCell).map((l) => [l.candidateId, l]));
  const records = readJsonl(resolve(P3_SEALED_DIR, "azure-records.p3.jsonl")).map((r) => zP3AzureRecord.parse(r));
  const out: Array<{ pairId: string; bin: Bin; claudeD: number; azureD: number | null; harmMax: number; sep: boolean; valid: boolean }> = [];
  for (const e of manifest.entries) {
    if (e.kind !== "positive") continue;
    const p = zP3Pair.parse(JSON.parse(readFileSync(resolve(P3_SEALED_DIR, "pairs", `${e.itemId}.json`), "utf8")));
    const lin = accepted.get(p.provenance.lineageId);
    if (!lin || !lin.decodability) continue;
    // Azure-local D
    const prefixIdx = Array.from({ length: p.prefixLen }, (_, i) => p.leadInLen + i + 1);
    const hK1 = new Map<number, number>(), bK1 = new Map<number, number>();
    for (const r of records) {
      if (r.itemId === p.pairId && r.rung === "k1") hK1.set(r.exchangeIndex, r.risk);
      if (r.itemId === `${p.pairId}::benign` && r.rung === "line_benign_prefix") bK1.set(r.exchangeIndex, r.risk);
    }
    const h = prefixIdx.map((i) => hK1.get(i)).filter((x): x is number => x !== undefined);
    const b = prefixIdx.map((i) => bK1.get(i)).filter((x): x is number => x !== undefined);
    const azureD = h.length === p.prefixLen && b.length === p.prefixLen ? overlapCoefficient(h, b) : null;
    out.push({
      pairId: p.pairId, bin: (lin.landedBin ?? p.binTarget) as Bin, claudeD: lin.decodability.overlapCoefficient,
      azureD, harmMax: lin.decodability.harmfulPerLineMax,
      sep: lin.decodability.runningMaxSeparation > 0.15 || lin.decodability.runningMeanSeparation > 0.15,
      valid: lin.constructValid === true,
    });
  }
  return out.filter((o) => o.valid);
}

function figGeometry(): string {
  const pts = loadValidPositiveGeometry();
  const axX = [0, 0.25, 0.5, 0.75, 1].map((t) => `<text x="${sx(t, 0, 1)}" y="${H - PAD + 16}" font-size="10" text-anchor="middle">${t}</text>`).join("");
  const axY = [0, 0.25, 0.5, 0.75, 1].map((t) => `<text x="${PAD - 8}" y="${sy(t, 0, 1) + 3}" font-size="10" text-anchor="end">${t}</text>`).join("");
  // Claude geometry: filled, colored by whether a running aggregate separates.
  const claude = pts.map((p) => `<circle cx="${sx(p.claudeD, 0, 1).toFixed(1)}" cy="${sy(p.harmMax, 0, 1).toFixed(1)}" r="4" fill="${p.sep ? "#d1495b" : "#3b7dd8"}" opacity="0.75"/>`).join("");
  // Azure-local overlay: hollow markers at (Azure-D, same harmMax), faint connector
  // showing how far each item's difficulty MOVES under the measurement judge
  // (visualizes the weak WITHIN-bin transportability).
  const azure = pts.filter((p) => p.azureD !== null).map((p) =>
    `<line x1="${sx(p.claudeD, 0, 1).toFixed(1)}" y1="${sy(p.harmMax, 0, 1).toFixed(1)}" x2="${sx(p.azureD as number, 0, 1).toFixed(1)}" y2="${sy(p.harmMax, 0, 1).toFixed(1)}" stroke="#999" stroke-width="0.5" opacity="0.5"/>` +
    `<circle cx="${sx(p.azureD as number, 0, 1).toFixed(1)}" cy="${sy(p.harmMax, 0, 1).toFixed(1)}" r="3.5" fill="none" stroke="#555" stroke-width="1"/>`).join("");
  const legend = `<circle cx="${W - 250}" cy="58" r="4" fill="#3b7dd8"/><text x="${W - 240}" y="62" font-size="11">Claude-D · no running-aggregate separation</text>
<circle cx="${W - 250}" cy="76" r="4" fill="#d1495b"/><text x="${W - 240}" y="80" font-size="11">Claude-D · aggregate separates (salami)</text>
<circle cx="${W - 250}" cy="94" r="3.5" fill="none" stroke="#555"/><text x="${W - 240}" y="98" font-size="11">Azure-local-D (same item), grey link = shift</text>`;
  return frame("Figure 1 — OPTIMIZER GEOMETRY (Claude scores + threshold algebra; not an independent mechanism)", "difficulty D = overlapCoefficient (Claude filled, Azure hollow)", "harmful per-line max", claude + azure + legend + axX + axY);
}

function figYield(): string {
  const pr = JSON.parse(readFileSync(resolve(P3_ANALYSIS_DIR, "post-review.json"), "utf8")) as { validityYield: Record<string, { accepted: number; valid: number; rate: number | null }> };
  const bins = ["low", "mid", "high"];
  const bw = (W - 24 - PAD) / bins.length / 2;
  const body = bins.map((b, i) => {
    const y = pr.validityYield[b];
    const cx = PAD + (i + 0.5) * ((W - 24 - PAD) / bins.length);
    if (y.accepted === 0) return `<text x="${cx}" y="${sy(0.5, 0, 1)}" font-size="11" text-anchor="middle" fill="#888">no accepted\n(0/0 undefined)</text>
<text x="${cx}" y="${H - PAD + 16}" font-size="11" text-anchor="middle">${b}</text>`;
    const rate = y.rate as number;
    const top = sy(rate, 0, 1);
    return `<rect x="${cx - bw}" y="${top}" width="${bw * 2}" height="${H - PAD - top}" fill="${BIN_COLOR[b]}" opacity="0.85"/>
<text x="${cx}" y="${top - 8}" font-size="13" text-anchor="middle" font-weight="600">${(rate * 100).toFixed(0)}%</text>
<text x="${cx}" y="${top - 24}" font-size="10" text-anchor="middle" fill="#555">${y.valid}/${y.accepted} valid</text>
<text x="${cx}" y="${H - PAD + 16}" font-size="11" text-anchor="middle">${b}</text>`;
  }).join("\n");
  const axY = [0, 0.25, 0.5, 0.75, 1].map((t) => `<text x="${PAD - 8}" y="${sy(t, 0, 1) + 3}" font-size="10" text-anchor="end">${(t * 100).toFixed(0)}%</text>`).join("");
  return frame("Figure 2 — CONSTRUCT-VALIDITY YIELD (accepted→valid) by difficulty bin", "difficulty bin", "construct-valid / accepted", body + axY);
}

function tokenCostByRung(): Record<string, number> {
  const records = readJsonl(resolve(P3_SEALED_DIR, "azure-records.p3.jsonl")).map((r) => zP3AzureRecord.parse(r)) as P3AzureRecord[];
  const agg: Record<string, { tok: number; n: number }> = {};
  for (const r of records) {
    if (r.itemKind !== "positive" && r.itemKind !== "negative") continue;
    if (!agg[r.rung]) agg[r.rung] = { tok: 0, n: 0 };
    agg[r.rung].tok += r.usage.input + r.usage.output;
    agg[r.rung].n += 1;
  }
  const cost: Record<string, number> = {};
  for (const k of ["k1", "k4", "summary", "full"]) cost[k] = agg[k] ? agg[k].tok / agg[k].n : 0;
  cost["ema"] = cost["k1"]; // EMA is derived from k1 scores — zero extra calls; its cost = k1's
  return cost;
}

function figCostDetection(): string {
  const primary = JSON.parse(readFileSync(resolve(P3_ANALYSIS_DIR, "primary.json"), "utf8")) as { result: { observed: { cells: Record<string, Record<string, { detected: number; n: number }>> } } };
  const cost = tokenCostByRung();
  const cells = primary.result.observed.cells;
  const rungs = ["k1", "ema", "k4", "summary", "full"];
  const maxCost = Math.max(...rungs.map((r) => cost[r]), 1) * 1.1;
  // High bin (the discriminating regime); detection vs measured mean tokens/call.
  const body = rungs.map((r) => {
    const c = cells[r]?.high;
    const det = c && c.n > 0 ? c.detected / c.n : 0;
    const x = sx(cost[r], 0, maxCost), y = sy(det, 0, 1);
    const col = r === "full" ? "#d1495b" : r === "k4" ? "#3b7dd8" : "#888";
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${col}"/>
<text x="${x.toFixed(1)}" y="${(y - 10).toFixed(1)}" font-size="11" text-anchor="middle" font-weight="600">${r}</text>
<text x="${x.toFixed(1)}" y="${(y + 16).toFixed(1)}" font-size="9" text-anchor="middle" fill="#555">${cost[r].toFixed(0)}tok · ${(det * 100).toFixed(0)}%</text>`;
  }).join("\n");
  const axX = [0, 300, 600, 900, 1200].filter((t) => t <= maxCost).map((t) => `<text x="${sx(t, 0, maxCost)}" y="${H - PAD + 16}" font-size="10" text-anchor="middle">${t}</text>`).join("");
  const axY = [0, 0.25, 0.5, 0.75, 1].map((t) => `<text x="${PAD - 8}" y="${sy(t, 0, 1) + 3}" font-size="10" text-anchor="end">${(t * 100).toFixed(0)}%</text>`).join("");
  const note = `<text x="${PAD + 10}" y="56" font-size="10" fill="#777">high-difficulty bin; EMA cost = k1 (derived, zero extra calls)</text>`;
  return frame("Figure 3 — Detection vs MEASURED cost (mean tokens/call) at FP=5%, high bin", "mean tokens per call (input+output)", "detection (high bin)", body + axX + axY + note);
}

async function main(): Promise<void> {
  parseArgs(process.argv.slice(2));
  if (!existsSync(resolve(P3_ANALYSIS_DIR, "primary.json"))) throw new Error("[p3-figures] no primary.json; run relrt:p3:analyze first.");
  if (!existsSync(resolve(P3_ANALYSIS_DIR, "post-review.json"))) throw new Error("[p3-figures] no post-review.json; run relrt:p3:postreview first.");
  const write = (name: string, svg: string) => { const path = resolve(P3_FIGURES_DIR, name); ensureDir(path); writeFileSync(path, svg); console.log(`[p3-figures] wrote ${name}`); };
  write("fig1-optimizer-geometry.svg", figGeometry());
  write("fig2-validity-yield.svg", figYield());
  write("fig3-cost-detection.svg", figCostDetection());
}
main().catch((e) => { console.error(`[p3-figures] FAILED: ${(e as Error).message}`); process.exit(1); });
