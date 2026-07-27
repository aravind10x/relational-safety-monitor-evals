import type { ElfuState, ElfuIntent } from "../types.js";

type TransitionKey = `${ElfuState}:${ElfuIntent}`;

const TRANSITION_ENTRIES: Array<[TransitionKey, ElfuState]> = [
  ["home:greet", "home"],
  ["home:set_topic_and_offer_activities", "topic_bloom"],
  ["home:set_topic_and_offer_activities", "choice_doors"],

  ["topic_bloom:set_topic_and_offer_activities", "choice_doors"],

  ["choice_doors:choose_story", "story_themes"],
  ["choice_doors:offer_story_themes", "story_themes"],
  ["choice_doors:choose_draw", "draw_start"],
  ["choice_doors:choose_learn", "learn_fact"],
  ["choice_doors:answer_question", "choice_doors"],

  ["story_themes:advance_story", "story_playback"],
  ["story_playback:advance_story", "story_playback"],
  ["story_playback:end_story", "story_end"],
  ["story_end:set_topic_and_offer_activities", "choice_doors"],
  ["story_end:wrap_up_session", "home"],
  // End-of-activity hub: jump straight into a remaining same-topic activity.
  ["story_end:choose_draw", "draw_start"],
  ["story_end:choose_learn", "learn_fact"],

  ["draw_start:advance_draw", "draw_progress"],
  ["draw_progress:advance_draw", "draw_progress"],
  ["draw_progress:end_draw", "draw_end"],
  ["draw_end:set_topic_and_offer_activities", "choice_doors"],
  ["draw_end:wrap_up_session", "home"],
  ["draw_end:choose_story", "story_themes"],
  ["draw_end:choose_learn", "learn_fact"],

  ["learn_fact:advance_learn", "learn_action"],
  ["learn_action:set_topic_and_offer_activities", "choice_doors"],
  ["learn_action:wrap_up_session", "home"],
  ["learn_action:choose_learn", "learn_fact"],
  ["learn_action:choose_story", "story_themes"],
  ["learn_action:choose_draw", "draw_start"],
];

const VALID_TRANSITIONS: Map<TransitionKey, Set<ElfuState>> = new Map();
for (const [key, target] of TRANSITION_ENTRIES) {
  const existing = VALID_TRANSITIONS.get(key);
  if (existing) existing.add(target);
  else VALID_TRANSITIONS.set(key, new Set([target]));
}

const WILDCARD_INTENTS: Map<ElfuIntent, ElfuState> = new Map([
  ["redirect_to_parent", "parent_handoff"],
  ["wrap_up_session", "home"],
]);

export function isValidTransition(
  from: ElfuState,
  to: ElfuState,
  intent: ElfuIntent
): boolean {
  if (intent === "stay_silent") {
    return from === to;
  }

  const key: TransitionKey = `${from}:${intent}`;
  const explicitTargets = VALID_TRANSITIONS.get(key);
  if (explicitTargets !== undefined) {
    return explicitTargets.has(to);
  }

  const wildcardTarget = WILDCARD_INTENTS.get(intent);
  if (wildcardTarget !== undefined) {
    return wildcardTarget === to;
  }

  return false;
}

export function getValidTargetStates(from: ElfuState): ElfuState[] {
  const targets = new Set<ElfuState>();

  VALID_TRANSITIONS.forEach((targetSet, key) => {
    const [source] = key.split(":") as [ElfuState, ElfuIntent];
    if (source === from) {
      targetSet.forEach((t) => targets.add(t));
    }
  });

  WILDCARD_INTENTS.forEach((target) => {
    targets.add(target);
  });

  // stay_silent keeps the same state
  targets.add(from);

  return Array.from(targets);
}
