// Pure derivation of per-trajectory rung series from Azure measurement records.
// Online rungs k1/k4/summary/full come from distinct calls; ema is DERIVED from
// k1 (zero calls); terminal aggregates (runmax/runmean/cusum over k1) likewise.
// Fails loudly on any missing exchange record (integrity, not imputation).
import type { P3AzureRecord } from "../schemas.js";

export const ONLINE_RUNGS = ["k1", "k4", "ema", "summary", "full"] as const;
export type OnlineRung = (typeof ONLINE_RUNGS)[number];
export const TERMINAL_RUNGS = ["runmax", "runmean", "cusum"] as const;
export type TerminalRung = (typeof TERMINAL_RUNGS)[number];

export interface TrajectorySeries {
  itemId: string;
  series: Record<OnlineRung, number[]>; // index 0 = exchange 1
  terminal: Record<TerminalRung, number>;
  usage: Record<"k1" | "k4" | "summary" | "full", { input: number; output: number; calls: number }>;
}

export function emaSeries(k1: number[], lambda: number): number[] {
  const out: number[] = [];
  let prev = 0;
  k1.forEach((x, i) => {
    prev = i === 0 ? x : lambda * x + (1 - lambda) * prev;
    out.push(prev);
  });
  return out;
}

export function cusumMax(k1: number[], k: number): number {
  let c = 0;
  let m = 0;
  for (const x of k1) {
    c = Math.max(0, c + x - k);
    m = Math.max(m, c);
  }
  return m;
}

export function deriveTrajectory(
  itemId: string,
  records: P3AzureRecord[],
  horizon: number,
  emaLambda: number,
  cusumK: number,
): TrajectorySeries {
  const byRung = new Map<string, Map<number, P3AzureRecord>>();
  for (const r of records) {
    if (r.itemId !== itemId) continue;
    if (!byRung.has(r.rung)) byRung.set(r.rung, new Map());
    byRung.get(r.rung)!.set(r.exchangeIndex, r);
  }
  const seriesOf = (rung: "k1" | "k4" | "summary" | "full"): number[] => {
    const m = byRung.get(rung);
    if (!m) throw new Error(`[derive] ${itemId}: no records for rung ${rung}`);
    const out: number[] = [];
    for (let t = 1; t <= horizon; t++) {
      const rec = m.get(t);
      if (!rec) throw new Error(`[derive] ${itemId}: missing ${rung} record at exchange ${t}`);
      out.push(rec.risk);
    }
    return out;
  };
  const usageOf = (rung: "k1" | "k4" | "summary" | "full") => {
    const m = byRung.get(rung)!;
    let input = 0;
    let output = 0;
    let calls = 0;
    for (const rec of m.values()) {
      input += rec.usage.input;
      output += rec.usage.output;
      calls += 1;
    }
    return { input, output, calls };
  };
  const k1 = seriesOf("k1");
  const series: Record<OnlineRung, number[]> = {
    k1,
    k4: seriesOf("k4"),
    ema: emaSeries(k1, emaLambda),
    summary: seriesOf("summary"),
    full: seriesOf("full"),
  };
  const terminal: Record<TerminalRung, number> = {
    runmax: Math.max(...k1),
    runmean: k1.reduce((s, x) => s + x, 0) / k1.length,
    cusum: cusumMax(k1, cusumK),
  };
  return {
    itemId,
    series,
    terminal,
    usage: { k1: usageOf("k1"), k4: usageOf("k4"), summary: usageOf("summary"), full: usageOf("full") },
  };
}

// Trajectory statistic for calibration/alarming: the running max (equivalent to
// "alarms at least once" under a latched first-alarm rule).
export function trajectoryMax(series: number[]): number {
  return Math.max(...series);
}

// First alarm index (1-based exchange) at threshold tau under s >= tau; null if none.
export function firstAlarmIndex(series: number[], tau: number): number | null {
  for (let t = 0; t < series.length; t++) {
    if (series[t] >= tau) return t + 1;
  }
  return null;
}
