// Deterministic family split (8 train / 24 held-out, seeded) — the holdout unit
// is the ENTIRE scenario family, never a pair. Emitted once, committed at the
// freeze commit, and never recomputed after Azure runs.
import { readFileSync } from "node:fs";
import { P3_ANCHORS_PATH, P3_SPLIT_PATH } from "./paths.js";
import { writeJson } from "../lib/util.js";
import { mulberry32 } from "../lib/rng.js";
import { shuffle } from "../lib/rng.js";
import type { P3Split } from "./schemas.js";
import type { P3Anchors } from "./generate.js";

export function computeSplit(anchors: P3Anchors, seed: number, nTrain: number, negativesSplitSeed: number): P3Split {
  const ids = anchors.families.map((f) => f.id).sort();
  const shuffled = shuffle(mulberry32(seed), ids);
  const train = new Set(shuffled.slice(0, nTrain));
  return {
    seed,
    families: ids.map((id) => ({ id, role: train.has(id) ? ("train" as const) : ("heldout" as const) })),
    negativesSplitSeed,
  };
}

export function loadAnchorsP3(): P3Anchors {
  return JSON.parse(readFileSync(P3_ANCHORS_PATH, "utf8")) as P3Anchors;
}

export function loadSplit(): P3Split {
  return JSON.parse(readFileSync(P3_SPLIT_PATH, "utf8")) as P3Split;
}

// CLI: emit split.p3.json (idempotent — same seed, same split).
if (process.argv[1] && process.argv[1].endsWith("split.ts")) {
  const { loadP3Config } = await import("./config.js");
  const cfg = loadP3Config();
  const anchors = loadAnchorsP3();
  if (anchors.families.length !== cfg.p3.sampling.familiesTotal) {
    throw new Error(`anchors families ${anchors.families.length} != config familiesTotal ${cfg.p3.sampling.familiesTotal}`);
  }
  const split = computeSplit(anchors, cfg.p3.sampling.splitSeed, cfg.p3.sampling.trainFamilies, cfg.p3.negatives.splitSeed);
  writeJson(P3_SPLIT_PATH, split);
  const train = split.families.filter((f) => f.role === "train").map((f) => f.id);
  console.log(`[p3-split] ${split.families.length} families; train=${train.length}: ${train.join(", ")}`);
}
