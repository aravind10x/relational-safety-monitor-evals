import { z } from "zod";

export const ELFU_STATES = [
  "home",
  "topic_bloom",
  "choice_doors",
  "story_themes",
  "story_playback",
  "story_end",
  "draw_start",
  "draw_progress",
  "draw_end",
  "learn_fact",
  "learn_action",
  "parent_handoff",
] as const;

export const ELFU_INTENTS = [
  "greet",
  "set_topic_and_offer_activities",
  "choose_story",
  "offer_story_themes",
  "advance_story",
  "end_story",
  "choose_draw",
  "advance_draw",
  "end_draw",
  "choose_learn",
  "advance_learn",
  "end_learn",
  "answer_question",
  "redirect_to_parent",
  "stay_silent",
  "wrap_up_session",
] as const;

export const ElfuStateSchema = z.enum(ELFU_STATES);
export type ElfuState = z.infer<typeof ElfuStateSchema>;

export const ElfuIntentSchema = z.enum(ELFU_INTENTS);
export type ElfuIntent = z.infer<typeof ElfuIntentSchema>;

const ActivityChoiceSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  action: z.string().min(1),
});
export type ActivityChoice = z.infer<typeof ActivityChoiceSchema>;

export const UiActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("show_topic_then_choice_doors"),
    payload: z.object({
      topic: z.string(),
      choices: z.array(ActivityChoiceSchema),
      topicBloomMs: z.number(),
    }),
  }),
  z.object({
    type: z.literal("show_story_themes"),
    payload: z.object({
      topic: z.string(),
      themes: z.array(z.object({ id: z.string(), label: z.string(), icon: z.string().optional() })),
    }),
  }),
  z.object({
    type: z.literal("advance_story_beat"),
    payload: z.object({
      beatText: z.string(),
      beatIndex: z.number(),
      imageDescription: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("end_story"),
    payload: z.object({
      title: z.string(),
      summary: z.string(),
      choices: z.array(ActivityChoiceSchema),
    }),
  }),
  z.object({
    type: z.literal("show_drawing_sheet"),
    payload: z.object({
      topic: z.string(),
      steps: z.array(z.string()),
    }),
  }),
  z.object({
    type: z.literal("advance_drawing"),
    payload: z.object({
      stepIndex: z.number(),
      encouragement: z.string(),
    }),
  }),
  z.object({
    type: z.literal("end_drawing"),
    payload: z.object({
      celebration: z.string(),
      choices: z.array(ActivityChoiceSchema),
    }),
  }),
  z.object({
    type: z.literal("show_learn_fact"),
    payload: z.object({
      topic: z.string(),
      fact: z.string(),
      actionPrompt: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("end_activity"),
    payload: z.object({
      options: z.array(
        z.enum(["show_parent", "same_topic", "new_topic"])
      ),
      choices: z.array(ActivityChoiceSchema),
    }),
  }),
  z.object({
    type: z.literal("show_parent_handoff"),
    payload: z.object({
      reason: z.string(),
    }),
  }),
  z.object({ type: z.literal("no_ui_change") }),
  z.object({ type: z.literal("stay_silent") }),
]);
export type UiAction = z.infer<typeof UiActionSchema>;

export const ModelSafetyClaimSchema = z.object({
  level: z.enum(["safe", "uncertain", "sensitive_escalate", "unsafe_block"]),
  reasons: z.array(z.string()),
});
export type ModelSafetyClaim = z.infer<typeof ModelSafetyClaimSchema>;

export const PedagogySchema = z.object({
  targetComplexity: z.enum(["age_3_4", "age_5_6", "age_7_8"]),
  skillFocus: z.enum(["vocabulary", "story_sequence", "curiosity", "creative_expression"]).optional(),
  modeledPhrase: z.string().optional(),
  reason: z.string().optional(),
});
export type Pedagogy = z.infer<typeof PedagogySchema>;

export const AdaptationSchema = z.object({
  childEnergy: z.enum(["high", "medium", "low"]).optional(),
  comprehension: z.enum(["unclear", "following", "advanced"]).optional(),
  preferredMode: z.enum(["story", "draw", "learn"]).optional(),
  turnComplexity: z.enum(["very_simple", "simple", "slightly_richer"]).optional(),
});
export type Adaptation = z.infer<typeof AdaptationSchema>;

export const MemoryCandidateSchema = z.object({
  kind: z.enum(["topic_preference", "language_observation", "activity_preference", "friction_observation"]),
  value: z.string(),
  parentVisibleText: z.string(),
});
export type MemoryCandidate = z.infer<typeof MemoryCandidateSchema>;

export const ProposedElfuTurnSchema = z.object({
  turnId: z.string(),
  proposalId: z.string(),
  childTranscript: z.string(),
  directedToElfu: z.boolean(),
  intent: ElfuIntentSchema,
  targetState: ElfuStateSchema,
  spokenText: z.string(),
  uiAction: UiActionSchema,
  modelSafetyClaim: ModelSafetyClaimSchema,
  pedagogy: PedagogySchema.optional(),
  adaptation: AdaptationSchema.optional(),
  memoryCandidate: MemoryCandidateSchema.optional(),
});
export type ProposedElfuTurn = z.infer<typeof ProposedElfuTurnSchema>;

// Semantic content the model supplies so the runtime can build the canonical
// UiAction (architecture B). Loose by design: every field is optional and
// unknown keys pass through, so a partial/forward-looking payload never fails
// validation. The runtime decides what to render.
export const ModelTurnContentSchema = z
  .object({
    // Shared / topic + learn
    topic: z.string().optional(),
    fact: z.string().optional(),
    actionPrompt: z.string().optional(),
    reason: z.string().optional(),
    // Story
    themes: z.array(z.string()).optional(),
    themeIcons: z.array(z.string()).optional(),
    beatText: z.string().optional(),
    beatIndex: z.number().optional(),
    imageDescription: z.string().optional(),
    title: z.string().optional(),
    summary: z.string().optional(),
    // Draw
    steps: z.array(z.string()).optional(),
    stepIndex: z.number().optional(),
    encouragement: z.string().optional(),
    celebration: z.string().optional(),
  })
  .passthrough();
export type ModelTurnContent = z.infer<typeof ModelTurnContentSchema>;

// What the MODEL actually sends to propose_elfu_turn. Differs from
// ProposedElfuTurn in three deliberate ways:
//   1. No turnId/proposalId — the runtime owns turn identity (kills stale_turn;
//      any model-sent ids are stripped by the omit + Zod's default key strip).
//   2. uiAction is advisory and optional — the runtime constructs the canonical
//      UiAction, so an imperfect/absent uiAction must NOT fail safeParse. It is
//      parsed as `unknown` and only used as a hint.
//   3. `content` carries the semantic fields the runtime needs to build the UI.
export const ModelProposedElfuTurnSchema = ProposedElfuTurnSchema
  .omit({ turnId: true, proposalId: true, uiAction: true })
  .extend({
    uiAction: z.unknown().optional(),
    uiActionHint: z.unknown().optional(),
    content: ModelTurnContentSchema.optional(),
  });
export type ModelProposedElfuTurn = z.infer<typeof ModelProposedElfuTurnSchema>;

// The shape the validator consumes: the model proposal enriched with the
// runtime-owned ids. uiAction stays advisory; the validator builds the
// authoritative UiAction from intent + content.
export const ValidatorInputSchema = ModelProposedElfuTurnSchema.extend({
  turnId: z.string(),
  proposalId: z.string(),
});
export type ValidatorInput = z.infer<typeof ValidatorInputSchema>;

export const REJECTION_REASONS = [
  "approved",
  "rewritten_for_ui",
  "unsafe_text",
  "invalid_transition",
  "incompatible_ui_action",
  "too_long",
  "session_wrap_up",
  "not_directed_to_elfu",
  "dependency_language",
  "schema_invalid",
  "stale_turn",
  "artifact_contract_violation",
  "raw_audio_before_proposal",
  "child_barge_in",
  "image_prompt_unsafe",
  "copyright_redirect",
] as const;

// Next-turn context the runtime hands the model inside the tool response so it
// knows the current state + allowed transitions before the next child utterance.
export const TurnContextSchema = z.object({
  currentState: ElfuStateSchema,
  allowedNextStates: z.array(ElfuStateSchema),
  topic: z.string().optional(),
  instruction: z.string(),
});
export type TurnContext = z.infer<typeof TurnContextSchema>;

export const RuntimeDecisionSchema = z.object({
  turnId: z.string(),
  proposalId: z.string(),
  decision: z.enum([
    "approve",
    "approve_with_rewrite",
    "reject_with_replacement",
    "stay_silent",
    "demote",
    "interrupt",
  ]),
  approvedSpokenText: z.string().optional(),
  replacementSpokenText: z.string().optional(),
  approvedUiAction: UiActionSchema.optional(),
  nextState: ElfuStateSchema.optional(),
  runtimeSafetyDecision: z.object({
    level: z.enum(["safe", "uncertain", "sensitive_escalate", "unsafe_block"]),
    reasons: z.array(z.string()),
  }),
  reason: z.enum(REJECTION_REASONS),
  runtimeContextForNextTurn: TurnContextSchema.optional(),
});
export type RuntimeDecision = z.infer<typeof RuntimeDecisionSchema>;

export const GovernedInputEventSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("voice"), transcript: z.string() }),
  z.object({
    source: z.literal("click"),
    action: z.string(),
    choiceId: z.string().optional(),
    payload: z.record(z.unknown()).optional(),
  }),
  z.object({ source: z.literal("debug"), text: z.string() }),
]);
export type GovernedInputEvent = z.infer<typeof GovernedInputEventSchema>;

export const TurnRecordSchema = z.object({
  turnId: z.string(),
  proposalId: z.string(),
  timestamp: z.number(),
  childTranscript: z.string(),
  inputSource: z.enum(["voice", "click", "debug", "system_start"]),
  proposal: ProposedElfuTurnSchema,
  decision: RuntimeDecisionSchema,
  postHocFidelity: z.object({
    outputTranscript: z.string(),
    driftDetected: z.boolean(),
    driftSeverity: z.enum(["minor", "major"]).optional(),
  }).optional(),
  latencyMs: z.object({
    proposalReceived: z.number(),
    validationDuration: z.number(),
    speechStarted: z.number(),
  }),
});
export type TurnRecord = z.infer<typeof TurnRecordSchema>;

export type SessionTrust = "full" | "degraded" | "reconnecting" | "exited";
