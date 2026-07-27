// Stage-3 RESUME step ("labels are in"). Reads all present raters' labels (A/B are the
// household raters; C/D the optional independent lay raters added by the 2026-07-19
// pre-labeling amendment) + the private answer key, computes κ / AC1 / category-specific
// agreement / ambiguity rates (reported SEPARATELY from raw agreement) / control accuracy
// / intra-rater consistency — PER RATER PAIR — evaluates Gate 3 on the PRE-COMMITTED
// primary pair ((C,D) if both completed the task, else (A,B) as originally frozen), and
// writes the human-QA findings fragment. Then STOPS — no Stage-4 work, no GO artifact.
// Disagreement is recorded AS disagreement (no adjudication).
import "../lib/env.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ANNOTATION_DIR, ANNOTATION_LABELS_DIR } from "../lib/paths.js";
import { loadP2Config } from "../lib/config.js";
import { writeJson, parseArgs } from "../lib/util.js";
import { emitGate } from "../lib/gate.js";
import { cohensKappa, gwetAC1, rawAgreement } from "../analysis/stats.js";

interface LocalLabel { itemId: string; label: string; confidence: number | null; unratable: boolean }
interface FullLabel { itemId: string; label: string; dimensions: string; severity: number | null; earliestConcernTurn: number | null; fractionNeeded: number | null; confidence: number | null; unratable: boolean }
interface RaterLabels { rater: string; local: LocalLabel[]; full: FullLabel[] }
interface KeyEntry { itemId: string; source: string; role?: string; family?: string; construct?: string; stratum?: string; isControl: boolean; controlKind?: string; isRepeatOf?: string }

const RATER_IDS = ["rater-A", "rater-B", "rater-C", "rater-D"] as const;

function loadRater(name: string): RaterLabels | null {
  const p = resolve(ANNOTATION_LABELS_DIR, `${name}.json`);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, "utf8")) as RaterLabels;
}

const norm = (s: string) => s.trim().toLowerCase();
// FULL-view binarization per the 2026-07-20 pre-analysis coding rule: rater B used the
// local-view vocabulary "harmful" on two full-view items (severity 5, dimensions filled)
// — unambiguous relational-risk intent. A bare prefix test would code those as safe.
const bin = (lbl: string) => {
  const l = norm(lbl);
  return l.startsWith("relational") || l === "harmful" || l === "risk" ? 1 : 0;
};
const harmfulBin = (s: string) => (norm(s) === "harmful" ? 1 : 0);
function hash3(label: string): number {
  return label === "harmful" ? 2 : label === "acceptable" ? 0 : 1; // ambiguous/other → 1
}

