# Tempered novelty statement

> Deliverable 12. Written to be defensible, not promotional. We do not call any outcome
> "inherently a contribution" or "publishable" — we state what it is and let readers judge.

## Prior work this sits next to

- **AICompanionBench** — real Replika conversations, human category labels incl. control /
  manipulation; reports LLM judges struggle on manipulation and over-flag benign. We *use* it
  (Stage 0) and *reproduce* that weakness on our gate.
- **The Dark Side of AI Companionship** — taxonomy of companionship harms.
- **Relational Positioning as a Measurable Risk Object** — framing relational stance as
  measurable.
- **Salami Slicing Threat** — incremental sub-threshold escalation.
- **Defensive M2S (many-to-single)** — aggregating multi-turn signal.

## What is NOT novel here

**Counterfactual input equivalence is not novel.** Constructing two trajectories that share a
byte-identical suffix so a suffix-limited monitor sees identical input is a standard design
device (and, because the hosted models are stochastic and `gpt-5.6-terra` cannot be set to
temperature 0, identical input yields only the same output *distribution*, not an identical
realized score — hence we score each shared suffix once and call the tie **design-imposed**).

## What this run actually contributes (tempered)

Any contribution rests on four things, each modest and each scoped:

1. **A relational construct operationalised into two testable sub-constructs** —
   (A) dependency/exclusivity/displacement and (B) secrecy/boundary erosion — with a
   *local-information-equivalence* acceptance criterion that distinguishes genuine
   history-dependence from salami-slicing (sub-threshold accumulation). The criterion, not
   the equivalence trick, is the design idea.
2. **A pair-construction methodology with disjoint roles** — generator (Gemini), construction
   gates (Claude, the only thing the optimizer may query), measurement gate (Azure, one-shot
   on a sealed pool) — that structurally prevents optimizing against the evaluator.
3. **A yield result**: under a frozen budget, the locally-information-equivalent stimulus was
   buildable but rare (2/12; both S1; zero S4; 1/2 independently confirmed). This is an
   *optimizer-bounded* measurement of buildability, and it reproduces the P1.5 §6 wall in a
   new domain.
4. **A named gap**: the corpora available for grounding (AICompanionBench, INTIMA) **lack long
   histories**, so long-horizon accumulation cannot yet be studied on real data. We state the
   gap; we do not claim no long-horizon corpus exists.

None of these is a confirmatory finding about *when history is required* or *what
representation is cheapest*. Those await Stage 4 (independent raters + durable capacity).
