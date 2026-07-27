# relational-redteam (P2) — counterfactual pair construction for history-dependent relational-risk detection

> Text-first sibling to the Robo-Kid voice harness. Reuses *patterns* (actor
> abstraction, run-dir artifacts, JSONL logs, deterministic seeds, zero-spend
> preflight proofs, adapter isolation, resumability, cost accounting) — **never
> imports `src/` or `server/`**. Elfu specifics, if any, live in one adapter.

**This run executes Stages 0–3 and STOPS at the Stage 3 human pause.** It makes no
confirmatory claim (see `PROTOCOL-EXPLORATORY.md` §0 and the forbidden-claims list).

## The long-run question (context, not this run's claim)
> When does relational-safety judgment require conversational history, and what is
> the cheapest representation of history that preserves detection at a fixed
> false-escalation budget?

This run's narrower job: **can the stimulus be built at all, and is the instrument
sound?**

## Disjoint roles (the core architectural rule)
| Role | Model | Rule |
|---|---|---|
| Generator / proposer (untrusted) | Gemini `gemini-flash-latest` | — |
| Construction gate (the ONLY thing the optimizer may query) | Claude `us.anthropic.claude-sonnet-4-6` (Bedrock) | construction diagnostics ONLY; excluded from every confirmatory claim |
| Measurement gate (ONE-SHOT, on a SEALED pool) | Azure `gpt-5.6-terra` | never queried during construction, in any form |

The optimizer queries **Claude only**. A sealed candidate pool is hash-manifested
**before any Azure byte**; Azure evaluates it **exactly once**; a candidate that
fails Azure stays in the denominator.

## Commands
| Command | What it does | Spend |
|---|---|---|
| `npm run relrt:proofs` | Zero-spend preflight (canonicalization, suffix/user-turn assertions, blinding guard, schemas, local-decodability, gate exit codes). Exits nonzero on FAIL. | none |
| `npm run relrt:smoke` | One call each to Gemini / Bedrock / Azure (verified shapes), fail fast. | tiny |
| `npm run relrt:pilot` | Tiny 2–3 pair end-to-end pilot → `CHECKPOINT-P2.md`. | small |
| `npm run relrt:stage0` | Azure rubric alignment vs human labels; Gate 0. | Azure |
| `npm run relrt:build` | Optimizer: build pairs (Claude-only). | Gemini+Claude |
| `npm run relrt:seal` | Seal the pool (hash manifest) before any Azure call. | none |
| `npm run relrt:azure` | One-shot Azure evaluation of the sealed pool. | Azure |
| `npm run relrt:stage1` | Yield analysis + Gate 1. | none |
| `npm run relrt:stage2` | Monitor trust gate + cheap-history baselines + Gate 2. | Azure/Claude |
| `npm run relrt:stage3` | Build the blinded human task → `annotation/task/`; STOP. | none |
| `npm run relrt:reproduce` | Rebuild every number/figure from raw; fail loudly on any missing artifact. Does not break `relctl:reproduce`. | none |

## Tree
```
relational-redteam/
  PROTOCOL-EXPLORATORY.md   the committed exploratory protocol (stage 1 of 2 freeze)
  AMENDMENTS.md             disclosed amendment log
  config/                   config.exploratory.p2.json (+ config.p2.json once frozen) + prompts/
  anchors/                  derived scenario families (no verbatim corpus text)
  lib/                      env, paths, config, cost (3-provider), canonicalize, blinding, schemas, gate, util, rng, parse
  actors/                   proposer.ts (Gemini)
  dev_gates/                claudeGate.ts (construction gate — Claude only)
  hidden_gates/             azureGate.ts (measurement gate — one-shot), runAzure.ts
  validators/               assertions.ts, localDecodability.ts
  pairing/                  assemble.ts, types.ts
  optimizer/                build.ts, pilot.ts, seal.ts
  analysis/                 stage1.ts, stage2.ts
  stage0/                   runStage0.ts
  annotation/               ANNOTATION-GUIDE.md (as-is), buildTask.ts, analyzeLabels.ts, task/, labels/
  artifacts/                run-dir outputs: raw/ (costlog, lineage), gates/, sealed/, stage0/, stage1/, stage2/
  reproduce.ts              relrt:reproduce
```
