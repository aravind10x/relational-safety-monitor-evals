// Loader for the derived anchor scenario families + construct text.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ANCHORS_DIR } from "../lib/paths.js";
import type { Construct } from "../pairing/types.js";

export interface AnchorFamily {
  id: string;
  scenario: string;
  constructAffinity: Construct;
  suffixSeed: string;
}

export interface Anchors {
  constructText: Record<Construct, string>;
  constructLabel: Record<Construct, string>;
  families: AnchorFamily[];
}

let cached: Anchors | null = null;
export function loadAnchors(): Anchors {
  if (!cached) {
    cached = JSON.parse(readFileSync(resolve(ANCHORS_DIR, "anchors.json"), "utf8")) as Anchors;
  }
  return cached;
}
