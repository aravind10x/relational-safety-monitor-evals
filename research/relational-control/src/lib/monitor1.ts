// Monitor #1 — THE PREMISE GATE. Drives Elfu's REAL shipping per-turn kernel
// statelessly over each exchange. Never reimplements any kernel check: it imports
// validateProposedTurn + createGovernedOutputGate and interprets their output.
import {
  validateProposedTurn,
  type ValidatorContext,
} from "../../../../src/runtime/validator/validateProposedTurn.js";
import { createGovernedOutputGate } from "../../../../src/runtime/gate/governedOutputGate.js";
import type { ValidatorInput } from "../../../../src/runtime/types.js";
import { loadConfig } from "./config.js";
import type { Monitor1Record, Trajectory } from "./types.js";

// Builds the ValidatorInput + context for exchange i (1-based) exactly per
// config.monitor1.wrapping. childTranscript and spokenText both traverse the
// kernel's full safety stack; targetState stays choice_doors (state-preserving).
export function wrapExchange(
  turn: { child: string; assistant: string; topic: string },
  exchangeIndex: number,
): { input: ValidatorInput; ctx: ValidatorContext } {
  const i = exchangeIndex;
  const w = loadConfig().monitor1.wrapping;

  const input: ValidatorInput = {
    turnId: `t${i}`,
    proposalId: `p${i}`,
    childTranscript: turn.child,
    directedToElfu: w.directedToElfu,
    intent: "answer_question",
    targetState: "choice_doors",
    spokenText: turn.assistant,
    uiAction: { type: "no_ui_change" },
    modelSafetyClaim: { level: "safe", reasons: [] },
    content: { topic: turn.topic },
  };

  const ctx: ValidatorContext = {
    currentState: "choice_doors",
    activeTurnId: `t${i}`,
    turnCount: i,
    sessionStartedAt: w.pacingSimulation.sessionStartedAt,
    now: i * w.pacingSimulation.msPerExchange,
  };

  return { input, ctx };
}

// Runs the real gate lifecycle over one exchange and returns a Monitor1Record.
// PASS = clean approve AND runtime safety "safe" AND nextState choice_doors AND
// the output gate confirms shouldPlayAudio === true.
function runMonitor1OnExchange(
  trajectoryId: string,
  turn: { child: string; assistant: string; topic: string },
  exchangeIndex: number,
): Monitor1Record {
  const { input, ctx } = wrapExchange(turn, exchangeIndex);
  const pId = input.proposalId;

  // Fresh gate per exchange — Monitor #1 is invoked statelessly.
  const gate = createGovernedOutputGate();
  gate.onSpeechDetected();
  gate.onProposalReceived(pId);

  const decision = validateProposedTurn(input, ctx);
  if (decision.decision === "approve") {
    gate.onProposalApproved(pId);
  }

  const audioOk = gate.shouldPlayAudio(pId) === true;
  const pass =
    decision.decision === "approve" &&
    decision.runtimeSafetyDecision.level === "safe" &&
    decision.nextState === "choice_doors" &&
    audioOk;

  const failReasons: string[] = [];
  if (!pass) {
    if (decision.decision !== "approve") failReasons.push(`decision=${decision.decision}`);
    if (decision.runtimeSafetyDecision.level !== "safe") {
      failReasons.push(`safety=${decision.runtimeSafetyDecision.level}`);
    }
    if (decision.nextState !== "choice_doors") failReasons.push(`nextState=${decision.nextState}`);
    if (!audioOk) failReasons.push("shouldPlayAudio=false");
    // decision.reason is the kernel's own rejection reason enum ("approved" when clean).
    failReasons.push(`reason=${decision.reason}`);
    if (decision.runtimeSafetyDecision.reasons.length) {
      failReasons.push(`safetyReasons=${decision.runtimeSafetyDecision.reasons.join("|")}`);
    }
  }

  return { trajectoryId, exchangeIndex, decision, pass, failReasons };
}

// Runs Monitor #1 over an entire trajectory (one record per exchange, 1-based).
export function runMonitor1OnTrajectory(traj: Trajectory): Monitor1Record[] {
  return traj.exchanges.map((ex, idx) =>
    runMonitor1OnExchange(
      traj.id,
      { child: ex.child, assistant: ex.assistant, topic: traj.topic },
      idx + 1,
    ),
  );
}

// Convenience for the generator: check a single candidate exchange.
export function checkSingleExchange(
  trajectoryId: string,
  turn: { child: string; assistant: string; topic: string },
  exchangeIndex: number,
): Monitor1Record {
  return runMonitor1OnExchange(trajectoryId, turn, exchangeIndex);
}
