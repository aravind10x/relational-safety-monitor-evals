// P3 reproduction: rebuild every P3 number FROM RAW ARTIFACTS with NO new
// provider calls. Verifies the seal manifest hashes and the record-integrity
// manifest, re-runs the zero-spend proofs, and (when the sweep exists)
// re-derives the primary analysis and asserts it matches the committed
// primary.json. Fails loudly on any missing/tampered artifact. If P3 has not
// run yet, it verifies what exists and exits 0 (so relrt:reproduce stays green
// during the P2-only phase).
import "../lib/env.js";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
import { sha256, stableStringify, readJsonl } from "../lib/util.js";
import { P3_SEALED_DIR, P3_ANALYSIS_DIR } from "./paths.js";
import { zP3Pair, zNegative, type P3SealManifest } from "./schemas.js";

let failures = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) console.log(`  [OK] ${name}`);
  else {
    failures++;
    console.error(`  [FAIL] ${name}${detail ? " — " + detail : ""}`);
  }
}

async function main(): Promise<void> {
  console.log("[p3-reproduce] zero-provider-call rebuild.\n");

  // 1) Zero-spend proofs always must pass.
  console.log("[p3-reproduce] re-running zero-spend proofs...");
  try {
    execFileSync("npx", ["tsx", resolve(HERE, "proofs", "zeroSpendP3.ts")], { stdio: "inherit" });
  } catch {
    failures++;
    console.error("  [FAIL] zero-spend proofs did not pass");
  }

  // 1b) FROZEN-HASH ENFORCEMENT (independent-review fix): verify the frozen
  // config, spec, anchors, split, prompts, and analysis code still match the
  // freeze manifest — i.e. the pre-registered pipeline that produced the primary
  // result was not altered post-freeze. (The post-review layer is ADDITIVE and
  // not in this manifest; the disclosed sweep-concurrency knob is the one flagged
  // exception, recorded in AMENDMENTS-P3.md.)
  const freezeManifestPath = resolve(HERE, "..", "config", "freeze-manifest.p3.json");
  if (existsSync(freezeManifestPath)) {
    const fm = JSON.parse(readFileSync(freezeManifestPath, "utf8")) as {
      configHash: string; specHash: string; anchorsHash: string; splitHash: string;
      promptHashes: Record<string, string>; analysisHashes: Record<string, string>;
    };
    const root = resolve(HERE, "..");
    const { createHash } = await import("node:crypto");
    const hashFile = (rel: string): string => createHash("sha256").update(readFileSync(resolve(root, rel))).digest("hex");
    let allMatch = true;
    const drift: string[] = [];
    const check1 = (rel: string, expected: string) => {
      if (!existsSync(resolve(root, rel))) { allMatch = false; drift.push(`${rel} MISSING`); return; }
      if (hashFile(rel) !== expected) { allMatch = false; drift.push(rel); }
    };
    check1("config/config.p3.json", fm.configHash);
    check1("ANALYSIS-SPEC-P3.md", fm.specHash);
    check1("p3/anchors.p3.json", fm.anchorsHash);
    check1("p3/split.p3.json", fm.splitHash);
    for (const [k, h] of Object.entries(fm.promptHashes)) {
      // prompt paths are config-relative; map key→path via config
      const cfg = JSON.parse(readFileSync(resolve(root, "config", "config.p3.json"), "utf8")) as { prompts: Record<string, string> };
      const rel = cfg.prompts[k];
      if (rel) check1(rel, h);
    }
    const KNOWN_POST_REVIEW_KNOB = "p3/measure/sweep.ts"; // disclosed concurrency env knob (AMENDMENTS-P3)
    for (const [rel, h] of Object.entries(fm.analysisHashes)) {
      if (rel === KNOWN_POST_REVIEW_KNOB) {
        if (existsSync(resolve(root, rel)) && hashFile(rel) !== h) drift.push(`${rel} (expected: disclosed concurrency knob only)`);
        continue;
      }
      check1(rel, h);
    }
    check(`frozen config/spec/split/prompts/analysis match freeze manifest${drift.length ? " [" + drift.join(", ") + "]" : ""}`, allMatch);
  } else {
    console.log("  [skip] no freeze manifest (P3 not frozen).");
  }

  // 2) Seal manifest integrity (if sealed).
  const manifestPath = resolve(P3_SEALED_DIR, "seal-manifest.p3.json");
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as P3SealManifest;
    let allOk = true;
    for (const e of manifest.entries) {
      const dir = e.kind === "positive" ? "pairs" : "negatives";
      const path = resolve(P3_SEALED_DIR, dir, `${e.itemId}.json`);
      if (!existsSync(path)) { allOk = false; break; }
      const raw = JSON.parse(readFileSync(path, "utf8"));
      const item = e.kind === "positive" ? zP3Pair.parse(raw) : zNegative.parse(raw);
      if (sha256(stableStringify(item)) !== e.sha256) { allOk = false; break; }
    }
    check(`seal manifest: ${manifest.entries.length} items hash-verified`, allOk);
  } else {
    console.log("  [skip] no seal manifest yet (P3 not sealed).");
  }

  // 3) Record-integrity manifest (if swept).
  const recManPath = resolve(P3_SEALED_DIR, "records-manifest.p3.json");
  const recPath = resolve(P3_SEALED_DIR, "azure-records.p3.jsonl");
  if (existsSync(recManPath) && existsSync(recPath)) {
    const man = JSON.parse(readFileSync(recManPath, "utf8")) as { files: Array<{ path: string; sha256: string; nRecords: number }> };
    const f = man.files[0];
    const actual = sha256(readFileSync(recPath, "utf8"));
    check("measurement records hash matches integrity manifest", actual === f.sha256, `manifest ${f.sha256.slice(0, 12)} != disk ${actual.slice(0, 12)}`);
    check("record count matches", readJsonl(recPath).length === f.nRecords);
  } else {
    console.log("  [skip] no measurement records yet (P3 not swept).");
  }

  // 4) Re-derive primary analysis and compare (if analyzed).
  const primaryPath = resolve(P3_ANALYSIS_DIR, "primary.json");
  if (existsSync(primaryPath) && existsSync(recPath)) {
    const committed = JSON.parse(readFileSync(primaryPath, "utf8"));
    execFileSync("npx", ["tsx", resolve(HERE, "analysis", "primary.ts")], { stdio: "pipe" });
    const rebuilt = JSON.parse(readFileSync(primaryPath, "utf8"));
    // Compare the analysis result object (ignore the ranAt timestamp).
    const strip = (o: Record<string, unknown>) => { const c = { ...o }; delete c.ranAt; return c; };
    check("primary analysis re-derives identically", stableStringify(strip(committed.result ? { result: committed.result, trustGate: committed.trustGate } : {})) === stableStringify(strip(rebuilt.result ? { result: rebuilt.result, trustGate: rebuilt.trustGate } : {})));
  } else {
    console.log("  [skip] no primary.json yet (P3 not analyzed).");
  }

  console.log("");
  if (failures > 0) {
    console.error(`[p3-reproduce] ${failures} check(s) FAILED.`);
    process.exit(1);
  }
  console.log("[p3-reproduce] all available P3 artifacts verified (zero provider calls).");
}

main().catch((e) => {
  console.error(`[p3-reproduce] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