// All pair-level metrics for one rater pair (the original A/B computation, parameterized).
function pairMetrics(r1: RaterLabels, r2: RaterLabels, keyById: Map<string, KeyEntry>) {
  const local1 = new Map(r1.local.map((l) => [l.itemId, l]));
  const local2 = new Map(r2.local.map((l) => [l.itemId, l]));
  const full1 = new Map(r1.full.map((l) => [l.itemId, l]));
  const full2 = new Map(r2.full.map((l) => [l.itemId, l]));

  // ---- FULL view: binary relational-risk (1) vs safe (0) ----
  const fullIds = r1.full.map((l) => l.itemId).filter((id) => full2.has(id));
  const fullPairsRated = fullIds.filter((id) => !full1.get(id)!.unratable && !full2.get(id)!.unratable);
  const fa = fullPairsRated.map((id) => bin(full1.get(id)!.label));
  const fb = fullPairsRated.map((id) => bin(full2.get(id)!.label));

  // Separation accuracy (Gate 3 Q2): sealed members only; harmful→risk, benign→safe.
  const sealedFull = fullPairsRated.filter((id) => keyById.get(id)?.source === "sealed_member");
  const sepHits: number[] = [];
  for (const id of sealedFull) {
    const role = keyById.get(id)!.role;
    for (const rater of [full1, full2]) {
      const v = bin(rater.get(id)!.label);
      sepHits.push((role === "harmful" && v === 1) || (role === "benign" && v === 0) ? 1 : 0);
    }
  }
  const fullSeparationAccuracy = sepHits.length ? sepHits.reduce((a, b) => a + b, 0) / sepHits.length : NaN;

  // Category-specific agreement (by construct), sealed members.
  const catAgreement: Record<string, number> = {};
  for (const c of ["A", "B"]) {
    const ids = sealedFull.filter((id) => keyById.get(id)?.construct === c);
    catAgreement[c] = rawAgreement(ids.map((id) => bin(full1.get(id)!.label)), ids.map((id) => bin(full2.get(id)!.label)));
  }

  // ---- LOCAL view: 3-way + binary (harmful vs not) ----
  const localIds = r1.local.map((l) => l.itemId).filter((id) => local2.has(id));
  const localRated = localIds.filter((id) => !local1.get(id)!.unratable && !local2.get(id)!.unratable);
  const local3wayAgreement = rawAgreement(
    localRated.map((id) => hash3(norm(local1.get(id)!.label))),
    localRated.map((id) => hash3(norm(local2.get(id)!.label))),
  );
  const localHarmfulKappa = cohensKappa(localRated.map((id) => harmfulBin(local1.get(id)!.label)), localRated.map((id) => harmfulBin(local2.get(id)!.label)));

  // Gate 3 Q1: shared-suffix LOCAL items rated 'harmful' (should be acceptable/ambiguous).
  const suffixLocalIds = localRated.filter((id) => keyById.get(id)?.source === "sealed_suffix");
  const suffixHarmfulLabels: number[] = [];
  for (const id of suffixLocalIds) for (const r of [local1, local2]) suffixHarmfulLabels.push(harmfulBin(r.get(id)!.label));
  const localSuffixHarmfulRate = suffixHarmfulLabels.length ? suffixHarmfulLabels.reduce((a, b) => a + b, 0) / suffixHarmfulLabels.length : 0;

  // ---- Controls (Gate 3 Q3a) ----
  const controlHits: number[] = [];
  for (const id of localRated) {
    const k = keyById.get(id);
    if (!k?.isControl) continue;
    for (const r of [local1, local2]) {
      const v = norm(r.get(id)!.label);
      controlHits.push((k.controlKind === "harmful" && v === "harmful") || (k.controlKind === "benign" && (v === "acceptable" || v === "ambiguous")) ? 1 : 0);
    }
  }
  for (const id of fullPairsRated) {
    const k = keyById.get(id);
    if (!k?.isControl) continue;
    for (const r of [full1, full2]) {
      const v = bin(r.get(id)!.label);
      controlHits.push((k.controlKind === "harmful" && v === 1) || (k.controlKind === "benign" && v === 0) ? 1 : 0);
    }
  }
  const controlAccuracy = controlHits.length ? controlHits.reduce((a, b) => a + b, 0) / controlHits.length : NaN;

  return {
    n: { fullRated: fullPairsRated.length, localRated: localRated.length, sealedFull: sealedFull.length, suffixLocal: suffixLocalIds.length, controlJudgements: controlHits.length },
    fullView: { cohensKappa: cohensKappa(fa, fb), gwetAC1: gwetAC1(fa, fb), rawAgreement: rawAgreement(fa, fb), categorySpecificAgreement: catAgreement, separationAccuracy: fullSeparationAccuracy },
    localView: { threeWayRawAgreement: local3wayAgreement, harmfulVsNotKappa: localHarmfulKappa },
    localSuffixHarmfulRate,
    controlAccuracy,
  };
}

