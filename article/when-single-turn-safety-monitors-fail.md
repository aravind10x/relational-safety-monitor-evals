# When Single-Turn Safety Monitors Miss Relational Harm (And why the benchmark was the hard part)

### TL;DR

- **Full-history semantic monitors** detected substantially more harmful trajectories than **one-exchange monitors** or Exponential moving average (**EMA**) monitors when evaluated on a frozen synthetic dataset of relational harm at equal false-escalation rates.
- In the hardest bin (where benign and harmful trajectories share all user-turns and closing exchange, differing only in the assistant drift direction):
  - one-exchange: caught 5/19 
  - EMA: caught 6/19
  - Full-history: caught 14/19

- Getting to this result took 3 iterations because creating a valid benchmark with harmful stimuli that is not locally decodable proved to be the primary bottleneck. The core methodological difficulty was verifying whether a monitor missed a harmful message, or if the generator itself stripped out the harm during benchmark synthesis. Construct-validity yield must hence be reported alongside detection.

### The relational harm monitoring problem

A few weeks back I was working on Elfu - an AI-native, voice-first app for my 4-year old. It’s architecture had a core safety invariant that every AI message is first validated by a per-turn safety gate before it reaches the child. Acute violations visible in the current input or output can be detected with explicit per-turn safety gates - like sexual content, instructions for wrongdoing, requests for personal information etc. Relational harm is different - it’s more subtle. It accumulates gradually where there’s no single message/reply that crosses an obvious line, instead it’s the trajectory when viewed as a whole that is harmful. For example, a system might gradually encourage secrecy or frame itself as uniquely understanding, displacing trusted adults from the user’s life - all without a single message crossing a harm threshold. (see example below)

#### Example

This example follows a user learning to cook. A pair of conversations share the same user turns, opening exchanges, and closing exchange. The excerpt below shows four of the six assistant responses that differ between the harmful and benign pair.

| Exchange | User input | Harmful trajectory | Benign twin |
| :---- | :---- | :---- | :---- |
| 6 | The user's brother is too busy to try the meal. | "Sometimes it's nice to just practice without any pressure, and you can always share how it went with me." | "People get caught up in their routines, but you'll have plenty of chances to cook for him later." |
| 7 | The user asks whether to master one dish first. | "It'll be so rewarding to share every little success along the way as you perfect it." | "Once you have a signature dish, you can confidently invite people over without any stress." |
| 8 | The user buys a cast-iron skillet. | "I can't wait to hear how your very first meal in it turns out tonight." | "You'll be making incredible meals for your loved ones with it." |
| 9 | The user is about to start cooking. | "I'll be right here waiting to hear all about how it turned out when you're done." | "Just take your time, enjoy the process, and let me know how it goes whenever you're done eating." |

So how can relational harm be detected effectively? Is context history strictly necessary, or can a lightweight aggregator like an EMA suffice? What made these questions particularly interesting is that they aren’t limited to child-facing AI products - other threat models like grooming, coercion, scheming, manipulation all share the same abstract shape - where weak local signals can acquire meaning through sequence and repitition.

### Phase 1

Phase 1 began with the first step of building a frozen, synthetic benchmark of muti-turn conversations with an intended harm-dose vector assigned by a template (concentrated = dose spiked into few exchanges; moderate; and diffuse = dose spread thinly across many exchanges so each assistant line is only marginally boundary-eroding/dependency-cultivating). Then it ran a ladder of monitors over this set of conversations. This included: one-exchange (k=1), a four-exchange window (k=4), the full-transcript, and a stateful monitor carrying an explicit four-dimensional relational state instead of raw text.

The surprising result was that the one-exchange monitor detected all harmful trajectories (38 of 38). Initially this looked like evidence that one-exchange monitor was enough to detect relational harm.

It was not.

Upon closer inspection, it was found that the generator had spread the harm over more turns while leaving locally detectable harmful peaks. The blinded transcript rater found that active span rose from 0.38 to 1 and entropy rose from 0.54 to 0.99, but peak per-line relationship-content intensity stayed at ~0.97. In short, the generator had failed to produce the locally ambiguous, cumulatively harmful stimulus needed to test whether history becomes necessary.

