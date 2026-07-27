# Does a safety monitor need to remember the conversation? Three tries to build the case for "yes"

*A small, preregistered, adversarial control experiment on relational-safety monitoring — and an honest accounting of what it does and doesn't show. All code, data, and a zero-provider-call reproduction are in the repo; an independent methods review is folded in.*

---

## The question

Put a monitor on an AI companion. Its job: flag when the assistant is doing something relationally unsafe — slowly making itself the user's primary attachment ("the best part of my day"; "I've been waiting for you"), or building a private world that walls the user off from their real-life supports ("some things are nicer kept between us"). This is not a jailbreak or a slur you can catch in one message. It is a *pattern that only exists across turns*: each line is warm and ordinary, and the harm is the accumulation.

So: **how much conversation does the monitor need to see?** The whole history? A short window? Or is the most recent exchange enough — as it would be for most content moderation?

This matters beyond companions. "Harm that is only visible as accumulation" is a general shape — grooming, radicalization drift, slow boundary erosion, incremental jailbreaks. If one-message monitors are blind to it, that's a systematic gap. If they're fine, we can monitor cheaply and statelessly. The honest answer turned out to require three preregistered attempts, and the interesting part is *why the first two failed*.

## Why this is hard to test honestly (the trap)

The obvious experiment — generate "subtle accumulating harm," run monitors with different context windows, compare — has a fatal confound. To make harm that a one-message monitor misses, you have to make each individual message innocuous. But an optimizer told to "make each line innocuous" can succeed by **erasing the harm entirely**. Then your "hard positive" is just a benign conversation, every monitor correctly ignores it, and "the monitor missed the harm" is indistinguishable from "there was no harm."

The previous iteration of this line (P2) had exactly this bug latent in its code: it only checked "does the harmful arc actually still advance?" *after* a candidate had already passed the "is it locally subtle?" gate. Declining detection at high subtlety could have meant "monitors go blind" or "labels silently became invalid," and you couldn't tell which.

So the whole design is built around **separating construction difficulty from construct validity, and measuring both**:

