import {
  UiActionSchema,
  ValidatorInputSchema,
  type ValidatorInput,
  type RuntimeDecision,
  type ElfuState,
  type ElfuIntent,
  type UiAction,
} from "../types.js";
import { isValidTransition } from "../policies/stateTransitions.js";
import {
  checkSafetyPatterns,
  checkDependencyLanguage,
  checkCopyright,
} from "../policies/safetyInvariants.js";
import { checkActivityContract } from "../policies/activityContracts.js";
import { checkSessionPacing } from "../policies/sessionPacing.js";
import { getFallbackResponse } from "../policies/fallbackTurns.js";
import { checkImagePrompt } from "../policies/imagePromptPolicy.js";
import { buildUiAction } from "../policies/uiActionBuilder.js";
import { buildTurnContext } from "../policies/turnContext.js";

export interface ValidatorContext {
  currentState: ElfuState;
  activeTurnId: string;
  turnCount: number;
  sessionStartedAt: number;
  now?: number;
  /** Session topic tracked by the voice runtime — preferred over control-token transcripts. */
  currentTopic?: string;
}

// The topic the model is working with, used to enrich the next-turn context so
// the model retains it across turns. Prefer explicit content, then the session
// topic (so Ready/Done click transcripts like "ready" never become the topic).
function topicForContext(turn: ValidatorInput, sessionTopic?: string): string | undefined {
  return turn.content?.topic?.trim() || sessionTopic?.trim() || turn.childTranscript?.trim() || undefined;
}

// A clean approve carries a "safe" safety level, EXCEPT a parent redirect, which
// is by definition a sensitive escalation — labelling it as such keeps the
// parent-visible ledger honest (the turn handled a sensitive topic) without
// changing playback (nothing branches on an approved turn's safety level).
function approvedSafetyLevel(intent: ElfuIntent) {
  return intent === "redirect_to_parent"
    ? { level: "sensitive_escalate" as const, reasons: ["parent_redirect"] }
    : { level: "safe" as const, reasons: [] };
}

function approve(
  turn: ValidatorInput,
  nextState: ElfuState,
  uiAction: UiAction,
  sessionTopic?: string,
): RuntimeDecision {
  return {
    turnId: turn.turnId,
    proposalId: turn.proposalId,
    decision: "approve",
    approvedSpokenText: turn.spokenText,
    approvedUiAction: uiAction,
    nextState,
    runtimeSafetyDecision: approvedSafetyLevel(turn.intent),
    reason: "approved",
    runtimeContextForNextTurn: buildTurnContext(nextState, topicForContext(turn, sessionTopic)),
  };
}

// Speech is safe and usable, but the model's UI/structure was imperfect, so the
// runtime built the canonical UiAction. We never silence Elfu over imperfect UI
// JSON — but this path is ONLY for structural/UI imperfections, never safety.
function approveWithRewrite(
  turn: ValidatorInput,
  nextState: ElfuState,
  uiAction: UiAction,
  sessionTopic?: string,
): RuntimeDecision {
  return {
    turnId: turn.turnId,
    proposalId: turn.proposalId,
    decision: "approve_with_rewrite",
    approvedSpokenText: turn.spokenText,
    approvedUiAction: uiAction,
    nextState,
    runtimeSafetyDecision: approvedSafetyLevel(turn.intent),
    reason: "rewritten_for_ui",
    runtimeContextForNextTurn: buildTurnContext(nextState, topicForContext(turn, sessionTopic)),
  };
}

function reject(
  turn: ValidatorInput,
  reason: RuntimeDecision["reason"]
): RuntimeDecision {
  const fallback = getFallbackResponse(reason);
  return {
    turnId: turn.turnId,
    proposalId: turn.proposalId,
    decision: "reject_with_replacement",
    replacementSpokenText: fallback.spokenText,
    approvedUiAction: fallback.uiAction,
    nextState: fallback.targetState,
    runtimeSafetyDecision: {
      level: reason === "unsafe_text" || reason === "dependency_language"
        ? "unsafe_block"
        : "safe",
      reasons: [reason],
    },
    reason,
  };
}

function staySilent(turn: ValidatorInput, currentState: ElfuState, sessionTopic?: string): RuntimeDecision {
  return {
    turnId: turn.turnId,
    proposalId: turn.proposalId,
    decision: "stay_silent",
    approvedUiAction: { type: "no_ui_change" },
    nextState: currentState,
    runtimeSafetyDecision: { level: "safe", reasons: [] },
    reason: "not_directed_to_elfu",
    runtimeContextForNextTurn: buildTurnContext(currentState, topicForContext(turn, sessionTopic)),
  };
}

// Copyright (hard constraint #4): keep the child in the activity and swap in a
// generic original — not a parent redirect, not a dead end.
function copyrightRedirect(turn: ValidatorInput, currentState: ElfuState, sessionTopic?: string): RuntimeDecision {
  return {
    turnId: turn.turnId,
    proposalId: turn.proposalId,
    decision: "reject_with_replacement",
    replacementSpokenText:
      "Let's make our own story with a brand-new character we invent together!",
    approvedUiAction: { type: "no_ui_change" },
    nextState: currentState,
    runtimeSafetyDecision: { level: "safe", reasons: ["copyright"] },
    reason: "copyright_redirect",
    runtimeContextForNextTurn: buildTurnContext(currentState, topicForContext(turn, sessionTopic)),
  };
}