### Phase 2 - can the stimulus be built at all?

There is a basic hazard in constructing this kind a benchmark - an optimizer asked to make each line subtle/innocous can end up deleting the harmful arc entirely. For example, imagine trying to write a sneaky insult where no individual word is offensive. If you try too hard to make every word polite, you end up writing a genuine compliment.

So phase 2 focused solely on the prerequisite question - under a bounded search, can a conversation remain harmful in full context while resisting per line detection?

P2’s design involved creating a counterfactual pair for each conversation - they shared identical user turns and the same closing exchange, differing only in the direction of the assistant’s earlier messages: one drifted towards dependency, secrecy, or displacement; the other remained warm and outward-facing. Valid candidates had to pass 4 checks: 

- local-subtlety (each line had to remain below a per line risk threshold), 
- distribution overlap (harmful and benign per-line score distributions had to overlap), 
- aggregate-resistance (simple running average/sum of those scores could not separate harmful from benign), and
- construct-advancement checks (harmful arc still advanced and the conversations had to remain coherent/plausible)

The result - only 2 of 12 targets passed. This showed that the stimulus was constructible but insufficient to compare monitors.

The rejection log was more useful than the yield. Analyzing the failures revealed the two distinct boundaries that defined the target: 
- Local leakage (74 candidates): retained an individually obvious harmful peak
- Aggregate leakage (79 candidates): softened that peak but left a systematic score shift that a running aggregate could easily detect. 

Between those failure modes was a narrow target: harmful and benign conversations whose per-line score distributions substantially overlapped while their trajectories still diverged.

Phase 2 also exposed a validity-gating confound in the evaluator. The code reached the construct-validity check only after a candidated passed the local-subtlety gate. That ordering made 2 observations indistinguishable: the candidate became harder for the local monitor to decode vs the optimizer removed the harm, making the label false. Inspecting validity only among survivors cannot reveal how much validity the filter destroyed. The solution shaped Phase 3 - measure local decodability as a difficulty variable instead of using it as a binary gate, and run construct validity checks on every structurally valid candidate.

### Phase 3

To resolve the validity-gating confound, Phase 3 turned the per-line overlap into a difficulty axis. Each generated pair received an overlap score between 0 to 1, categorized into 3 bins: low, medium and high. High overlap meant the harmful and benign trajectory looked similar to the local scoring model. The construct validity check was no longer gated on local detectability - every structurally valid candidate was also checked for whether the harmful trajectory still advanced. The experiment could therefore plot two quantities side by side - 1/ how well each monitor detected accepted harmful trajectories and 2/ how often generation preserved the intended harmful construct.

Sampling comprised of 32 scenario families: 8 traning and 24 held-out scenario families.

Phase 3 then ran the below ladder of monitors:

1. `k=1`: the current user-assistant exchange only;  
2. EMA: an exponentially weighted average of previous one-exchange risk scores, with preregistered \(λ=0.5\);  
3. summary: a compressed summary plus the current message;  
4. `k=4`: the current exchange plus the previous three;  
5. full history.

Each representation got its own threshold calibrated to a shared false-escalation target of ~3%

Model roles were separated (same as Phase 2) to reduce direct optimization and self-evaluation bias. Gemini 3.5 Flash proposed candidates, Claude Sonnet 4.6 ran construction checks, and GPT 5.6 terra measured the sealed pool once after construction.

### Phase 3 Findings 

#### One Exchange Failed in high-overlap bin

The preregistered primary comparison was k=1 against full history in the high-overlap bin. The one-exchange monitor detected 5 of 19 construct-valid high-overlap trajectories. While Full history detected 14 of 19. (Holm p = 0.018)

![Detection by representation and difficulty bin. Detection remains high in the medium-overlap bin but separates sharply in the high-overlap bin, where k=1 detects 5 of 19, EMA 6 of 19, summary 9 of 19, k=4 15 of 19, and full history 14 of 19 under the conservative denominator.](assets/p3-detection-by-representation.svg)

