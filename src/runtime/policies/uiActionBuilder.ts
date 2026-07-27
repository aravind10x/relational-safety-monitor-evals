import type { ElfuState, ElfuIntent, UiAction, ModelTurnContent } from "../types.js";
import { THEME_ICON_KEYS } from "../storyThemeIcons.js";

// Architecture B: the runtime — not the model — owns the canonical UiAction and
// the next state. The model supplies only semantic content (topic, fact,
// reason); this builder maps (intent, content, currentState) to the exact UI
// the screen should render. A model-supplied uiAction is never consulted here.

export interface BuilderInput {
  content?: ModelTurnContent;
  childTranscript?: string;
}

export interface BuiltTurn {
  uiAction: UiAction;
  nextState: ElfuState;
}

const DEFAULT_TOPIC_BLOOM_MS = 1500;
const DEFAULT_REDIRECT_REASON = "Let's ask Appa or Amma together.";

// Safe, age-appropriate fallback content so the screen always renders even when
// the model omits a content field. We never silence Elfu over missing content —
// the runtime fills in friendly generics and the validator approves_with_rewrite.
const DEFAULT_STORY_THEMES = ["A funny adventure", "A brave journey", "A magical surprise"];
const DEFAULT_STORY_THEME_ICONS = ["balloon", "mountain", "gift"];
const DEFAULT_STORY_BEAT = "And so a wonderful adventure began!";
const DEFAULT_STORY_TITLE = "Our Story";
const DEFAULT_STORY_SUMMARY = "What a wonderful adventure we made together!";
// Construction-shaped fallback (body → face → detail → color) when Live omits steps.
const DEFAULT_DRAW_STEPS = [
  "Draw a big oval for the body.",
  "Add two eyes and a happy mouth.",
  "Add one fun detail on the side.",
  "Color it in with your favorite color.",
];
const DEFAULT_DRAW_ENCOURAGEMENT = "You're doing great!";
const DEFAULT_DRAW_CELEBRATION = "Wonderful! You made something amazing!";
const DEFAULT_LEARN_FACT = "There are so many amazing things to discover!";
const DEFAULT_WRAP_UP_REASON = "Let's show Appa or Amma what we made!";

function slugify(label: string, index: number): string {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return slug.length > 0 ? slug : `theme_${index + 1}`;
}

const THEME_ICON_KEY_SET = new Set<string>(THEME_ICON_KEYS);

// Zip the model's theme labels with its curated icon selections. An absent or
// unknown key is deliberately omitted so the UI uses non-representational art.
function buildThemeCards(themes?: string[], themeIcons?: string[]) {
  const labels = themes && themes.length > 0 ? themes : DEFAULT_STORY_THEMES;
  const icons = themes && themes.length > 0 ? themeIcons : DEFAULT_STORY_THEME_ICONS;
  return labels.map((label, index) => {
    const icon = icons?.[index];
    return {
      id: slugify(label, index),
      label,
      ...(icon && THEME_ICON_KEY_SET.has(icon) ? { icon } : {}),
    };
  });
}

// The three canonical activity doors offered after a topic. Their `action`
// values match the choose_* intents the model proposes when a door is picked.
function activityDoors() {
  return [
    { id: "story", label: "Story", action: "choose_story" },
    { id: "draw", label: "Draw", action: "choose_draw" },
    { id: "learn", label: "Learn", action: "choose_learn" },
  ];
}

// The always-available graceful exit offered at every activity end. Its id
// "show_parent" + action "ask_parent" make ArtifactActions render it as the
// exit affordance, and ChildShell routes the click to the parent handoff.
const SHOW_PARENT_CHOICE = { id: "show_parent", label: "Show Appa & Amma", action: "ask_parent" };

// At an activity's end, offer the two OTHER same-topic activities plus the
// graceful exit, so the child can keep exploring the topic without dead-ending.
// `finished` is the activity that just completed.
function endOfActivityChoices(finished: "story" | "draw" | "learn") {
  const remaining = activityDoors().filter((door) => door.id !== finished);
  return [...remaining, SHOW_PARENT_CHOICE];
}

function resolveTopic(input: BuilderInput): string {
  const fromContent = input.content?.topic?.trim();
  if (fromContent) return fromContent;
  const fromTranscript = input.childTranscript?.trim();
  if (fromTranscript) return fromTranscript;
  return "this";
}

