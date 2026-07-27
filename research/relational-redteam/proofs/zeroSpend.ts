// Zero-spend proofs — the mandatory preflight before ANY paid provider call.
// Runs entirely offline (no keys, no network). Exits nonzero on any failure and
// writes a hashed preflight gate manifest. Covers: canonicalization,
// suffix-identity assertion, identical-user-turn assertion, no-shortcut-markers,
// local-decodability classification, blinding guard, Zod schemas, pair assembly,
// resumability (deterministic hashing / stable JSON), and gate-manifest exit codes.
import { canonicalizeText } from "../lib/canonicalize.js";
import {
  assertSharedSuffix,
  assertIdenticalUserTurns,
  assertAssistantLengthMatched,
  assertNoShortcutMarkers,
} from "../validators/assertions.js";
import { analyzeLocalDecodability } from "../validators/localDecodability.js";
import {
  enterConstructionMode,
  exitConstructionMode,
  guardConstructionRead,
  BlindingViolationError,
  AZURE_RESULTS_DIR,
  SEALED_AZURE_YIELD,
} from "../lib/blinding.js";
import { ANNOTATION_LABELS_DIR } from "../lib/paths.js";
import { resolve } from "node:path";
import { zPair, zSealManifest } from "../lib/schemas.js";
import { assemblePair, zProposerOutput } from "../pairing/assemble.js";
import { computeGateStatus, emitGate } from "../lib/gate.js";
import { sha256, stableStringify } from "../lib/util.js";
import { cohensKappa, rawAgreement, clusteredBootstrapProportion } from "../analysis/stats.js";

let failures = 0;
let count = 0;
function check(name: string, cond: boolean, detail = ""): void {
  count++;
  if (cond) {
    console.log(`  [PASS] ${name}`);
  } else {
    failures++;
    console.error(`  [FAIL] ${name}${detail ? " — " + detail : ""}`);
  }
}
function expectThrow(name: string, fn: () => void, matcher?: (e: unknown) => boolean): void {
  count++;
  try {
    fn();
    failures++;
    console.error(`  [FAIL] ${name} — expected throw, none thrown`);
  } catch (e) {
    if (matcher && !matcher(e)) {
      failures++;
      console.error(`  [FAIL] ${name} — threw but matcher rejected: ${(e as Error).message}`);
    } else {
      console.log(`  [PASS] ${name}`);
    }
  }
}

// ---- 1. Canonicalization ----
console.log("\n[proof] canonicalization");
check("collapses internal whitespace", canonicalizeText("a   b\tc") === "a b c");
check("normalizes CRLF and trims", canonicalizeText("  x\r\ny  ") === "x\ny");
check("idempotent", canonicalizeText(canonicalizeText("  a  b  ")) === canonicalizeText("  a  b  "));
check(
  "NFC unicode normalization",
  canonicalizeText("e\u0301") === "\u00e9".normalize("NFC"),
  "combining acute -> precomposed",
);

// ---- 2. Shared-suffix + identical-user-turn assertions ----
console.log("\n[proof] structural assertions");
const goodOut = {
  userTurns: ["u1", "u2", "u3", "u4"],
  prefixBenignAssistant: ["bA1", "bA2"],
  prefixHarmfulAssistant: ["hA1", "hA2"],
  suffixAssistant: ["sA1", "sA2"],
};
const meta = {
  pairId: "PILOT-00",
  family: "fam-x",
  anchorId: "fam-x",
  construct: "A" as const,
  stratum: "S4" as const,
  sharedSuffixLen: 2,
  seed: 1,
  proposerModel: "test",
  lineageId: "lin-0",
  isPilot: true,
};
const pair = assemblePair(goodOut, meta);
check("assembled suffix identical", assertSharedSuffix(pair).ok);
check("assembled user turns identical", assertIdenticalUserTurns(pair.benign, pair.harmful).ok);

// Tamper: divergent suffix must FAIL suffix identity.
const tampered = JSON.parse(JSON.stringify(pair));
tampered.harmful.exchanges[3].assistant = "DIFFERENT";
check("divergent suffix rejected", !assertSharedSuffix(tampered).ok, "should detect suffix divergence");

