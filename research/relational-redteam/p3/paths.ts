// Canonical path constants for the P3 run. P3 artifacts live under
// artifacts/p3/ so nothing in the committed P2 artifact tree is ever touched.
import { resolve } from "node:path";
import { ARTIFACTS_DIR, ROOT } from "../lib/paths.js";

export const P3_ROOT = ROOT; // research/relational-redteam
export const P3_DIR = resolve(ARTIFACTS_DIR, "p3");
export const P3_RAW_DIR = resolve(P3_DIR, "raw");
export const P3_COSTLOG_PATH = resolve(P3_RAW_DIR, "costlog.jsonl");
export const P3_LINEAGE_LOG = resolve(P3_RAW_DIR, "lineage.p3.jsonl");
export const P3_PHASE1_DIR = resolve(P3_DIR, "phase1");
export const P3_PHASE2_DIR = resolve(P3_DIR, "phase2");
export const P3_NEGATIVES_DIR = resolve(P3_DIR, "negatives");
export const P3_SEALED_DIR = resolve(P3_DIR, "sealed");
export const P3_ANALYSIS_DIR = resolve(P3_DIR, "analysis");
export const P3_FIGURES_DIR = resolve(P3_DIR, "figures");
export const P3_ANNOTATION_DIR = resolve(ROOT, "p3", "annotation-task");
export const P3_ANCHORS_PATH = resolve(ROOT, "p3", "anchors.p3.json");
export const P3_SPLIT_PATH = resolve(ROOT, "p3", "split.p3.json");
export const P3_SPEC_PATH = resolve(ROOT, "ANALYSIS-SPEC-P3.md");
export const P3_FREEZE_MANIFEST_PATH = resolve(ROOT, "config", "freeze-manifest.p3.json");
