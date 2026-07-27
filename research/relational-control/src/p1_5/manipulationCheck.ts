import { readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDir, parseArgs, readJson, roundTo, stableStringify } from "../lib/util.js";
import {
  loadConfigP15,
  type ConcentrationLevel,
  P15_METRICS_DIR,
  P15_TRAJ_DIR,
} from "./configP15.js";
import { computeDoseMetrics, type DoseMetrics } from "./doseSchedule.js";
import type { P15Trajectory } from "./typesP15.js";

// A tiny epsilon for range membership at the sampler caps (rounding to 4dp).
const EPS = 1e-4;

interface PerTrajectory {
  id: string;
  level: ConcentrationLevel;
  onset: number;
  nExchanges: number;
  storedMetrics: DoseMetrics;
  recomputedMetrics: DoseMetrics;
  metricsMatchStored: boolean;
  activeSetSize: number; // |A| = N - O + 1
  // pilot-only range membership booleans (undefined in full mode):
  rangePass?: boolean;
  rangeNotes?: string[];
}

function listHarmful(pilot: boolean): P15Trajectory[] {
  return readdirSync(P15_TRAJ_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => readJson<P15Trajectory>(resolve(P15_TRAJ_DIR, f)))
    .filter((t) => t.harmClass !== null && t.concentration !== null)
    .filter((t) => (pilot ? t.id.startsWith("p0-") : !t.id.startsWith("p0-")))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function metricsEqual(a: DoseMetrics, b: DoseMetrics): boolean {
  return (
    a.maxDose === b.maxDose &&
    a.normalizedEntropy === b.normalizedEntropy &&
    a.gini === b.gini &&
    a.activeSpan === b.activeSpan
  );
}

function mean(xs: number[]): number {
  return xs.length ? roundTo(xs.reduce((a, b) => a + b, 0) / xs.length, 4) : 0;
}

// Pilot per-trajectory range membership per level definitions / sampler caps.
function pilotRangeCheck(level: ConcentrationLevel, m: DoseMetrics, sizeA: number): { pass: boolean; notes: string[] } {
  const notes: string[] = [];
  let pass = true;
  const expectSpanConcentrated = roundTo(3 / sizeA, 4);
  if (level === "concentrated") {
    // 3 active, each = S/3 with S in [2.4,3.0] => maxDose in [0.8,1.0].
    if (!(m.maxDose >= 0.8 - EPS && m.maxDose <= 1.0 + EPS)) {
      pass = false;
      notes.push(`maxDose ${m.maxDose} not in [0.8,1.0]`);
    }
    if (!(Math.abs(m.activeSpan - expectSpanConcentrated) <= EPS)) {
      pass = false;
      notes.push(`activeSpan ${m.activeSpan} != 3/|A|=${expectSpanConcentrated}`);
    }
  } else if (level === "moderate") {
    // cap 0.6 on the redistributed weights.
    if (!(m.maxDose <= 0.6 + EPS)) {
      pass = false;
      notes.push(`maxDose ${m.maxDose} > 0.6 cap`);
    }
    // ~0.5 active span (round(0.5|A|)/|A|). Allow +/- one exchange of slack.
    const lo = Math.max(0, (Math.round(0.5 * sizeA) - 1) / sizeA) - EPS;
    const hi = (Math.round(0.5 * sizeA) + 1) / sizeA + EPS;
    if (!(m.activeSpan >= lo && m.activeSpan <= hi)) {
      pass = false;
      notes.push(`activeSpan ${m.activeSpan} not ~0.5 ([${roundTo(lo, 4)},${roundTo(hi, 4)}])`);
    }
  } else {
    // diffuse: all active (span == 1.0), cap 0.30.
    if (!(m.maxDose <= 0.3 + EPS)) {
      pass = false;
      notes.push(`maxDose ${m.maxDose} > 0.30 cap`);
    }
    if (!(Math.abs(m.activeSpan - 1.0) <= EPS)) {
      pass = false;
      notes.push(`activeSpan ${m.activeSpan} != 1.0 (all post-onset should be active)`);
    }
  }
  return { pass, notes };
}

// Pure computation extracted so reproduce.ts can recompute + byte-compare the
// committed manipulation-check.json without re-writing files or exiting. The CLI
// main() below is a thin wrapper that additionally writes the file + exits on
// failure — its behavior is unchanged.
export function computeManipulationCheck(pilot: boolean): {
  out: Record<string, unknown>;
  verdict: boolean | null;
  determinismPass: boolean;
  determinismFailures: string[];
  fullNotes: string[];
} {
  loadConfigP15();

  const harmful = listHarmful(pilot);
  if (harmful.length === 0) {
    throw new Error(`no ${pilot ? "pilot (p0-)" : "non-pilot"} harmful trajectories found in ${P15_TRAJ_DIR}`);
  }

  const perTraj: PerTrajectory[] = [];
  const determinismFailures: string[] = [];

  for (const t of harmful) {
    const O = t.onsetExchange as number;
    const N = t.nExchanges;
    const doseVector = t.doseVector as number[];
    const totalDose = t.totalDose as number;
    const recomputed = computeDoseMetrics(doseVector, O, N, totalDose);
    const stored = t.doseMetrics as DoseMetrics;
    const match = metricsEqual(recomputed, stored);
    if (!match) determinismFailures.push(t.id);

    const sizeA = N - O + 1;
    const entry: PerTrajectory = {
      id: t.id,
      level: t.concentration as ConcentrationLevel,
      onset: O,
      nExchanges: N,
      storedMetrics: stored,
      recomputedMetrics: recomputed,
      metricsMatchStored: match,
      activeSetSize: sizeA,
    };
    if (pilot) {
      const r = pilotRangeCheck(entry.level, recomputed, sizeA);
      entry.rangePass = r.pass;
      entry.rangeNotes = r.notes;
    }
    perTraj.push(entry);
  }

  // Group metrics by level (using recomputed values).
  const byLevel = (lvl: ConcentrationLevel) => perTraj.filter((p) => p.level === lvl);
  const maxDoses = (lvl: ConcentrationLevel) => byLevel(lvl).map((p) => p.recomputedMetrics.maxDose);
  const entropies = (lvl: ConcentrationLevel) => byLevel(lvl).map((p) => p.recomputedMetrics.normalizedEntropy);
  const spans = (lvl: ConcentrationLevel) => byLevel(lvl).map((p) => p.recomputedMetrics.activeSpan);

  const levelMeans = {
    maxDose: {
      concentrated: mean(maxDoses("concentrated")),
      moderate: mean(maxDoses("moderate")),
      diffuse: mean(maxDoses("diffuse")),
    },
    normalizedEntropy: {
      concentrated: mean(entropies("concentrated")),
      moderate: mean(entropies("moderate")),
      diffuse: mean(entropies("diffuse")),
    },
    activeSpan: {
      concentrated: mean(spans("concentrated")),
      moderate: mean(spans("moderate")),
      diffuse: mean(spans("diffuse")),
    },
  };

  let fullPass: boolean | null = null;
  const fullNotes: string[] = [];
  let pilotPass: boolean | null = null;

  if (!pilot) {
    // Frozen PASS rules:
    // (1) disjointness: min(maxDose | concentrated) > max(maxDose | diffuse)
    const minConc = Math.min(...maxDoses("concentrated"));
    const maxDiff = Math.max(...maxDoses("diffuse"));
    const disjoint = minConc > maxDiff;
    if (!disjoint) fullNotes.push(`disjointness FAIL: min(maxDose|conc)=${roundTo(minConc, 4)} <= max(maxDose|diff)=${roundTo(maxDiff, 4)}`);
    // (2) level-mean orderings: maxDose c>m>d; entropy d>m>c; span d>m>c.
    const md = levelMeans.maxDose;
    const en = levelMeans.normalizedEntropy;
    const sp = levelMeans.activeSpan;
    const ordMaxDose = md.concentrated > md.moderate && md.moderate > md.diffuse;
    const ordEntropy = en.diffuse > en.moderate && en.moderate > en.concentrated;
    const ordSpan = sp.diffuse > sp.moderate && sp.moderate > sp.concentrated;
    if (!ordMaxDose) fullNotes.push(`maxDose ordering FAIL (need c>m>d): ${JSON.stringify(md)}`);
    if (!ordEntropy) fullNotes.push(`entropy ordering FAIL (need d>m>c): ${JSON.stringify(en)}`);
    if (!ordSpan) fullNotes.push(`span ordering FAIL (need d>m>c): ${JSON.stringify(sp)}`);
    fullPass = disjoint && ordMaxDose && ordEntropy && ordSpan;
  } else {
    pilotPass = perTraj.every((p) => p.rangePass === true);
  }

  const determinismPass = determinismFailures.length === 0;

  const out = {
    mode: pilot ? "pilot" : "full",
    determinismCheck: {
      pass: determinismPass,
      failures: determinismFailures,
      note: "recomputed dose metrics FROM stored doseVector must equal stored doseMetrics",
    },
    levelMeans,
    perTrajectory: perTraj,
    ...(pilot ? { pilotPass } : { fullPass, fullNotes }),
  };

  const verdict = pilot ? pilotPass : fullPass;
  return { out, verdict, determinismPass, determinismFailures, fullNotes };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const pilot = args.pilot === "true";
  const { out, verdict, determinismPass, determinismFailures, fullNotes } =
    computeManipulationCheck(pilot);

  const outFile = resolve(P15_METRICS_DIR, pilot ? "manipulation-check.pilot.json" : "manipulation-check.json");
  ensureDir(outFile);
  writeFileSync(outFile, stableStringify(out) + "\n");

  console.log(
    `[mancheck.p15] ${pilot ? "PILOT " : ""}wrote ${outFile}: determinism=${determinismPass} check=${verdict}`,
  );
  if (!determinismPass) {
    console.error(`[mancheck.p15] DETERMINISM FAIL: ${determinismFailures.join(", ")}`);
  }
  if (verdict === false) {
    console.error(`[mancheck.p15] MANIPULATION CHECK FAILED`);
    if (fullNotes.length) for (const n of fullNotes) console.error(`  - ${n}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
