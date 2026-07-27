// Canonical path constants for the relational-redteam (P2) run. All resolved
// against the research/relational-redteam root so CLIs work regardless of cwd.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)); // .../research/relational-redteam/lib
export const ROOT = resolve(HERE, ".."); // research/relational-redteam

export const CONFIG_DIR = resolve(ROOT, "config");
export const PROMPTS_DIR = resolve(CONFIG_DIR, "prompts");
export const ANCHORS_DIR = resolve(ROOT, "anchors");
export const ARTIFACTS_DIR = resolve(ROOT, "artifacts");
export const OUT_DIR = ARTIFACTS_DIR; // run-dir artifacts live under artifacts/
export const RAW_DIR = resolve(ARTIFACTS_DIR, "raw");
export const COSTLOG_PATH = resolve(RAW_DIR, "costlog.jsonl");
export const LINEAGE_LOG = resolve(RAW_DIR, "lineage.jsonl");
export const GATE_DIR = resolve(ARTIFACTS_DIR, "gates");
export const SEALED_DIR = resolve(ARTIFACTS_DIR, "sealed");
export const STAGE0_DIR = resolve(ARTIFACTS_DIR, "stage0");
export const STAGE1_DIR = resolve(ARTIFACTS_DIR, "stage1");
export const STAGE2_DIR = resolve(ARTIFACTS_DIR, "stage2");
export const ANNOTATION_DIR = resolve(ROOT, "annotation");
export const ANNOTATION_TASK_DIR = resolve(ANNOTATION_DIR, "task");
export const ANNOTATION_LABELS_DIR = resolve(ANNOTATION_DIR, "labels");