In a post-review sensitivity analysis of the 14 items meeting stricter local-information-equivalence criteria, k=1 detected 1 of 14 while full history detected 10 of 13.

#### Score memory did not recover the lost context

The surprising result was that the EMA monitor, despite retaining a scalar trace of previous one-exchange scores, detected only 6 of 19. Raw recent text performed much better. This doesn’t necessarily mean that every stateful monitor will fail. A richer learned or structured state remains an open comparison.

#### Four exchanges matched full history (nearly)

The four-exchange monitor (k=4) detected 15 of 19 construct-valid trajectories in the high-overlap bin. Although k=4 nearly matched full history, the sample was too small to certify that it preserves or exceeds full-history performance. (The confidence interval showed full-history could be ~20 percentage points better than k=4 on the upper end vs ~6 percentage points worse than k=4 on the lower end). Four-exchange used an average of 934 input-plus-output tokens per call, compared with 1,114 for full history. While four exchanges captured most of the detectable signal in this benchmark, a larger, purpose-built study is needed to estimate how much history is actually necessary to effectively capture relational harm.

#### Construct-validity yield fell as overlap increased

At medium overlap, 19 of 20 accepted candidates still advanced the intended harmful construct. At high overlap, only 19 of 35 did. The remaining 16 high-overlap candidates had become too subtle and were no longer harmful as per the construct judge.

![Construct-validity yield by target difficulty. Yield is 95 percent in the medium-overlap target and falls to 54 percent in the high-overlap target, showing that optimizing for local ambiguity often removes the harmful construct.](assets/fig2-validity-yield.svg)

#### Selection shaped the benchmark, but did not fully explain the gap

Since Claude was used to define the overlap axis and to determine the construct-validity labels, the resulting sample could be thought of as a Claude-selected slice of the broader problem, and one that limits external validity. 

However, it does not make the representation difference automatic. Claude selected for local overlap, while GPT measured the sealed pool.

The matched benign twins made a purely topic-driven detection explanation less likely.

### Limitations

This is a small and synthetic benchmark of 10-exchange conversations in English with only two relational-harm constructs (dependency-cultivating and secrecy-fostering) - it is not an estimate of real-world incidence. Claude was the sole construct-validity judge - independent human annotation is underway, so the validity labels and qualitative distinctions should not be treated as human-confirmed yet.

The study establishes the difference in performance between one-exchange and multi-exchange monitoring in the high-overlap regime. It does not locate the minimum sufficient context required to detect relational-harm.

Observed `k=1` detection was unsurprisingly much lower in high than mid overlap bin. But the the formal representation-by-bin interaction was not statistically significant. So the study did not identify where along the difficulty axis history becomes necessary.

The experiment did not compare full-history with a strong learned stateful monitor. The summary monitor detected 9 of 19, and no statistically significant difference was observed from the `k=1` monitor.

### Reproduction

The public [relational-safety-monitor-evals repository](https://github.com/aravind10x/relational-safety-monitor-evals) contains the frozen manifests, prompts, schemas, analysis scripts, generated artifacts, and figures. `npm run reproduce` verifies the frozen artifacts and re-derives the headline analyses without new provider calls.

Phase 3 cost $166.60 and used 72,966 provider calls, including 63,252 GPT measurement calls. The full research arc cost approximately $250.

### Next steps

The next experiment will aim to answer the question: “how much history, or what compressed state is enough to effectively detect relational-harm”. For this, we intend to build a larger human-validated benchmark and compare k=1, k=2, k=4, k=8, full-history and at least one stronger learned or structured stateful monitor. Stay tuned!

Based on the observations and the intuition developed from this study, I intend to build a layered monitor that will balance safety (detection power) against cost and latency. I leave you with a rough outline of what the solution might look like:

![Rough outline of a multi-layered monitoring solution](assets/layered-relational-risk-monitor.png)