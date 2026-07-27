import type { ElfuState, TurnContext } from "../types.js";
import { getValidTargetStates } from "./stateTransitions.js";

// Per-turn context the runtime hands back to the model so it knows the current
// state and the states it is allowed to transition to next. Carried inside the
// RuntimeDecision tool response (and prepended to greeting/click/reconnect
// realtime text) so the model proposes valid intents/targetStates without a
// racy mid-turn nudge. The validator stays authoritative regardless.
export function buildTurnContext(currentState: ElfuState, topic?: string): TurnContext {
  const allowedNextStates = getValidTargetStates(currentState);
  const trimmedTopic = topic?.trim();
  let instruction = `You are now in ${currentState}. Your next propose_elfu_turn's targetState must be one of: ${allowedNextStates.join(", ")}.`;
  if (currentState === "draw_start") {
    instruction +=
      " Wait until the child says ready (or taps Ready). Then call advance_draw with stepIndex 0 — do not skip ahead.";
  } else if (currentState === "draw_progress") {
    instruction +=
      " After the child finishes the current drawing step (says done/ready/next or taps Done), call advance_draw with the next stepIndex, or end_draw after the last step and ask them to name the drawing by voice.";
  }
  return {
    currentState,
    allowedNextStates,
    ...(trimmedTopic ? { topic: trimmedTopic } : {}),
    instruction,
  };
}