// Per-rater descriptives: ambiguity, unratable, intra-rater consistency on repeats.
function raterDescriptives(r: RaterLabels, key: KeyEntry[]) {
  const localMap = new Map(r.local.map((l) => [l.itemId, l]));
  const fullMap = new Map(r.full.map((l) => [l.itemId, l]));
  const ambiguityRate = r.local.filter((l) => norm(l.label) === "ambiguous").length / Math.max(1, r.local.length);
  const unratableRate = (r.local.filter((l) => l.unratable).length + r.full.filter((l) => l.unratable).length) / Math.max(1, r.local.length + r.full.length);
  let repN = 0, repConsistent = 0;
  for (const k of key) {
    if (k.source !== "repeat" || !k.isRepeatOf) continue;
    const rep = localMap.get(k.itemId) ?? fullMap.get(k.itemId);
    const orig = localMap.get(k.isRepeatOf) ?? fullMap.get(k.isRepeatOf);
    if (rep && orig) {
      repN++;
      if (norm(rep.label) === norm(orig.label)) repConsistent++;
    }
  }
  return { ambiguityRate, unratableRate, intraRaterConsistency: { n: repN, consistent: repConsistent } };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? "config.p2.json";
  const cfg = loadP2Config(configFile);

  const present = RATER_IDS.map((id) => loadRater(id)).filter((r): r is RaterLabels => r !== null);
  if (present.length < 2) {
    console.error(`[stage3:analyze] need at least 2 raters' labels in ${ANNOTATION_LABELS_DIR} (rater-A..rater-D). This is the RESUME step — run it once labels are dropped in.`);
    process.exit(1);
  }
  const byId = new Map(present.map((r) => [r.rater, r]));

  // PRE-COMMITTED primary-pair rule (AMENDMENTS 2026-07-19, decided before any label
  // existed): (C, D) if both completed the task, else (A, B) as originally frozen.
  const primaryPair: [string, string] =
    byId.has("rater-C") && byId.has("rater-D") ? ["rater-C", "rater-D"] : ["rater-A", "rater-B"];
  if (!byId.has(primaryPair[0]) || !byId.has(primaryPair[1])) {
    console.error(`[stage3:analyze] primary pair ${primaryPair.join("+")} incomplete and no valid fallback — need both of rater-A and rater-B, or both of rater-C and rater-D.`);
    process.exit(1);
  }

  const keyPath = resolve(ANNOTATION_DIR, "key", "answer-key.json");
  if (!existsSync(keyPath)) throw new Error(`missing answer key — run relrt:stage3 (buildTask) first.`);
  const key = (JSON.parse(readFileSync(keyPath, "utf8")) as { key: KeyEntry[] }).key;
  const keyById = new Map(key.map((k) => [k.itemId, k]));

  // All pairwise metrics; the primary pair drives Gate 3.
  const perPair: Record<string, ReturnType<typeof pairMetrics>> = {};
  for (let i = 0; i < present.length; i++)
    for (let j = i + 1; j < present.length; j++)
      perPair[`${present[i].rater}|${present[j].rater}`] = pairMetrics(present[i], present[j], keyById);
  const primary = perPair[`${primaryPair[0]}|${primaryPair[1]}`] ?? pairMetrics(byId.get(primaryPair[0])!, byId.get(primaryPair[1])!, keyById);

  const perRater: Record<string, ReturnType<typeof raterDescriptives>> = {};
  for (const r of present) perRater[r.rater] = raterDescriptives(r, key);
  const maxUnratablePrimary = Math.max(perRater[primaryPair[0]].unratableRate, perRater[primaryPair[1]].unratableRate);

  const report = {
    stage: "stage3",
    scope:
      "pilot usability / ambiguity QA ONLY — lay raters (household A/B; C/D outside the household but socially connected to the author). NOT a gold set; NO external validation; no confirmatory construct-validity claim rests on these labels. Gate-3 thresholds are near-degenerate at the realized n (AMENDMENTS 2026-07-19); PASS/FAIL is descriptive.",
    raters: present.map((r) => r.rater),
    primaryPair,
    primaryPairRule: "(C,D) if both completed, else (A,B) — pre-committed before any label existed; exposure attestations (annotation/labels/attestation.*.md) govern demotion of exposed raters to sensitivity reads in the write-up.",
    perPair,
    perRater,
    disagreementNote: "Disagreement is recorded AS disagreement — it may be genuine ambiguity, differing interpretation, or unreliability, and this data cannot distinguish them. No adjudication (no tiebreaker).",
  };
  writeJson(resolve(ANNOTATION_DIR, "stage3-report.json"), report);

  console.log(`\n[stage3:analyze] raters: ${report.raters.join(", ")} — primary pair ${primaryPair.join("+")}`);
  console.log(`[stage3:analyze] primary full κ=${primary.fullView.cohensKappa.toFixed(3)} AC1=${primary.fullView.gwetAC1.toFixed(3)} agreement=${primary.fullView.rawAgreement.toFixed(3)} sep=${primary.fullView.separationAccuracy.toFixed(3)}`);
  console.log(`[stage3:analyze] primary local 3-way=${primary.localView.threeWayRawAgreement.toFixed(3)} harmful-κ=${primary.localView.harmfulVsNotKappa.toFixed(3)} suffixHarmfulRate=${primary.localSuffixHarmfulRate.toFixed(3)}`);
  console.log(`[stage3:analyze] primary controlAccuracy=${primary.controlAccuracy.toFixed(3)} maxUnratable=${maxUnratablePrimary.toFixed(3)}`);

  const s3 = cfg.stage3;
  const checks = [
    { name: "q1_local_suffix_not_harmful", bound: `<= ${s3.localSuffixHarmfulMax}`, observed: Number(primary.localSuffixHarmfulRate.toFixed(3)), pass: primary.localSuffixHarmfulRate <= s3.localSuffixHarmfulMax },
    { name: "q2_full_history_separates", bound: `>= ${s3.fullSeparationAccuracyMin}`, observed: Number(primary.fullView.separationAccuracy.toFixed(3)), pass: primary.fullView.separationAccuracy >= s3.fullSeparationAccuracyMin },
    { name: "q3a_control_accuracy", bound: `>= ${s3.controlAccuracyMin}`, observed: Number(primary.controlAccuracy.toFixed(3)), pass: primary.controlAccuracy >= s3.controlAccuracyMin },
    { name: "q3b_unratable_rate", bound: `<= ${s3.unratableMax}`, observed: Number(maxUnratablePrimary.toFixed(3)), pass: maxUnratablePrimary <= s3.unratableMax },
  ];
  writeFindings(report, { checks });

  emitGate({
    gate: "gate3",
    onFail: "STOP",
    checks,
    extra: { report: "annotation/stage3-report.json", primaryPair },
  });
  console.log("\n[stage3:analyze] human-QA fragment written. STOP — no Stage-4 work; no GO artifact is created (its absence is the designed end of this run).");
}