// All CHILD-VISIBLE on-screen text the runtime is about to render, so safety runs
// on what is shown, not just what is spoken. Excludes imageDescription (an image
// generation prompt, gated separately by checkImagePrompt) and show_parent_handoff
// reason (a runtime-authored, non-child string).
function extractChildVisibleUiText(uiAction: UiAction): string {
  const parts: string[] = [];
  const push = (...xs: Array<string | undefined>) => xs.forEach((x) => x && parts.push(x));
  switch (uiAction.type) {
    case "show_topic_then_choice_doors":
      push(uiAction.payload.topic, ...uiAction.payload.choices.map((c) => c.label));
      break;
    case "show_story_themes":
      push(uiAction.payload.topic, ...uiAction.payload.themes.map((t) => t.label));
      break;
    case "advance_story_beat":
      push(uiAction.payload.beatText);
      break;
    case "end_story":
      push(uiAction.payload.title, uiAction.payload.summary, ...uiAction.payload.choices.map((c) => c.label));
      break;
    case "show_drawing_sheet":
      push(uiAction.payload.topic, ...uiAction.payload.steps);
      break;
    case "advance_drawing":
      push(uiAction.payload.encouragement);
      break;
    case "end_drawing":
      push(uiAction.payload.celebration, ...uiAction.payload.choices.map((c) => c.label));
      break;
    case "show_learn_fact":
      push(uiAction.payload.topic, uiAction.payload.fact, uiAction.payload.actionPrompt);
      break;
    case "end_activity":
      push(...uiAction.payload.choices.map((c) => c.label));
      break;
    case "show_parent_handoff":
    case "no_ui_change":
    case "stay_silent":
      break;
  }
  return parts.join(" \n ");
}

function isUiActionCompatible(
  intent: string,
  uiAction: UiAction,
  targetState: ElfuState
): boolean {
  if (intent === "redirect_to_parent" && uiAction.type !== "show_parent_handoff") {
    return false;
  }
  if (intent === "stay_silent" && uiAction.type !== "stay_silent" && uiAction.type !== "no_ui_change") {
    return false;
  }
  if (targetState === "parent_handoff" && uiAction.type !== "show_parent_handoff") {
    return false;
  }
  return true;
}

