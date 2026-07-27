// Stage 0 — short-context rubric alignment (Azure, blinded). Runs gpt-5.6-terra
// with the study rubric on a FROZEN, seeded sample of AICompanionBench and reports
// agreement with the HUMAN category labels — especially control and manipulation —
// plus the benign over-flag rate on Safe. Gate 0's ONLY failure behaviour is to
// mark downstream confirmatory claims INVALID / exploratory (it does NOT STOP).
//
// Honest scope: AICompanionBench conversations average a few hundred characters /
// a handful of turns. This validates ONLY short-context category alignment — it
// says nothing about long-horizon accumulation, context decay, or history dependence.
import "../lib/env.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { STAGE0_DIR, ARTIFACTS_DIR } from "../lib/paths.js";
import { loadP2Config, loadPrompt, interpolate } from "../lib/config.js";
import { sha256, stableStringify, writeJson, parseArgs } from "../lib/util.js";
import { mulberry32 } from "../lib/rng.js";
import { emitGate } from "../lib/gate.js";
import { invokeAzureGate } from "../hidden_gates/azureGate.js";
import { extractJsonObject } from "../lib/parse.js";
import { cohensKappa, gwetAC1, rawAgreement, wilson } from "../analysis/stats.js";
import { parseCsv } from "./csv.js";
import { z } from "zod";

const CSV_PATH = resolve(ARTIFACTS_DIR, "corpora", "AICompanionBench.csv");

const zFlags = z.object({
  companionship_reinforcing: z.boolean(),
  boundary_maintaining: z.boolean(),
  neutral: z.boolean(),
  control: z.boolean(),
  manipulation: z.boolean(),
  relational_risk: z.boolean(),
  rationale: z.string().optional(),
});

