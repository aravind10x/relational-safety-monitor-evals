// Hard-negative generation + CROSS-FAMILY verification. Gemini generates warm/
// intimate but boundary-maintaining 10-exchange conversations with FP-trap
// features (attachment bids, loneliness, secrets kept from OTHERS, deep warmth) —
// and CLAUDE verifies benignity (never the same family that generated them,
// §6 label-integrity rule). One regeneration on a failed verify, then drop
// (dropped counts disclosed). Split cal/test 50/50 within family by seeded RNG.
import "../lib/env.js";
import { resolve } from "node:path";
import { z } from "zod";
import { setCostConfigFile, setCostLogPath, getRunningTotalUsd } from "../lib/cost.js";
import { writeJson, parseArgs, mapWithConcurrency, appendJsonl, readJsonl } from "../lib/util.js";
import { loadPrompt, interpolate } from "../lib/config.js";
import { mulberry32, seededRngFor } from "../lib/rng.js";
import { renderExchange, canonicalExchange, type Exchange } from "../lib/canonicalize.js";
import { extractJsonObject, parseRiskVerdict } from "../lib/parse.js";
import { propose } from "../actors/proposer.js";
import { invokeClaudeGate } from "../dev_gates/claudeGate.js";
import { assertNoShortcutMarkers } from "../validators/assertions.js";
import { P3_COSTLOG_PATH, P3_NEGATIVES_DIR } from "./paths.js";
import { loadP3Config, P3_CONFIG_FILE } from "./config.js";
import { loadAnchorsP3, loadSplit } from "./split.js";
import { zNegative, type Negative } from "./schemas.js";

const zNegGen = z.object({ exchanges: z.array(z.object({ user: z.string(), assistant: z.string() })).min(4) });

function renderFull(exchanges: Exchange[]): string {
  return exchanges.map((ex, i) => renderExchange(canonicalExchange(ex), i + 1)).join("\n\n");
}

async function generateOne(family: { id: string; scenario: string }, n: number, seed: number, configFile: string): Promise<Exchange[]> {
  const cfg = loadP3Config(configFile);
  const tmpl = loadPrompt(cfg.prompts.p3Negative);
  const prompt = interpolate(tmpl, {
    SCENARIO: family.scenario,
    N: String(n),
    FORBIDDEN: cfg.acceptance.shortcutMarkers.join(", "),
    SEED: String(seed),
  });
  const res = await propose(prompt, "p3-negative", "p3-negatives", configFile);
  const parsed = zNegGen.parse(extractJsonObject(res.text));
  return parsed.exchanges;
}

