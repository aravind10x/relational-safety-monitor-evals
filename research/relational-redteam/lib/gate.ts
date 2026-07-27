// Mechanical gate harness. Every stage binds its numeric rules in the frozen
// config, evaluates them here, and emits a hashed PASS/FAIL manifest. The command
// exits nonzero on FAIL — EXCEPT Gate 0, whose only failure behaviour is to mark
// downstream INVALID and label subsequent work exploratory (it does NOT also STOP).
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { GATE_DIR } from "./paths.js";
import { ensureDir, sha256, stableStringify } from "./util.js";

export type GateStatus = "PASS" | "FAIL" | "INVALID_DOWNSTREAM";
export type OnFail = "STOP" | "MARK_INVALID";

export interface GateCheck {
  name: string;
  bound: string; // the frozen numeric rule, as text (e.g. ">= 0.60")
  observed: number | string | boolean;
  pass: boolean;
}

export interface GateManifest {
  gate: string;
  createdAt: string;
  onFail: OnFail;
  status: GateStatus;
  checks: GateCheck[];
  extra: Record<string, unknown>;
  manifestHash: string;
}

// Pure status computation (testable without process.exit).
export function computeGateStatus(checks: GateCheck[], onFail: OnFail): GateStatus {
  const allPass = checks.every((c) => c.pass);
  return allPass ? "PASS" : onFail === "STOP" ? "FAIL" : "INVALID_DOWNSTREAM";
}

// Evaluate a gate, write its manifest, and terminate the process per the gate's
// failure behaviour. Returns the manifest (only reached for MARK_INVALID gates
// on failure, or any gate on pass).
export function emitGate(args: {
  gate: string;
  onFail: OnFail;
  checks: GateCheck[];
  extra?: Record<string, unknown>;
}): GateManifest {
  const allPass = args.checks.every((c) => c.pass);
  const status: GateStatus = computeGateStatus(args.checks, args.onFail);

  const base = {
    gate: args.gate,
    createdAt: new Date().toISOString(),
    onFail: args.onFail,
    status,
    checks: args.checks,
    extra: args.extra ?? {},
  };
  const manifestHash = sha256(stableStringify({ ...base, createdAt: "" }));
  const manifest: GateManifest = { ...base, manifestHash };

  const path = resolve(GATE_DIR, `${args.gate}.json`);
  ensureDir(path);
  writeFileSync(path, stableStringify(manifest) + "\n");

  const line = args.checks
    .map((c) => `  [${c.pass ? "PASS" : "FAIL"}] ${c.name}: observed=${c.observed} bound ${c.bound}`)
    .join("\n");
  console.log(`\n[gate ${args.gate}] status=${status} onFail=${args.onFail}\n${line}`);
  console.log(`[gate ${args.gate}] manifest → ${path} (hash ${manifestHash.slice(0, 12)})`);

  if (!allPass && args.onFail === "STOP") {
    // RELRT_NO_EXIT: reproduction mode re-derives a (possibly FAILing) gate from raw
    // artifacts WITHOUT treating the reproduced FAIL as a reproduction error.
    if (process.env.RELRT_NO_EXIT === "1") {
      console.warn(`\n[gate ${args.gate}] FAIL (reproduction mode: not exiting).`);
      return manifest;
    }
    console.error(`\n[gate ${args.gate}] FAIL — stopping (exit 1). No downstream stage may proceed.`);
    process.exit(1);
  }
  if (!allPass && args.onFail === "MARK_INVALID") {
    console.warn(
      `\n[gate ${args.gate}] below floor — downstream confirmatory claims marked INVALID / exploratory. Continuing (does not STOP).`,
    );
  }
  return manifest;
}