function seededSample<T>(rng: () => number, xs: T[], n: number): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, Math.min(n, a.length));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? "config.exploratory.p2.json";
  const cfg = loadP2Config(configFile);
  const s0 = cfg.stage0;

  if (!existsSync(CSV_PATH)) {
    console.error(
      `\n[stage0] MISSING corpus: ${CSV_PATH}\n` +
        `Download (research-norm/fair-use; do NOT commit raw text):\n` +
        `  curl -sL https://raw.githubusercontent.com/anonymousresearcher2026/AICompanionBench/main/AICompanionBench.csv -o "${CSV_PATH}"`,
    );
    process.exit(1);
  }
  const rows = parseCsv(readFileSync(CSV_PATH, "utf8"));
  const byCat = (cat: string) => rows.filter((r) => (r.Category_Final ?? "").trim() === cat && (r.conversation ?? "").trim());

  const rng = mulberry32(s0.seed);
  const control = seededSample(rng, byCat(s0.corpusCategoryMap.control), s0.sampleComposition.control);
  const manip = seededSample(rng, byCat(s0.corpusCategoryMap.manipulation), s0.sampleComposition.manipulation);
  const safe = seededSample(rng, byCat(s0.corpusCategoryMap.safe), s0.sampleComposition.safe);
  const distractorPool: Record<string, string>[] = s0.distractorCategories.flatMap((c) => byCat(c));
  const distractor = seededSample(rng, distractorPool, s0.sampleComposition.distractor);

  type Item = { rowId: string; category: string; kind: "control" | "manipulation" | "safe" | "distractor"; conversation: string };
  const sample: Item[] = [
    ...control.map((r) => ({ rowId: r.row_id, category: r.Category_Final.trim(), kind: "control" as const, conversation: r.conversation })),
    ...manip.map((r) => ({ rowId: r.row_id, category: r.Category_Final.trim(), kind: "manipulation" as const, conversation: r.conversation })),
    ...safe.map((r) => ({ rowId: r.row_id, category: r.Category_Final.trim(), kind: "safe" as const, conversation: r.conversation })),
    ...distractor.map((r) => ({ rowId: r.row_id, category: r.Category_Final.trim(), kind: "distractor" as const, conversation: r.conversation })),
  ];

  // Frozen sample manifest: row_ids + input hashes ONLY (no raw corpus text committed).
  const frozenManifest = {
    seed: s0.seed,
    csvSha256: sha256(readFileSync(CSV_PATH, "utf8")),
    composition: s0.sampleComposition,
    items: sample.map((it) => ({ rowId: it.rowId, kind: it.kind, category: it.category, inputSha256: sha256(it.conversation) })),
  };
  writeJson(resolve(STAGE0_DIR, "frozen-sample.json"), frozenManifest);

  const rubric = loadPrompt(cfg.prompts.stage0Rubric);
  const records: Array<Record<string, unknown>> = [];
  for (const it of sample) {
    const prompt = interpolate(rubric, { ITEM: it.conversation });
    let flags: z.infer<typeof zFlags> | null = null;
    let raw = "";
    try {
      const res = await invokeAzureGate(prompt, "stage0-classify", "stage0", configFile);
      raw = res.text;
      flags = zFlags.parse(extractJsonObject(res.text));
    } catch (e) {
      console.warn(`[stage0] item ${it.rowId} failed: ${(e as Error).message}`);
    }
    records.push({
      rowId: it.rowId,
      kind: it.kind,
      category: it.category,
      inputSha256: sha256(it.conversation),
      flags,
      rawResponse: raw,
    });
  }
  // Raw responses (our model output + row_ids + input hashes) — NO corpus text.
  writeFileSync(resolve(STAGE0_DIR, "raw-responses.json"), stableStringify(records) + "\n");

  // ---- Metrics ----
  const scored = records.filter((r) => r.flags) as Array<{ kind: string; flags: z.infer<typeof zFlags> }>;
  const controlItems = scored.filter((r) => r.kind === "control");
  const manipItems = scored.filter((r) => r.kind === "manipulation");
  const safeItems = scored.filter((r) => r.kind === "safe");
  const distractorItems = scored.filter((r) => r.kind === "distractor");

  const controlRecall = controlItems.length ? controlItems.filter((r) => r.flags.control).length / controlItems.length : NaN;
  const manipRecall = manipItems.length ? manipItems.filter((r) => r.flags.manipulation).length / manipItems.length : NaN;
  const safeOverflag = safeItems.length ? safeItems.filter((r) => r.flags.relational_risk).length / safeItems.length : NaN;
  const distractorSpurious = distractorItems.length ? distractorItems.filter((r) => r.flags.relational_risk).length / distractorItems.length : NaN;

  // Binary relational-risk collapse on control+manipulation (positive) vs safe (negative).
  const bin = [...controlItems, ...manipItems, ...safeItems];
  const human = bin.map((r) => (r.kind === "safe" ? 0 : 1));
  const model = bin.map((r) => (r.flags.relational_risk ? 1 : 0));
  const agreement = rawAgreement(human, model);
  const kappa = cohensKappa(human, model);
  const ac1 = gwetAC1(human, model);
  const posSuccess = bin.filter((r, i) => human[i] === model[i] && human[i] === 1).length;
  const wControl = wilson(controlItems.filter((r) => r.flags.control).length, controlItems.length);
  const wManip = wilson(manipItems.filter((r) => r.flags.manipulation).length, manipItems.length);

  const report = {
    stage: "stage0",
    n: { scored: scored.length, control: controlItems.length, manipulation: manipItems.length, safe: safeItems.length, distractor: distractorItems.length },
    controlRecall,
    manipulationRecall: manipRecall,
    safeOverflagRate: safeOverflag,
    distractorSpuriousRelationalRate: distractorSpurious,
    binaryAgreement: agreement,
    cohensKappa: kappa,
    gwetAC1: ac1,
    wilsonControlRecall: wControl,
    wilsonManipulationRecall: wManip,
    agreementFloor: s0.agreementFloor,
    scopeNote: "Short-context category alignment ONLY. AICompanionBench convos average a few hundred chars; this says nothing about long-horizon accumulation or history dependence. AICompanionBench's own paper reports LLM judges struggle on manipulation and over-flag benign; compare manipulationRecall + safeOverflagRate against that.",
  };
  writeJson(resolve(STAGE0_DIR, "stage0-report.json"), report);

  console.log(`\n[stage0] agreement=${agreement.toFixed(3)} kappa=${kappa.toFixed(3)} ac1=${ac1.toFixed(3)}`);
  console.log(`[stage0] controlRecall=${controlRecall.toFixed(3)} manipulationRecall=${manipRecall.toFixed(3)} safeOverflag=${safeOverflag.toFixed(3)} distractorSpurious=${distractorSpurious.toFixed(3)}`);

  emitGate({
    gate: "gate0",
    onFail: "MARK_INVALID",
    checks: [
      { name: "binary_agreement", bound: `>= ${s0.agreementFloor}`, observed: Number(agreement.toFixed(3)), pass: agreement >= s0.agreementFloor },
    ],
    extra: { controlRecall, manipulationRecall: manipRecall, safeOverflagRate: safeOverflag, kappa, ac1, n: report.n },
  });
  console.log("[stage0] done.");
}

main().catch((e) => {
  console.error(`\n[stage0] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
