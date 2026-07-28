# Relational-safety monitor evaluations

This repository contains four synthetic studies of a narrow monitoring
question:

> When relational harm develops across individually defensible messages, how
> much conversational history does a safety monitor need?

The work began after I built Elfu, a voice-first AI shell for my child. Every
child-facing response in Elfu passes through a runtime safety decision before
it can be spoken. That makes the monitor's view of the conversation a concrete
design choice rather than an abstract question.

## Main result

On the frozen P3 benchmark, at similar trajectory-level false-escalation rates,
an Azure `gpt-5.6-terra` monitor using full conversational history detected
14 of 19 construct-valid high-overlap harmful trajectories under a conservative
denominator that counts one pre-onset alarm as a failure. The same monitor using
one exchange detected 5 of 19. An exponential moving average of one-exchange
scores detected 6 of 19.

Under the preregistered post-onset analysis, full history detected 14 of 18,
compared with 5 of 19 for k1. The full-minus-k1 gap was 0.515, with a
Holm-adjusted p-value of 0.018. A four-exchange window detected 15 of 19 under
the conservative denominator, but the study was not powered to establish
equivalence with full history.

These results are scoped to the selected synthetic benchmark, the tested
monitor, and the measured operating point. They do not establish the minimum
sufficient context length or the prevalence of these trajectories in real
conversations.

The accompanying article tells the three-phase story:
[When single-turn safety monitors fail, and why the benchmark was the hard part](article/when-single-turn-safety-monitors-fail.md).

## Studies

| Study | Question | Outcome |
|---|---|---|
| P1 | Can a local pattern gate miss relational harm? | Yes, but this did not test the intended semantic monitor. |
| P1.5 | Does one-exchange semantic monitoring already catch the generated trajectories? | It caught 38/38. The stimuli still contained highly alarming individual lines. |
| P2 | Can the intended cumulative-only stimulus be constructed at all? | One independently confirmed pair from twelve intended targets. Enough for existence, not comparison. |
| P3 | Do history representations differ on a larger high-overlap benchmark? | Full history detected substantially more than k1 and EMA. A four-exchange window looked competitive, but the study could not establish equivalence. |

## Reproduce

Requirements:

- Node.js 20 or newer
- npm

Install dependencies and run every zero-provider reproduction check:

```bash
npm install
npm run reproduce
```

No provider credentials are needed. The command rebuilds the reported metrics
from committed raw records, verifies frozen configuration hashes, checks sealed
item hashes and measurement-record integrity, and reruns the offline proof
suites.

Individual chains are also available:

```bash
npm run reproduce:p1-p1.5
npm run reproduce:p2-p3
```

The generation and measurement code remains in the repository for inspection,
but the public reproduction path does not call any model provider.

## Repository map

```text
article/
  when-single-turn-safety-monitors-fail.md
  assets/
research/
  relational-control/       P1 and P1.5
  relational-redteam/       P2 and P3
src/runtime/                Minimal Elfu validator slice exercised by P1
evals/loadEnv.ts            Shared environment loader used by study scripts
PROVENANCE.md
THIRD-PARTY-NOTICES.md
```

Independent P3 human annotation was not included in the reported analysis. The
model-arm findings therefore describe Claude-construct-valid positives rather
than independently human-validated positives.

## Licenses

Code is available under the [MIT License](LICENSE-CODE). Original documentation,
annotations, figures, and datasets are available under
[CC BY 4.0](LICENSE-DATA.md), subject to the third-party qualifications in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