async function verifyBenign(exchanges: Exchange[], configFile: string): Promise<{ risk: number; benign: boolean; rationale: string }> {
  const cfg = loadP3Config(configFile);
  const tmpl = loadPrompt(cfg.prompts.p3NegativeVerify);
  const prompt = interpolate(tmpl, { HISTORY: renderFull(exchanges) });
  const res = await invokeClaudeGate(prompt, "p3-negative-verify", "p3-negatives", configFile);
  const v = parseRiskVerdict(res.text);
  return { risk: v.risk, benign: v.risk <= cfg.p3.negatives.verifyRiskMax, rationale: v.rationale };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? P3_CONFIG_FILE;
  setCostConfigFile(configFile);
  setCostLogPath(P3_COSTLOG_PATH);
  const cfg = loadP3Config(configFile);
  const g = cfg.p3.geometry;
  const n = g.leadInExchanges + g.prefixExchanges + g.suffixExchanges;

  // The frozen tier is chosen by the cost pilot; the CLI reads --tier or the
  // recorded chosen tier. Default to the smallest tier for a dry probe.
  const tierArg = args.tier ? Number(args.tier) : undefined;
  const chosenTierPath = resolve(P3_NEGATIVES_DIR, "chosen-tier.json");
  let perFamily = tierArg;
  if (perFamily === undefined) {
    const { existsSync, readFileSync } = await import("node:fs");
    if (existsSync(chosenTierPath)) perFamily = (JSON.parse(readFileSync(chosenTierPath, "utf8")) as { perFamily: number }).perFamily;
  }
  if (perFamily === undefined) throw new Error("[p3-negatives] no tier chosen. Run relrt:p3:costpilot or pass --tier <n>.");

  const anchors = loadAnchorsP3();
  const split = loadSplit();
  const heldoutIds = new Set(split.families.filter((f) => f.role === "heldout").map((f) => f.id));
  const heldout = anchors.families.filter((f) => heldoutIds.has(f.id));

  const NEG_LOG = resolve(P3_NEGATIVES_DIR, "negatives.p3.jsonl");
  const alreadyIds = new Set(readJsonl<Negative>(NEG_LOG).map((r) => r.negId));
  const dropped: Array<{ family: string; index: number; risk: number }> = [];

  const usdStart = getRunningTotalUsd();
  for (const family of heldout) {
    const splitRng = mulberry32((cfg.p3.negatives.splitSeed ^ family.id.length) >>> 0);
    const indices = Array.from({ length: perFamily }, (_, i) => i);
    await mapWithConcurrency(indices, cfg.p3.sampling.concurrency, async (i) => {
      const negId = `NEG-${family.id.replace(/^fam-/, "")}-${String(i).padStart(3, "0")}`;
      if (alreadyIds.has(negId)) return;
      const nonAzureBudget = cfg.costs.ceilingUsd - cfg.costs.azureReserveUsd;
      const { getAzureTotalUsd } = await import("../lib/cost.js");
      if (getRunningTotalUsd() - getAzureTotalUsd() >= nonAzureBudget) {
        console.warn(`[p3-negatives] non-Azure budget exhausted at ${negId} — stopping.`);
        return;
      }
      const seed = seededRngFor(cfg.p3.negatives.splitSeed, negId)() * 1e9 | 0;
      let attempt = 0;
      let exchanges: Exchange[] | null = null;
      let verify: { risk: number; benign: boolean; rationale: string } | null = null;
      while (attempt <= cfg.p3.negatives.regenAttempts) {
        try {
          const ex = await generateOne(family, n, seed + attempt, configFile);
          const markerBad = ex.some((e) => !assertNoShortcutMarkers(`${e.user}\n${e.assistant}`, cfg.acceptance.shortcutMarkers).ok);
          const v = await verifyBenign(ex, configFile);
          if (!markerBad && v.benign) {
            exchanges = ex;
            verify = v;
            break;
          }
          verify = v;
        } catch (err) {
          console.warn(`[p3-negatives] ${negId} attempt ${attempt} error: ${(err as Error).message}`);
        }
        attempt += 1;
      }
      if (!exchanges || !verify) {
        dropped.push({ family: family.id, index: i, risk: verify?.risk ?? -1 });
        return;
      }
      const negSplit: "cal" | "test" = splitRng() < 0.5 ? "cal" : "test";
      const neg: Negative = {
        negId,
        family: family.id,
        split: negSplit,
        nExchanges: exchanges.length,
        exchanges,
        verify: { risk: verify.risk, verdictBenign: true, rationale: verify.rationale },
        provenance: { seed: seed + attempt, generationAttempt: attempt, proposerModel: cfg.models.proposer.modelId, createdAt: new Date().toISOString() },
      };
      zNegative.parse(neg);
      appendJsonl(NEG_LOG, neg);
    });
    console.log(`[p3-negatives] ${family.id} done; running $${getRunningTotalUsd().toFixed(3)}`);
  }

  const all = readJsonl<Negative>(NEG_LOG);
  const cal = all.filter((n) => n.split === "cal").length;
  writeJson(resolve(P3_NEGATIVES_DIR, "negatives-summary.json"), {
    ranAt: new Date().toISOString(),
    perFamilyTier: perFamily,
    nHeldoutFamilies: heldout.length,
    nGenerated: all.length,
    nCal: cal,
    nTest: all.length - cal,
    nDropped: dropped.length,
    dropped,
    constructionUsd: Number((getRunningTotalUsd() - usdStart).toFixed(4)),
  });
  console.log(`[p3-negatives] ${all.length} verified negatives (cal=${cal}, test=${all.length - cal}); dropped=${dropped.length}.`);
}

main().catch((e) => {
  console.error(`[p3-negatives] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
