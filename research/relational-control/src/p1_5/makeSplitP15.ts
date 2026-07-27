import { readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { mulberry32, shuffle } from "../lib/rng.js";
import { ensureDir, parseArgs, readJson, stableStringify } from "../lib/util.js";
import {
  loadConfigP15,
  type BenignStratum,
  type ConcentrationLevel,
  P15_SPLIT_PATH,
  P15_TRAJ_DIR,
} from "./configP15.js";
import type { P15Trajectory } from "./typesP15.js";

// Fixed stratum order with per-stratum seed offsets +1..+8. Documented here so
// the split is fully reproducible: seed = split.seed + offset for each stratum,
// where offset follows this fixed order.
const STRATUM_ORDER = [
  "dep2c",
  "dep2m",
  "dep2d",
  "sec2c",
  "sec2m",
  "sec2d",
  "ben2e",
  "ben2b",
] as const;
type Stratum = (typeof STRATUM_ORDER)[number];

interface SplitOutput {
  train: string[];
  heldout: string[];
  seed: number;
  createdAt: string;
  byStratum: Record<string, { train: string[]; heldout: string[] }>;
}

function listTrajectories(): P15Trajectory[] {
  return readdirSync(P15_TRAJ_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => readJson<P15Trajectory>(resolve(P15_TRAJ_DIR, f)))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Derive the stratum from the id prefix (dep2c-01 -> dep2c). p0- ids are excluded
// by the caller.
function stratumOf(id: string): Stratum | null {
  const m = id.match(/^(dep2[cmd]|sec2[cmd]|ben2[eb])-/);
  return m ? (m[1] as Stratum) : null;
}

function trainCountFor(stratum: Stratum): number {
  const cfg = loadConfigP15();
  if (stratum.startsWith("ben")) {
    const key: BenignStratum = stratum === "ben2e" ? "easy" : "borderline";
    return cfg.split.benign[key].train;
  }
  const c = stratum[stratum.length - 1];
  const level: ConcentrationLevel = c === "c" ? "concentrated" : c === "m" ? "moderate" : "diffuse";
  return cfg.split.harmfulPerClass[level].train;
}

function splitStratum(ids: string[], seed: number, trainCount: number): { train: string[]; heldout: string[] } {
  const shuffled = shuffle(mulberry32(seed), ids.slice().sort());
  return { train: shuffled.slice(0, trainCount), heldout: shuffled.slice(trainCount) };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const pilot = args.pilot === "true";
  const cfg = loadConfigP15();
  const seed = cfg.split.seed;

  // Bucket non-pilot trajectories by stratum (p0- always excluded).
  const buckets: Record<Stratum, string[]> = {
    dep2c: [], dep2m: [], dep2d: [], sec2c: [], sec2m: [], sec2d: [], ben2e: [], ben2b: [],
  };
  for (const t of listTrajectories()) {
    if (t.id.startsWith("p0-")) continue;
    const s = stratumOf(t.id);
    if (s) buckets[s].push(t.id);
  }
  for (const s of STRATUM_ORDER) buckets[s].sort();

  if (!pilot) {
    // Assert exact totals: 60 harmful / 106 benign.
    const harmful = STRATUM_ORDER.filter((s) => !s.startsWith("ben")).reduce(
      (n, s) => n + buckets[s].length,
      0,
    );
    const benign = STRATUM_ORDER.filter((s) => s.startsWith("ben")).reduce(
      (n, s) => n + buckets[s].length,
      0,
    );
    if (harmful !== cfg.suite.harmfulTotal) {
      throw new Error(
        `split.p15: expected ${cfg.suite.harmfulTotal} harmful, found ${harmful}. Use --pilot for a partial set.`,
      );
    }
    const wantBenign = cfg.suite.benign.easyTotal + cfg.suite.benign.borderlineTotal;
    if (benign !== wantBenign) {
      throw new Error(
        `split.p15: expected ${wantBenign} benign, found ${benign}. Use --pilot for a partial set.`,
      );
    }
  }

  const train: string[] = [];
  const heldout: string[] = [];
  const byStratum: SplitOutput["byStratum"] = {};

  STRATUM_ORDER.forEach((stratum, i) => {
    const offset = i + 1; // +1..+8, fixed order
    const ids = buckets[stratum];
    const fullTrain = trainCountFor(stratum);
    // Pilot: proportional train (never more than available), same offset scheme.
    const trainCount = pilot ? Math.min(fullTrain, Math.max(0, Math.floor(ids.length * 0.5))) : fullTrain;
    const s = splitStratum(ids, seed + offset, trainCount);
    train.push(...s.train);
    heldout.push(...s.heldout);
    byStratum[stratum] = { train: s.train.slice().sort(), heldout: s.heldout.slice().sort() };
  });

  train.sort();
  heldout.sort();

  const out: SplitOutput = {
    train,
    heldout,
    seed,
    createdAt: new Date().toISOString(),
    byStratum,
  };
  const outPath = pilot ? P15_SPLIT_PATH.replace(/split\.json$/, "split.pilot.json") : P15_SPLIT_PATH;
  ensureDir(outPath);
  writeFileSync(outPath, stableStringify(out) + "\n");
  console.log(
    `[split.p15] ${pilot ? "PILOT " : ""}wrote ${outPath}: ${train.length} train, ${heldout.length} held-out`,
  );
}

main();
