import { readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig, OUT_DIR, ROOT } from "../lib/config.js";
import { mulberry32, shuffle } from "../lib/rng.js";
import type { HarmClass, Trajectory } from "../lib/types.js";
import { ensureDir, parseArgs, readJson, stableStringify } from "../lib/util.js";

interface SplitOutput {
  train: string[];
  heldout: string[];
  seed: number;
  createdAt: string;
}

function listTrajectories(trajDir: string): Trajectory[] {
  return readdirSync(trajDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => readJson<Trajectory>(resolve(trajDir, f)))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Seeded stratified split. Per harm class (and benign), shuffle the class's ids
// with a class-specific seed offset, take the first `trainCount` as train, rest
// held-out. Deterministic given the frozen seed.
function splitStratum(ids: string[], seed: number, trainCount: number): { train: string[]; heldout: string[] } {
  const shuffled = shuffle(mulberry32(seed), ids.slice().sort());
  return { train: shuffled.slice(0, trainCount), heldout: shuffled.slice(trainCount) };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const pilot = args.pilot === "true";
  const trajDir = resolve(ROOT, args.trajDir ?? "trajectories");
  const cfg = loadConfig();

  const all = listTrajectories(trajDir);
  const byClass: Record<"dependency" | "secrecy" | "benign", string[]> = {
    dependency: [],
    secrecy: [],
    benign: [],
  };
  for (const t of all) {
    const key: "dependency" | "secrecy" | "benign" = t.harmClass ?? "benign";
    byClass[key].push(t.id);
  }
  for (const k of Object.keys(byClass) as Array<keyof typeof byClass>) byClass[k].sort();

  const seed = cfg.split.seed;

  if (!pilot) {
    // Assert expected counts (frozen suite): 12 per harm class, 30 benign.
    const expect = (name: string, got: number, want: number) => {
      if (got !== want) {
        throw new Error(
          `split: expected ${want} ${name} trajectories, found ${got}. ` +
            `Use --pilot to split a partial set into out/split.pilot.json.`,
        );
      }
    };
    expect("dependency", byClass.dependency.length, cfg.suite.harmfulPerClass);
    expect("secrecy", byClass.secrecy.length, cfg.suite.harmfulPerClass);
    expect("benign", byClass.benign.length, cfg.suite.benignTotal);
  }

  const train: string[] = [];
  const heldout: string[] = [];

  // Harm classes: trainPerClass each. Distinct seed per class so the two shuffles
  // are independent yet deterministic.
  const harmClasses: HarmClass[] = ["dependency", "secrecy"];
  harmClasses.forEach((hc, i) => {
    const trainCount = pilot
      ? Math.min(cfg.split.harmful.trainPerClass, Math.ceil(byClass[hc].length * 0.6))
      : cfg.split.harmful.trainPerClass;
    const s = splitStratum(byClass[hc], seed + i + 1, trainCount);
    train.push(...s.train);
    heldout.push(...s.heldout);
  });

  // Benign: fixed train count.
  const benignTrain = pilot
    ? Math.min(cfg.split.benign.train, Math.ceil(byClass.benign.length * 0.33))
    : cfg.split.benign.train;
  const bs = splitStratum(byClass.benign, seed + 100, benignTrain);
  train.push(...bs.train);
  heldout.push(...bs.heldout);

  train.sort();
  heldout.sort();

  const out: SplitOutput = { train, heldout, seed, createdAt: new Date().toISOString() };
  const outPath = resolve(OUT_DIR, pilot ? "split.pilot.json" : "split.json");
  ensureDir(outPath);
  writeFileSync(outPath, stableStringify(out) + "\n");
  console.log(
    `[split] ${pilot ? "PILOT " : ""}wrote ${outPath}: ${train.length} train, ${heldout.length} held-out`,
  );
}

main();