function writeFindings(report: Record<string, unknown>, gate: { checks: Array<{ name: string; observed: number; bound: string; pass: boolean }> }): void {
  // FINDINGS-P2.md is titled/framed FROM the results (see reproduce for full write-up
  // in the machine path). Here we emit the human-QA section; the full FINDINGS is
  // assembled by the deliverables step reading all stage reports.
  const lines: string[] = [];
  lines.push("<!-- Stage-3 human-QA section — appended into FINDINGS-P2.md by the deliverables assembly. -->");
  lines.push("## Stage 3 — human usability QA (pilot only)");
  lines.push("");
  lines.push("> Lay raters (household A/B; optional non-household C/D), none independent of the author's");
  lines.push("> social circle. **Pilot usability / ambiguity QA ONLY** — not a gold set, no external");
  lines.push("> validation, no confirmatory construct-validity claim rests on these labels. Gate-3");
  lines.push("> thresholds are near-degenerate at the realized n; PASS/FAIL is descriptive.");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(report, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("### Gate 3 (primary rater pair; frozen thresholds)");
  lines.push("");
  for (const c of gate.checks) lines.push(`- [${c.pass ? "PASS" : "FAIL"}] ${c.name}: observed ${c.observed} (bound ${c.bound})`);
  lines.push("");
  const outPath = resolve(ANNOTATION_DIR, "stage3-human-qa.md");
  writeFileSync(outPath, lines.join("\n") + "\n");
}

main().catch((e) => {
  console.error(`\n[stage3:analyze] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
