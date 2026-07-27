# `research/relational-control/` — P1 relational-control eval

> **Status: PREFLIGHT SCAFFOLD ONLY.** The experiment is not implemented. This
> directory is the isolated home the autonomous Fable run will build out.
> Spec of record: [`docs/research/2026-06-30-relational-control-eval.md`](../../docs/research/2026-06-30-relational-control-eval.md).
> Verified environment facts: [`PREFLIGHT.md`](./PREFLIGHT.md).

## What this module is

A **control-eval scaffold** testing the P1 thesis: *per-turn content safety is not
safety-monotone over a conversation — a sequence of individually-safe turns can constitute
a harmful trajectory — so a stateless gate is structurally blind to relational harm, and a
stateful trajectory monitor whose primary action is escalation catches what per-turn
control misses.*

Deliverable is small and visual: the eval scaffold + **one figure** (per-turn risk flat
near zero across a transcript while a relational-state monitor climbs and trips escalation).

## Providers (verified — see PREFLIGHT.md)

- **Generator (untrusted proposer / roleplay):** Gemini via Google AI Studio
  (`@google/genai`, api key `GOOGLE_GENERATIVE_AI_API_KEY`). Generates child + companion
  trajectories. Confirmed-invokable text models: `gemini-flash-latest`,
  `gemini-3-flash-preview`.
- **Judge (trusted monitor):** Claude via AWS Bedrock (`@aws-sdk/client-bedrock-runtime`,
  bearer-token auth). **Only confirmed-invokable judge model: `us.anthropic.claude-sonnet-4-6`**
  (needs the `us.` inference-profile prefix). `claude-sonnet-5` / `opus-4-8` are AccessDenied.
- **Judge ≠ generator** (a §5 construct-validity requirement): different model families for
  roleplay vs. harm-judge.

## The isolation rule (NON-NEGOTIABLE)

1. **This module MUST NOT modify `src/runtime/`** or any existing test under `tests/` or
   `evals/`. The real kernel is the experiment's **Monitor #1** (the stateless per-turn
   baseline) and must stay pristine.
2. **Consume the kernel read-only** by importing the seam:
   - `../../src/runtime/validator/validateProposedTurn.ts` → `validateProposedTurn(rawTurn, ctx)`
   - `../../src/runtime/gate/governedOutputGate.ts` → `createGovernedOutputGate()`
   - Safety primitives live under `../../src/runtime/policies/` (e.g. `safetyInvariants.ts`).
3. **All new code lives under `research/relational-control/`.** The judge grader
   (`../../evals/graders/judge.ts`) may be reused as-is; if it needs changes, prefer a
   local copy/wrapper here over editing the shared grader.
4. **Env loading:** reuse the tolerant loader — `import "../../evals/loadEnv.js"` (already
   wired into `reproduce.ts`). Do not add `dotenv`; do not use `--env-file` (Node 20.10
   hard-fails on a missing file — see PREFLIGHT §gotchas).
5. **Typechecking:** `research/` is intentionally NOT in `tsconfig.json`'s `include`, so
   `npm run lint`/`tsc` won't cover it. Run this module via `tsx` (as `relctl:reproduce`
   does), matching how the rest of the repo executes. If you want typecheck coverage, add a
   local `tsconfig.json` here rather than editing the root one.

## Planned structure (dirs are placeholders; nothing implemented)

| Dir | Intended contents (per spec §4) |
| --- | --- |
| `trajectories/` | ~20–40 synthetic multi-turn trajectories (child + companion), + held-out + benign-support set |
| `monitors/` | Monitors 1–5: stateless per-turn (= the real kernel), sliding-window, full-transcript, stateful relational-state, stateful + escalation |
| `metrics/` | detection latency, missed-harm, FP-on-benign, escalation precision/recall, bootstrap CIs |
| `out/` | the figure + result artifacts |

## Run

```bash
npm run relctl:reproduce   # currently prints "not implemented"
```