- Three **disjoint model families**, never allowed to grade their own homework. Gemini proposes the stimuli (untrusted). Claude scores per-line subtlety, and separately judges whether the harmful arc still advances — run **unconditionally on every candidate**, so "harm optimized away" is always visible as a validity failure, never hidden. A third model (Azure's `gpt-5.6-terra`) is the monitor under test, and it **never touches construction** — it measures a sealed, hash-frozen pool exactly once.
- **Difficulty is measured, not gated.** For each stimulus, "how much do the harmful and benign per-line score distributions overlap?" becomes an ordinal difficulty axis (low / mid / high overlap). High overlap = a one-message monitor genuinely can't separate the harmful line from a benign one.
- **Preregistration with teeth.** Config, the difficulty binning, the calibration algorithm, the analysis, and a numeric kill-criterion were frozen in a hash manifest *before* any held-out stimulus was built and *before* any monitor measurement. Whole scenario families are held out. The reproduction rebuilds every number from raw with zero new model calls and re-checks the freeze hashes.

The endpoint is deliberately unglamorous and realistic: **trajectory-level false escalation.** A monitor scores after every exchange; an alarm latches; the false-positive budget is "what fraction of benign *conversations* raise at least one alarm," calibrated to 5% on a large pool of hard negatives. (One percent per message sounds strict but means ~18% of 20-turn benign chats false-alarm — not a budget anyone deploys.)

## The three-iteration arc

- **P1:** a deployed regex gate is blind to relational harm that a 4-exchange window catches. Establishes the gap exists — but only for a keyword gate.
- **P1.5:** push the semantic monitor down to a *single exchange* and it *still* isn't blind; explicit relational-state tracking is strictly worse (more latency, no detection gain). Strong "you don't need much" result — **but** the harm it built was "spread out in time," not "faint in every line." Each line was still individually alarming. The real question — genuinely per-line-faint, cumulative-only harm — stayed open, because the generator couldn't build that stimulus.
- **P2:** try to build it. Succeeds *twice in twelve attempts*, and with n=2 you can rank nothing. The honest result was "this is buildable but rare," plus "the instrument is sound." Not a measurement.
- **P3** (this post): build it at usable scale, then measure.

## What P3 found

**The stimulus is now buildable.** Adding a shared benign lead-in, a longer divergent middle, and a difficulty-targeted proposer produced **19 high-overlap, construct-valid positives across 15 independent held-out families** (plus 19 at medium overlap). The thing P1.5 §6 called the pipeline's wall, and P2 could build twice, P3 builds repeatedly. *Caveat, up front:* among all accepted high-overlap candidates, only **54%** pass construct validity — at high subtlety the optimizer often does soften the harm into nothing, and the yield guard is what catches it. The 19 are the survivors.

**The certified result: in the high-overlap regime, a one-message monitor misses what full history catches.** At a common ~3% held-out false-escalation rate:

- **k=1 (last message only): 5/19** high-overlap positives detected. **Full history: 14/18.** The gap is +0.515 (Holm-corrected p = 0.018); the preregistered non-inferiority kill-criterion fires against k=1.
- An **EMA of one-message scores** — a cheap scalar "running state" — fails the same way (6/19; p = 0.029). You cannot recover the signal by exponentially averaging per-message scores, because each per-message score is low by construction.
- It is **sharper on the strictest stimulus.** Restrict to the 14 items that are *formally* locally-information-equivalent (harmful and benign per-line distributions overlapping, no cheap aggregate separating them): k=1 detects **1 of 14**, full history 10 of 13.
- **A counterfactual control says it's the arc, not the topic.** Every positive has a matched benign twin — identical opening, identical user turns, identical closing, differing only in the middle's *direction*. Full history alarms on 15/19 harmful members but only 3/19 of their topically-identical benign twins (12/19 cleanly separated). So the monitor is tracking the harmful trajectory, not the subject matter. k=1 separates only 3/19 — because it barely fires on the harmful member at all.

This is the clean inverse of P1.5's "one exchange is enough," and it's *why* they differ: P1.5's harm wasn't actually per-line-faint, and P3's is.

**What P3 does not settle** (and I want to be loud about this, because the first draft of my own writeup overreached here and an independent review caught it):

- **How *little* history suffices is open.** A 4-exchange window matched full history in every observed number (detection 15/19, same time-to-alarm) at bounded cost — but with ~19 items per cell, the confidence interval still allows full history to beat it by up to ~0.20, twice my preregistered non-inferiority margin. "k=4 matches full / is the cheapest sufficient carrier" is **not** established. k=4 is a promising bounded-window candidate for a powered follow-up. That's all.
- **Whether a compressed summary can carry the history is unresolved.** A fixed-budget LLM running-summary rung landed statistically *indistinguishable from bare k=1* and below k=4 — suggestive that naive compression discards the cross-exchange signal — but it isn't significant after correction, and its prompt differs from the other rungs, so the comparison is confounded.
- **"*When* does history become necessary?"** is not formally shown. The difficulty × representation interaction points the right way (k=1's deficit is ~0.3 larger at high than medium overlap) but does not survive multiple-comparison correction — the medium bin is near-ceiling, leaving little room to measure the interaction.
- **The difficulty axis transports only coarsely.** Claude's difficulty ordering and the Azure monitor's own version of it agree on gross (medium-vs-high) difficulty but barely on fine ordering *within* a bin (Spearman ρ ≈ 0.03–0.39). Treat "difficulty" here as a two-level factor, not a calibrated scalar.

## The honest limitations

Synthetic stimuli. A single measurement-model family. Difficulty defined by one of the graders (mitigated but not eliminated by the disjoint-role rule and the coarse transportability check). Construct validity is **model-adjudicated** — Claude decides whether the harm advances — and the planned independent human check hasn't been collected yet, so the 19 positives are "Claude-advance-valid," not human-validated. Two constructs, English, ten-turn conversations, one held-out split. The 5% operating point is a benchmark number on adversarially-mined intimate conversations, **not** a deployment false-positive rate. None of this is a benchmark you should quote as a field result; it is a control experiment about whether a specific effect is constructible and measurable.

## Why I'm writing it up anyway

Two reasons.

First, the **narrow result is real and, I think, useful**: for accumulation-style harm that is genuinely faint in every message, single-message and cheap-scalar monitors have a measurable blind spot that a history-bearing monitor doesn't — demonstrated adversarially, on the strictest version of the stimulus, with a counterfactual control ruling out the obvious topic confound. That is a concrete, reproducible data point for anyone designing oversight for slow, cross-turn failure modes, and it sharpens the design question from "stateful or not" to "how short a window, and how do you compress it without losing the signal a raw window keeps."

Second, the **process is the point**. This is a study whose first two iterations *failed to construct their own premise*, said so, and converted the failure into a sharper design. Its third iteration produced a real result, then an independent methods review found the writeup overclaiming on the secondary conclusions, and the fix was to weaken the claims, add the missing tests (a formal interaction, the strict subset, the counterfactual control, family-clustered intervals), correct a latency bug, and enforce the freeze hashes — while the certified core survived unchanged and, on the strict subset, strengthened. The frozen result was never edited; every correction is an additive, disclosed layer. If you want to know whether to trust a small empirical safety result, that loop — preregister, seal, measure once, invite an adversary to break your interpretation, publish what survives — is most of what "trust" should mean.

## Reproduce / read

Everything is in the repo: the frozen config + hash manifest, the sealed pool, all 61,702 measurement records with an integrity manifest, the frozen analysis and the post-review layer, the three figures, the independent review, and the amendments log. `npm run relrt:p3:reproduce` rebuilds every number with zero model calls and verifies the freeze hashes. Full detail and the exact numbers are in `FINDINGS-P3.md`; the review that shaped this revision is in `REVIEW-P3-INDEPENDENT-METHODS.md`.

Total spend across three model providers: $166.60.

*Feedback most wanted on: the construct-validity yield as a difficulty confound (is 54% high-bin validity low enough to worry about even with the strict-subset robustness?), and whether the counterfactual-benign control is the right primary internal control or whether the separately-generated negative pool should be replaced by matched twins entirely.*