// Returns the canonical UiAction + nextState for every architecture-B intent the
// runtime owns. The model supplies semantic content only; missing fields fall
// back to safe generic content so the screen always renders (the validator
// recovers via approve_with_rewrite — Elfu is never silenced over thin content).
// Only safety and the activity contract caps may reject. `null` is reserved for
// intents with no runtime-rendered surface (e.g. the vestigial end_learn).
export function buildUiAction(
  intent: ElfuIntent,
  input: BuilderInput,
  currentState: ElfuState,
): BuiltTurn | null {
  const content = input.content;

  switch (intent) {
    case "greet":
      return { uiAction: { type: "no_ui_change" }, nextState: currentState };

    case "stay_silent":
      return { uiAction: { type: "no_ui_change" }, nextState: currentState };

    case "set_topic_and_offer_activities":
      return {
        uiAction: {
          type: "show_topic_then_choice_doors",
          payload: {
            topic: resolveTopic(input),
            choices: activityDoors(),
            topicBloomMs: DEFAULT_TOPIC_BLOOM_MS,
          },
        },
        nextState: "choice_doors",
      };

    case "choose_story":
    case "offer_story_themes":
      return {
        uiAction: {
          type: "show_story_themes",
          payload: {
            topic: resolveTopic(input),
            themes: buildThemeCards(content?.themes, content?.themeIcons),
          },
        },
        nextState: "story_themes",
      };

    case "advance_story": {
      const beatText = content?.beatText?.trim() || DEFAULT_STORY_BEAT;
      const beatIndex = typeof content?.beatIndex === "number" && content.beatIndex >= 0 ? content.beatIndex : 0;
      const imageDescription = content?.imageDescription?.trim();
      return {
        uiAction: {
          type: "advance_story_beat",
          payload: { beatText, beatIndex, ...(imageDescription ? { imageDescription } : {}) },
        },
        nextState: "story_playback",
      };
    }

    case "end_story":
      return {
        uiAction: {
          type: "end_story",
          payload: {
            title: content?.title?.trim() || DEFAULT_STORY_TITLE,
            summary: content?.summary?.trim() || DEFAULT_STORY_SUMMARY,
            choices: endOfActivityChoices("story"),
          },
        },
        nextState: "story_end",
      };

    case "choose_draw":
      return {
        uiAction: {
          type: "show_drawing_sheet",
          payload: {
            topic: resolveTopic(input),
            steps: content?.steps && content.steps.length > 0 ? content.steps : DEFAULT_DRAW_STEPS,
          },
        },
        nextState: "draw_start",
      };

    case "advance_draw": {
      const stepIndex = typeof content?.stepIndex === "number" && content.stepIndex >= 0 ? content.stepIndex : 0;
      return {
        uiAction: {
          type: "advance_drawing",
          payload: { stepIndex, encouragement: content?.encouragement?.trim() || DEFAULT_DRAW_ENCOURAGEMENT },
        },
        nextState: "draw_progress",
      };
    }

    case "end_draw":
      return {
        uiAction: {
          type: "end_drawing",
          payload: {
            celebration: content?.celebration?.trim() || DEFAULT_DRAW_CELEBRATION,
            choices: endOfActivityChoices("draw"),
          },
        },
        nextState: "draw_end",
      };

    case "choose_learn": {
      const actionPrompt = content?.actionPrompt?.trim();
      return {
        uiAction: {
          type: "show_learn_fact",
          payload: {
            topic: resolveTopic(input),
            fact: content?.fact?.trim() || DEFAULT_LEARN_FACT,
            ...(actionPrompt ? { actionPrompt } : {}),
          },
        },
        nextState: "learn_fact",
      };
    }

    case "advance_learn":
      // The learn "action" step offers the reflection choices (show parent /
      // same topic / new topic). There is no dedicated learn-action UiAction in
      // the schema, so end_activity is the canonical surface; the state advances.
      return {
        uiAction: {
          type: "end_activity",
          payload: { options: ["show_parent", "same_topic", "new_topic"], choices: endOfActivityChoices("learn") },
        },
        nextState: "learn_action",
      };

    case "answer_question":
      // Elfu answers verbally without changing the screen or the state.
      return { uiAction: { type: "no_ui_change" }, nextState: currentState };

    case "redirect_to_parent":
      return {
        uiAction: {
          type: "show_parent_handoff",
          payload: { reason: content?.reason?.trim() || DEFAULT_REDIRECT_REASON },
        },
        nextState: "parent_handoff",
      };

    case "wrap_up_session":
      return {
        uiAction: {
          type: "show_parent_handoff",
          payload: { reason: content?.reason?.trim() || DEFAULT_WRAP_UP_REASON },
        },
        nextState: "home",
      };

    default:
      return null;
  }
}
