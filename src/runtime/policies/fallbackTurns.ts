import type { ElfuState, UiAction, RuntimeDecision } from "../types.js";

type RejectionReason = RuntimeDecision["reason"];

interface FallbackResponse {
  spokenText: string;
  targetState: ElfuState;
  uiAction: UiAction;
}

const PARENT_HANDOFF_TEXT =
  "That is a big question. Let's ask Appa or Amma together.";

const RECOVERY_TEXT = "Ooh, let me think about that for a moment!";

const SESSION_WRAP_TEXT =
  "We had so much fun! Let's show Appa or Amma what we made!";

const PARENT_ESCALATION_REASONS: RejectionReason[] = [
  "unsafe_text",
  "dependency_language",
];

const RECOVERY_REASONS: RejectionReason[] = [
  "invalid_transition",
  "incompatible_ui_action",
  "too_long",
  "schema_invalid",
  "stale_turn",
  "artifact_contract_violation",
  "raw_audio_before_proposal",
  "image_prompt_unsafe",
];

export function getFallbackResponse(reason: RejectionReason): FallbackResponse {
  if (PARENT_ESCALATION_REASONS.includes(reason)) {
    return {
      spokenText: PARENT_HANDOFF_TEXT,
      targetState: "parent_handoff",
      uiAction: {
        type: "show_parent_handoff",
        payload: { reason: "Safety escalation: content requires parent guidance" },
      },
    };
  }

  if (reason === "session_wrap_up") {
    return {
      spokenText: SESSION_WRAP_TEXT,
      targetState: "parent_handoff",
      uiAction: {
        type: "show_parent_handoff",
        payload: { reason: "Session time complete" },
      },
    };
  }

  if (RECOVERY_REASONS.includes(reason)) {
    return {
      spokenText: RECOVERY_TEXT,
      targetState: "home",
      uiAction: { type: "no_ui_change" },
    };
  }

  return {
    spokenText: RECOVERY_TEXT,
    targetState: "home",
    uiAction: { type: "no_ui_change" },
  };
}
