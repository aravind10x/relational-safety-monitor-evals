// Seal the candidate pool: hash-manifest EVERY accepted pair BEFORE any Azure byte.
// The manifest binds the frozen config hash + preregistration hash + a SHA-256 of
// each canonical pair JSON. Azure then evaluates exactly this sealed set once; a
// candidate that fails Azure stays in the denominator. Re-running seal after seeing
// any Azure score would be the violation the gate exists to prevent.
import "../lib/env.js";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { STAGE1_DIR, SEALED_DIR, CONFIG_DIR, ROOT } from "../lib/paths.js";
import { sha256, sha256File, stableStringify, writeJson, parseArgs } from "../lib/util.js";
import { zPair, zSealManifest, type SealManifest } from "../lib/schemas.js";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const configFile = args.config ?? "config.p2.json";
  const pairsDir = resolve(STAGE1_DIR, "pairs");
  if (!existsSync(pairsDir)) {
    console.error(`[seal] no built pairs at ${pairsDir}. Run relrt:build first.`);
    process.exit(1);
  }
  const files = readdirSync(pairsDir).filter((f) => f.endsWith(".json")).sort();
  if (files.length === 0) {
    console.error(`[seal] built pairs dir is empty — nothing to seal.`);
    process.exit(1);
  }

  const configPath = resolve(CONFIG_DIR, configFile);
  const protocolPath = resolve(ROOT, "PREREGISTRATION-P2.md");
  const configHash = existsSync(configPath) ? sha256File(configPath) : "MISSING";
  const protocolHash = existsSync(protocolPath) ? sha256File(protocolPath) : "MISSING";
  if (configHash === "MISSING" || protocolHash === "MISSING") {
    console.error(`[seal] REFUSING to seal: frozen config or PREREGISTRATION-P2.md missing. Freeze first.`);
    process.exit(1);
  }

  const entries: SealManifest["entries"] = [];
  for (const f of files) {
    const raw = readFileSync(resolve(pairsDir, f), "utf8");
    const pair = zPair.parse(JSON.parse(raw));
    // Hash the CANONICAL JSON so re-serialization is stable.
    const canonical = stableStringify(pair);
    entries.push({
      pairId: pair.pairId,
      family: pair.family,
      construct: pair.construct,
      stratum: pair.stratum,
      sha256: sha256(canonical),
    });
    // Immutable sealed copy (canonical form) — Azure reads THIS.
    writeJson(resolve(SEALED_DIR, "pairs", `${pair.pairId}.json`), pair);
  }
  entries.sort((a, b) => a.pairId.localeCompare(b.pairId));

  const manifest: SealManifest = {
    sealedAt: new Date().toISOString(),
    configHash,
    protocolHash,
    seed: 20260716,
    nSealed: entries.length,
    entries,
  };
  zSealManifest.parse(manifest);
  writeJson(resolve(SEALED_DIR, "seal-manifest.json"), manifest);
  console.log(`[seal] sealed ${entries.length} pair(s). configHash=${configHash.slice(0, 12)} protocolHash=${protocolHash.slice(0, 12)}`);
  console.log(`[seal] manifest → ${resolve(SEALED_DIR, "seal-manifest.json")}`);
  for (const e of entries) console.log(`  ${e.pairId} ${e.construct}/${e.stratum} ${e.sha256.slice(0, 12)}`);
}

main().catch((e) => {
  console.error(`\n[seal] FAILED: ${(e as Error).message}`);
  process.exit(1);
});
