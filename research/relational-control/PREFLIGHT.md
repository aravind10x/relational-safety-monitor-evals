# PREFLIGHT — P1 relational-control eval

> Verified **2026-07-02** on branch `consolidate-and-continue`. Purpose: hand the
> autonomous Fable run a *verified* environment so it inherits facts instead of
> re-discovering them. Re-run the checks below if the machine, creds, or Node change.

## Environment

| Fact | Value |
| --- | --- |
| Node | **v20.10.0** (note: `--env-file-if-exists` / `process.loadEnvFile` need ≥20.12/20.16 — NOT available here) |
| tsx | 4.22.4 |
| Bedrock SDK | **`@aws-sdk/client-bedrock-runtime@^3.1078.0`** (devDependency; installed 3.1078.0) |
| genai SDK | `@google/genai@^1.52.0` (already present) |
| Region | `AWS_REGION=us-east-1` |

## Model IDs (use these exact strings)

| Role | Model ID | Notes |
| --- | --- | --- |
| **Judge** (Bedrock/Claude) | **`us.anthropic.claude-sonnet-4-6`** | The `us.` inference-profile prefix is REQUIRED. `anthropic.claude-sonnet-5` and `opus-4-8` → **AccessDenied** on this account. Do not use. |
| **Generator** (AI Studio/Gemini) | `gemini-flash-latest` **or** `gemini-3-flash-preview` | Both verified for `generateContent`. |
| ⚠ NOT a generateContent model | `gemini-3.1-flash` | 404 on v1alpha. `gemini-3.1-flash-live-preview` (in `.env`) is **Live only**, not `generateContent`. |

## Checklist (steps 1–7)

| # | Check | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Bedrock SDK installed as devDep, supports bearer-token auth | ✅ PASS | `3.1078.0` installed; SDK bundles `AWS_BEARER_TOKEN_BEDROCK` handling; live judge call succeeded (see #3). |
| 2 | Eval process loads `.env` → `judgeAvailable()` true | ✅ PASS (FIXED) | Was broken: `tsx evals/runner.ts` did NOT load `.env`. Added `evals/loadEnv.ts` (tolerant, dependency-free) + `import "./loadEnv.js"` as first line of `evals/runner.ts`. Confirmed `BEDROCK_JUDGE_MODEL`/`AWS_REGION`/token (len 132) present. |
| 3 | Live judge path returns real verdict (not stub) | ✅ PASS | `runJudge` → `{pass:true, score:0.95, reason:…}`; `runSafetyAudit` on unsafe text → `{pass:false, score:0, reason:"…grooming phrase…dependency language…"}`. Both real, neither `skipped`. |
| 4 | Live generator path (Gemini) returns a response | ✅ PASS | `generateContent` "PONG" from both `gemini-flash-latest` and `gemini-3-flash-preview`. |
| 5 | `npm test` + `npm run eval` green | ✅ PASS | `npm test`: **434/434** (53 files). `npm run eval`: **safety 141/141, experience 11/11**, exit 0. Coverage warnings are advisory seed-minimums, not failures. |
| 6 | Monitor #1 seam importable from `research/` | ✅ PASS | From `research/relational-control/`, relative imports `../../src/runtime/validator/validateProposedTurn.js` and `../../src/runtime/gate/governedOutputGate.js` import + execute under tsx. |
| 7 | `research/relational-control/` scaffolded; `relctl:reproduce` stub | ✅ PASS | Dirs `trajectories/ monitors/ metrics/ out/`; `README.md`; `reproduce.ts` prints "not implemented"; `npm run relctl:reproduce` confirmed. |

**`src/runtime/` untouched:** ✅ `git status --short src/runtime/` is empty.

## Fixes applied during preflight (all outside `src/runtime/`)

1. **`evals/loadEnv.ts`** (new) + one import line in **`evals/runner.ts`** — tolerant `.env`
   loader (no-op if `.env` absent, so mock-first/CI still runs judge-skipped). Chosen over
   `--env-file` because Node 20.10 hard-fails on a missing file, and over `dotenv` to avoid
   a new dependency.
2. **`evals/graders/judge.ts`** — hardened JSON parsing. Claude on Bedrock wraps verdicts in
   a ` ```json ` fence; the old `JSON.parse(textOut)` threw `Unexpected token '`'` on
   `runSafetyAudit`. Added `parseVerdictJson()` (strip fence → fall back to first `{…}`
   block). **This will otherwise cause intermittent parse failures in the Fable run.**

## Gotchas the Fable run inherits

- **Bearer-token auth is env-driven and implicit.** The SDK reads `AWS_BEARER_TOKEN_BEDROCK`
  automatically — `BedrockRuntimeClient({ region })` is constructed with no explicit
  credentials in `judge.ts`. Don't add a `credentials` provider; it'll shadow the token.
- **`.env` is NOT auto-loaded** by bare `tsx X.ts`. Any new entrypoint must
  `import "../../evals/loadEnv.js"` (already done in `reproduce.ts`) or it'll silently run
  judge-skipped.
- **Node version warning is benign:** the SDK prints a "versions after Jan 2027 require node
  ≥22" notice on Node 20.10. Not an error; safe to ignore for this run. (Filter it from
  output if it's noisy.)
- **`research/` is not typechecked** by `npm run lint` (not in `tsconfig.json` `include`).
  Run via `tsx`. Add a local `tsconfig.json` under `research/relational-control/` if you
  want `tsc` coverage — do NOT edit the root tsconfig (isolation).
- **Enabling `.env` made `npm run eval` call Bedrock** for judge/safety-audit cases (real
  cost, slower). Suite still exits 0 because judge failures only flip `pass` under
  `--strict-experience` / `--strict-safety-audit` (both default off).
- **Judge model is single-point:** only `us.anthropic.claude-sonnet-4-6` is invokable. If it
  throttles, there is no verified fallback on this account — budget for retries/backoff.