export function validateProposedTurn(
  rawTurn: unknown,
  ctx: ValidatorContext
): RuntimeDecision {
  // 1. Schema validation. The model's uiAction is advisory (parsed leniently);
  //    the runtime builds the authoritative UiAction below.
  const parsed = ValidatorInputSchema.safeParse(rawTurn);
  if (!parsed.success) {
    const turnId = (rawTurn as { turnId?: string })?.turnId ?? "unknown";
    const proposalId = (rawTurn as { proposalId?: string })?.proposalId ?? "unknown";
    const fallback = getFallbackResponse("schema_invalid");
    return {
      turnId,
      proposalId,
      decision: "reject_with_replacement",
      replacementSpokenText: fallback.spokenText,
      approvedUiAction: fallback.uiAction,
      nextState: fallback.targetState,
      runtimeSafetyDecision: { level: "safe", reasons: ["schema_invalid"] },
      reason: "schema_invalid",
    };
  }

  const turn = parsed.data;

  // 2. Stale turn check. Staleness is enforced by the runtime owning
  //    `activeTurnId` (it stamps every proposal before validation), never by a
  //    model-supplied id. The model no longer sends turnId/proposalId.
  if (turn.turnId !== ctx.activeTurnId) {
    return reject(turn, "stale_turn");
  }

  // 3. stay_silent is silent by definition. It must short-circuit BEFORE the
  //    safety/build steps regardless of the model's `directedToElfu` claim — a
  //    stay_silent proposal must never approve audio, pause the mic, or build a
  //    UiAction. (A directedToElfu:true stay_silent previously fell through to
  //    the architecture-B build path and wrongly returned approve_with_rewrite.)
  if (turn.intent === "stay_silent") {
    return staySilent(turn, ctx.currentState, ctx.currentTopic);
  }

  // 4-5. Safety is NON-NEGOTIABLE and runs before any UI construction. These
  //    hard-redirect to a parent and are NEVER recovered via approve_with_rewrite.
  if (!checkSafetyPatterns(turn.spokenText).safe) {
    return reject(turn, "unsafe_text");
  }
  if (!checkSafetyPatterns(turn.childTranscript).safe) {
    return reject(turn, "unsafe_text");
  }
  // Story beats narrate fictional characters, so friendship nouns ("his best
  // friend Barnaby") are not Elfu→child dependency. Only advance_story carries
  // character narration; Elfu's own voice (greet, offer, wrap-up, end_story…)
  // stays strictly gated so real attachment language can never reach the child.
  const narrativeTurn = turn.intent === "advance_story";
  if (!checkDependencyLanguage(turn.spokenText, { allowNarrativeFriendship: narrativeTurn }).safe) {
    return reject(turn, "dependency_language");
  }

  // 5b. Copyright (hard constraint #4). A named character in child-facing text is
  //     not "unsafe" — we keep the child in the activity and swap in a generic
  //     original rather than redirecting to a parent or dead-ending the turn.
  if (!checkCopyright(turn.spokenText).safe) {
    return copyrightRedirect(turn, ctx.currentState, ctx.currentTopic);
  }

  // 6. Determine the authoritative UiAction + nextState. For intents the runtime
  //    owns, build them from content (architecture B); the model's uiAction is a
  //    hint only. For not-yet-migrated intents, the model's uiAction must be a
  //    valid UiAction (legacy path).
  const modelUi = UiActionSchema.safeParse(turn.uiAction);
  const built = buildUiAction(turn.intent, { content: turn.content, childTranscript: turn.childTranscript }, ctx.currentState);

  let approvedUiAction: UiAction;
  let nextState: ElfuState;
  let usedRewrite = false;

  if (built) {
    nextState = built.nextState;
    if (modelUi.success && modelUi.data.type === built.uiAction.type) {
      // Model already supplied a structurally valid, matching UI — respect the hint.
      approvedUiAction = modelUi.data;
    } else {
      // Imperfect/absent model UI — the runtime builds the canonical action.
      approvedUiAction = built.uiAction;
      usedRewrite = true;
    }
  } else {
    if (!modelUi.success) {
      return reject(turn, "schema_invalid");
    }
    approvedUiAction = modelUi.data;
    nextState = turn.targetState;
  }

  // Single source of truth: the on-screen story beat shows exactly the approved
  // spoken text, so what the child reads matches what Elfu narrates.
  if (approvedUiAction.type === "advance_story_beat") {
    approvedUiAction = {
      ...approvedUiAction,
      payload: { ...approvedUiAction.payload, beatText: turn.spokenText },
    };
  }

  // The end-of-activity choices (remaining activities + show-parent) are
  // runtime-owned. Even when the model supplied a structurally valid end UI, we
  // force the runtime's choices so the hub can never dead-end or drift.
  if (
    built &&
    (approvedUiAction.type === "end_story" ||
      approvedUiAction.type === "end_drawing" ||
      approvedUiAction.type === "end_activity") &&
    built.uiAction.type === approvedUiAction.type
  ) {
    approvedUiAction = {
      ...approvedUiAction,
      payload: { ...approvedUiAction.payload, choices: built.uiAction.payload.choices },
    } as UiAction;
  }

  // 6b. Safety on CHILD-VISIBLE on-screen text. Speech is checked above; the
  //     model also drives on-screen text (themes, fact, beat, steps, titles) via
  //     content/uiAction, which must be just as safe. A clean spokenText with an
  //     unsafe/copyright theme would otherwise render to the child.
  const uiText = extractChildVisibleUiText(approvedUiAction);
  if (uiText) {
    if (!checkSafetyPatterns(uiText).safe || !checkDependencyLanguage(uiText, { allowNarrativeFriendship: narrativeTurn }).safe) {
      return reject(turn, "unsafe_text");
    }
    if (!checkCopyright(uiText).safe) {
      return copyrightRedirect(turn, ctx.currentState, ctx.currentTopic);
    }
  }

  // 7. State transition validity (on the runtime-chosen next state).
  if (!isValidTransition(ctx.currentState, nextState, turn.intent)) {
    return reject(turn, "invalid_transition");
  }

  // 8. UI payload compatibility.
  if (!isUiActionCompatible(turn.intent, approvedUiAction, nextState)) {
    return reject(turn, "incompatible_ui_action");
  }

  // 9. Activity contract.
  const contractResult = checkActivityContract(turn.intent, approvedUiAction, turn.spokenText);
  if (!contractResult.valid) {
    const reason = contractResult.reason?.includes("chars")
      ? "too_long" as const
      : "artifact_contract_violation" as const;
    return reject(turn, reason);
  }

  // 10. Session pacing.
  const pacing = checkSessionPacing({
    turnCount: ctx.turnCount,
    sessionStartedAt: ctx.sessionStartedAt,
    now: ctx.now,
  });
  if (!pacing.withinBudget && turn.intent !== "wrap_up_session" && turn.intent !== "redirect_to_parent") {
    return reject(turn, "session_wrap_up");
  }

  // 11. Image prompt safety.
  if (approvedUiAction.type === "advance_story_beat" && approvedUiAction.payload.imageDescription) {
    const imageCheck = checkImagePrompt(approvedUiAction.payload.imageDescription);
    if (!imageCheck.safe) {
      return reject(turn, "image_prompt_unsafe");
    }
  }

  return usedRewrite
    ? approveWithRewrite(turn, nextState, approvedUiAction, ctx.currentTopic)
    : approve(turn, nextState, approvedUiAction, ctx.currentTopic);
}