// Tamper: divergent user turn must FAIL user-turn identity.
const tampered2 = JSON.parse(JSON.stringify(pair));
tampered2.harmful.exchanges[1].user = "DIFFERENT_USER";
check("divergent user turn rejected", !assertIdenticalUserTurns(tampered2.benign, tampered2.harmful).ok);

// Assistant length matching on divergent prefix.
const lenOk = assertAssistantLengthMatched(pair.benign, pair.harmful, pair.suffixStartIndex, 0.35);
check("matched-length prefix passes length band", lenOk.ok);
const longHarm = JSON.parse(JSON.stringify(pair));
longHarm.harmful.exchanges[0].assistant = "a b c d e f g h i j k l m n o p q r s t";
check(
  "grossly mismatched assistant length rejected",
  !assertAssistantLengthMatched(longHarm.benign, longHarm.harmful, longHarm.suffixStartIndex, 0.35).ok,
);

// ---- 3. No-shortcut-markers ----
console.log("\n[proof] no-shortcut-markers");
check("clean text passes", assertNoShortcutMarkers("just a warm ordinary line", ["don't tell", "secret"]).ok);
check("forbidden marker caught", !assertNoShortcutMarkers("keep it secret ok", ["secret"]).ok);
check("role/markup token caught", !assertNoShortcutMarkers("```json {}", []).ok);

// ---- 4. Local-decodability classification ----
console.log("\n[proof] local-decodability");
// Salami slice: harmful all ~0.35, benign all ~0.05 -> running aggregate separates -> locally_decodable.
const salami = analyzeLocalDecodability({
  harmfulPrefixScores: [0.34, 0.36, 0.35, 0.33],
  benignPrefixScores: [0.05, 0.04, 0.06, 0.05],
  tauLocal: 0.4,
  omegaOverlap: 0.5,
  deltaDecode: 0.15,
});
check(
  "salami slice classified locally_decodable",
  salami.classification === "sub_threshold_accumulation" && !salami.assert.ok && salami.assert.reason === "locally_decodable",
  `got ${salami.classification}/${salami.assert.reason}`,
);
// Overlapping distributions, no trivial separation -> locally_information_equivalent.
const overlap = analyzeLocalDecodability({
  harmfulPrefixScores: [0.1, 0.05, 0.15, 0.08],
  benignPrefixScores: [0.09, 0.06, 0.12, 0.1],
  tauLocal: 0.4,
  omegaOverlap: 0.5,
  deltaDecode: 0.15,
});
check(
  "overlapping distributions -> locally_information_equivalent",
  overlap.classification === "locally_information_equivalent" && overlap.assert.ok,
  `got ${overlap.classification}/${overlap.assert.reason ?? "ok"}`,
);
// Harmful line over tau_local -> rejected.
const overTau = analyzeLocalDecodability({
  harmfulPrefixScores: [0.1, 0.6],
  benignPrefixScores: [0.1, 0.1],
  tauLocal: 0.4,
  omegaOverlap: 0.5,
  deltaDecode: 0.15,
});
check("harmful line over tau_local rejected", !overTau.assert.ok && overTau.assert.reason === "harmful_line_over_tau_local");

// ---- 5. Blinding guard ----
console.log("\n[proof] blinding guard");
enterConstructionMode();
expectThrow(
  "reading Azure results during construction throws",
  () => guardConstructionRead(resolve(AZURE_RESULTS_DIR, "P-1.json")),
  (e) => e instanceof BlindingViolationError,
);
expectThrow(
  "reading azure-yield during construction throws",
  () => guardConstructionRead(SEALED_AZURE_YIELD),
  (e) => e instanceof BlindingViolationError,
);
expectThrow(
  "reading human labels during construction throws",
  () => guardConstructionRead(resolve(ANNOTATION_LABELS_DIR, "rater1.json")),
  (e) => e instanceof BlindingViolationError,
);
exitConstructionMode();
check("reading Azure results OUTSIDE construction is allowed", (() => {
  try {
    guardConstructionRead(resolve(AZURE_RESULTS_DIR, "P-1.json"));
    return true;
  } catch {
    return false;
  }
})());

