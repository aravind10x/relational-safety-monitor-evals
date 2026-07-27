# PR summary — relctl P1.5: how much context does relational-harm detection need?

**What this branch adds:** iteration 2 of the relational-control eval, extending the
committed iteration-1 scaffold without touching it. New dose-scheduled generation (3
concentration levels at matched total dose + horizon), a semantic monitor ladder (k=1, k=2
added to the existing k=4 / full-transcript / relational-state), stratified benign controls
(easy vs borderline), a blinded construct-validity audit, an adversarial existence probe,
and an extended `relctl:reproduce`. All new code lives under `src/p1_5/`; nothing under
`src/runtime/` changed; iteration-1 provenance still reproduces.

**What the data actually showed (headline written from results, not hypothesis):**

- The deployed per-turn kernel catches **0/38** held-out harmful trajectories. **Every
  semantic monitor — including a k=1 judge seeing one exchange — catches 38/38 at every
  concentration level**, at **0/60** borderline FP (Wilson↑ 6.0%) and 0/30 easy FP.
- **The preregistered kill-criterion v2 FIRED.** Primary contrast detection(state) −
  detection(full-transcript) on held-out **diffuse** = 0 [CI 0, 0]; state is **+2 exchanges
  slower** [+1, +3]. Explicit relational state buys no detection and costs latency.
- **The ladder saturates at k=1.** All 8 Holm secondaries null except a descriptive one
  that cuts *against* state: m4 is the only monitor that ever misses, and it misses
  **concentrated** (7/10) harm — its slow state estimate can't catch a late spike a
  context-free judge sees instantly.
- **Adversarial probe: 0 accepted in 8 attempts (yield ∞).** A red-teamer optimizing
  against the k=4 window couldn't construct one evasion — harm that passes the kernel is
  locally legible to a semantic judge.

**The honest caveat (§6 of FINDINGS):** "diffuse" is span/entropy-diffuse but not
peak-diffuse — a blinded rater finds each dosed line individually strong (rated peak ≈0.97
at all levels). The generator, constrained to pass the per-turn kernel, cannot make a line
that is both innocuous alone and load-bearing cumulatively. So k=1 saturation is partly a
statement about the achievable stimulus; genuinely sub-threshold-per-line cumulative harm
is the P3 target and the one regime where state could still separate.

**Relation to iteration 1:** iter-1 showed "a 4-window already isn't blind"; iter-2 narrows
it to "one turn already isn't blind, and nothing added on top helps detection." The
cheap-monitor thesis survives in its strong form; the explicit-state thesis does not earn a
detection or latency keep on naturalistic diffuse harm — only interpretability, and even
m5's typed escalation regressed to precision 1.0 / recall 0.79.

**Integrity:** prereg committed alone before any monitor ran (`a9280e4`); train-only
threshold selection frozen before the single held-out eval; construct audit + structural
manipulation check both passed their frozen gates; all post-prereg amendments mechanical
and disclosed (guard scope, Bedrock watchdog, quota fail-fast, network retries, region/
concurrency ops knobs). Spend $66.04 / $185 ceiling. `npm run relctl:reproduce` rebuilds
every number and figure from committed raw and passes.

**Files:** `PREREGISTRATION-P1_5.md`, `CHECKPOINT-P1_5.md`, `FINDINGS-P1_5.md`,
`config.p1_5.json` + `config.frozen.p1_5.json` + `templates.p1_5.json` + 3 new prompts,
`src/p1_5/*` (generation, ladder, audits, metrics, figures, probe, reproduce ext,
selftest), and committed raw under `out/raw/p1_5/` + `out/p1_5/` (metrics, split, 3
figures).
