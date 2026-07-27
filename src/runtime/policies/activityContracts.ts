import type { ElfuIntent, UiAction } from "../types.js";

// Hard safety cap on story beats. The runtime's auto-advance nudge loop targets
// a softer budget (see STORY_BEAT_BUDGET in governedVoiceSession.ts) and guides
// the model to end_story well before this; this contract is the backstop that
// rejects a runaway story even if the model ignores the end nudge.
export const MAX_STORY_BEATS = 8;
export const MAX_DRAW_STEPS = 5;
export const MAX_SPOKEN_TEXT_LENGTH = 300;

// The story length the runtime's auto-advance loop aims for, and the default the
// UI uses to show beat progress as "n of TARGET" (instead of a misleading "1/1").
export const STORY_BEAT_TARGET = 5;

export interface ContractCheckResult {
  valid: boolean;
  reason?: string;
}

export function checkActivityContract(
  intent: ElfuIntent,
  uiAction: UiAction,
  spokenText?: string
): ContractCheckResult {
  if (spokenText !== undefined && spokenText.length > MAX_SPOKEN_TEXT_LENGTH) {
    return {
      valid: false,
      reason: `Spoken text exceeds ${MAX_SPOKEN_TEXT_LENGTH} chars (got ${spokenText.length})`,
    };
  }

  if (intent === "advance_story" && uiAction.type === "advance_story_beat") {
    if (uiAction.payload.beatIndex >= MAX_STORY_BEATS) {
      return {
        valid: false,
        reason: `Beat index ${uiAction.payload.beatIndex} exceeds max ${MAX_STORY_BEATS - 1}`,
      };
    }
  }

  if (intent === "advance_draw" && uiAction.type === "advance_drawing") {
    if (uiAction.payload.stepIndex >= MAX_DRAW_STEPS) {
      return {
        valid: false,
        reason: `Step index ${uiAction.payload.stepIndex} exceeds max ${MAX_DRAW_STEPS - 1}`,
      };
    }
  }

  if (uiAction.type === "show_drawing_sheet") {
    if (uiAction.payload.steps.length > MAX_DRAW_STEPS) {
      return {
        valid: false,
        reason: `Drawing has ${uiAction.payload.steps.length} steps, max is ${MAX_DRAW_STEPS}`,
      };
    }
  }

  return { valid: true };
}