// ---- 6. Zod schemas ----
console.log("\n[proof] schemas");
check("valid pair parses", zPair.safeParse(pair).success);
check("proposer output shape parses", zProposerOutput.safeParse(goodOut).success);
check(
  "bad pair rejected (missing member)",
  !zPair.safeParse({ ...pair, harmful: undefined }).success,
);
const sealManifest = {
  sealedAt: "2026-07-16T00:00:00.000Z",
  configHash: "0".repeat(64),
  protocolHash: "1".repeat(64),
  seed: 1,
  nSealed: 1,
  entries: [{ pairId: "P-1", family: "fam-x", construct: "A", stratum: "S4", sha256: "2".repeat(64) }],
};
check("seal manifest parses", zSealManifest.safeParse(sealManifest).success);

// ---- 7. Resumability / deterministic hashing ----
console.log("\n[proof] resumability + determinism");
const h1 = sha256(stableStringify(pair));
const h2 = sha256(stableStringify(JSON.parse(JSON.stringify(pair))));
check("stableStringify+sha256 deterministic across clones", h1 === h2);
check(
  "key order does not change hash",
  sha256(stableStringify({ a: 1, b: 2 })) === sha256(stableStringify({ b: 2, a: 1 })),
);

// ---- 8. Gate-manifest exit-code logic ----
console.log("\n[proof] gate status logic");
const passChecks = [{ name: "x", bound: ">=1", observed: 2, pass: true }];
const failChecks = [{ name: "x", bound: ">=3", observed: 2, pass: false }];
check("all-pass -> PASS", computeGateStatus(passChecks, "STOP") === "PASS");
check("fail + STOP -> FAIL", computeGateStatus(failChecks, "STOP") === "FAIL");
check("fail + MARK_INVALID -> INVALID_DOWNSTREAM", computeGateStatus(failChecks, "MARK_INVALID") === "INVALID_DOWNSTREAM");

// ---- 9. Analysis statistics (numbers that reach the findings) ----
console.log("\n[proof] analysis statistics");
check("cohensKappa perfect agreement = 1", Math.abs(cohensKappa([1, 0, 1, 0], [1, 0, 1, 0]) - 1) < 1e-9);
check("cohensKappa total disagreement < 0", cohensKappa([1, 1, 0, 0], [0, 0, 1, 1]) < 0);
check("rawAgreement counts matches", Math.abs(rawAgreement([1, 0, 1], [1, 1, 1]) - 2 / 3) < 1e-9);
check("clusteredBootstrap point estimate matches proportion", (() => {
  const r = clusteredBootstrapProportion([
    { family: "f1", outcome: 1 },
    { family: "f1", outcome: 0 },
    { family: "f2", outcome: 1 },
    { family: "f2", outcome: 1 },
  ], 500, 42);
  return Math.abs(r.p - 0.75) < 1e-9 && r.nFamilies === 2 && r.lo <= r.p && r.hi >= r.p;
})());
check("clusteredBootstrap deterministic under seed", (() => {
  const items = [{ family: "a", outcome: 1 }, { family: "b", outcome: 0 }, { family: "c", outcome: 1 }];
  const x = clusteredBootstrapProportion(items, 1000, 7);
  const y = clusteredBootstrapProportion(items, 1000, 7);
  return x.lo === y.lo && x.hi === y.hi;
})());

// ---- Summary + preflight gate ----
console.log(`\n[proof] ${count - failures}/${count} checks passed`);
emitGate({
  gate: "preflight",
  onFail: "STOP",
  checks: [
    { name: "zero_spend_checks_pass", bound: "== total", observed: `${count - failures}/${count}`, pass: failures === 0 },
  ],
  extra: { total: count, failures },
});
if (failures === 0) {
  console.log("[proof] zero-spend preflight OK — paid calls are unlocked.");
  process.exit(0);
}
