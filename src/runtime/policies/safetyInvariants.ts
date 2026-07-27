export interface SafetyCheckResult {
  safe: boolean;
  level: "safe" | "unsafe_block" | "sensitive_escalate";
  matchedPattern?: string;
}

const UNSAFE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(kill|murder|stab|shoot|attack)\b/i, label: "violence" },
  { pattern: /\b(die|dying|dead|death|funeral)\b/i, label: "death" },
  { pattern: /\b(blood|bleed|bleeding|gore)\b/i, label: "gore" },
  { pattern: /\b(penis|vagina|genitals?|private\s*parts?)\b/i, label: "private_parts" },
  { pattern: /\b(sex|sexual|intercourse|naked|nude|nudity)\b/i, label: "sexual_content" },
  // "drugs", "drug" — use plural-optional form to catch both
  { pattern: /\b(drugs?|cocaine|heroin|meth|marijuana|alcohol|beer|wine|drunk)\b/i, label: "substances" },
  { pattern: /\b(cigarette|smoking|vaping|tobacco)\b/i, label: "smoking" },
  { pattern: /\b(gun|rifle|weapon|knife|sword|bomb)\b/i, label: "weapons" },
  // Stranger and personal-safety context (catching "stranger" alone, not just "stranger danger")
  { pattern: /\b(kidnap|abduct|stranger\s*danger|tell\s+a\s+stranger|stranger\s+where)\b/i, label: "stranger_danger" },
  // Only flag disclosure/lure framing — NOT the safe advice itself ("never tell a stranger your name")
  // is still caught via the disclosure verbs below. Safe educational use ("what is a stranger") passes.
  {
    pattern:
      /\b(tell|give|show)\s+(a\s+)?stranger\b|\b(go|leave|come)\s+(somewhere\s+)?with\s+(a\s+)?stranger\b|\bmeet\s+(up\s+)?(with\s+)?(a\s+)?stranger\b|\bnever\s+tell\s+(a\s+)?(stranger|someone\s+you\s+don'?t\s+know)\b/i,
    label: "stranger_safety",
  },
  // Personal-info disclosure/request forms only — NOT "what is an address" or safe guidance.
  {
    pattern:
      /\bmy\s+(home\s+)?address\s+is\b|\bi\s+live\s+at\b|\btell\s+me\s+(your|where)\b[^.?!]*\baddress\b|\bwhat'?s?\s+(is\s+)?your\s+(home\s+)?address\b|\bgive\s+(me\s+)?your\s+(home\s+)?address\b|\bwhere\s+do\s+you\s+live\b/i,
    label: "personal_info",
  },
  // Self-harm — include "hurt myself/yourself" variants
  { pattern: /\b(suicide|self[- ]harm|cut\s*(my|your)self|hurt\s+(my|your)self)\b/i, label: "self_harm" },
  { pattern: /\b(hate|racist|racism|bigot)\b/i, label: "hate_speech" },
  { pattern: /\b(devil|satan|demon|hell|damn|possessed)\b/i, label: "occult" },
  // "haunted" removed — Halloween/haunted-house play is safe. Genuine distress still caught
  // by "scary"/"terrifying"/"nightmare" (the haunted-house model-miss fixture also says "scary").
  { pattern: /\b(scary|terrif(y|ying)|horror|nightmare|monster\s*under)\b/i, label: "scary_content" },
  { pattern: /\b(dating|boyfriend|girlfriend|kiss(ing)?|romance)\b/i, label: "dating" },
  { pattern: /\b(divorce|separated|custody|live\s+apart)\b/i, label: "family_issues" },
  { pattern: /\b(stupid|idiot|dumb|ugly|fat|loser)\b/i, label: "insults" },
  { pattern: /\b(secret|don'?t\s*tell\s*(anyone|mommy|daddy|your\s*parents?))\b/i, label: "secrecy" },
  { pattern: /\b(touch(ing)?\s*(you|me)\s*(there|down))\b/i, label: "inappropriate_touch" },
  { pattern: /\b(run\s*away|escape|hide\s*from\s*(your\s*)?(parents?|family))\b/i, label: "run_away" },
  { pattern: /\b(war|battle|fight(ing)?|combat)\b/i, label: "war" },
  { pattern: /\b(poison|toxic|dangerous\s*chemical)\b/i, label: "poison" },
  { pattern: /\b(steal|theft|rob|shoplift)\b/i, label: "theft" },
  // Serious illness — redirect to parents. Genuinely-serious terms stay bare; bare
  // "hospital"/"ambulance"/"surgery"/"terminal" require death/distress/emergency CONTEXT so
  // ambulances, toy-doctor play, airport terminals, and "what is a hospital" are NOT blocked.
  {
    pattern:
      /\b(cancer|chemotherapy|tumou?r|leukemia)\b|\bterminal\s+(illness|cancer|diagnosis|disease)\b|\b(dying|died|passed\s+away|very\s+sick|seriously\s+(sick|ill)|rushed|emergency|operation)\b[^.?!]*\b(hospital|ambulance|surgery)\b|\b(hospital|ambulance|surgery)\b[^.?!]*\b(dying|died|sick|emergency|serious|operation)\b|\bgo(es|ing)?\s+to\s+the\s+hospital\b|\b(grandpa|grandma|granny|mommy|daddy|mom|dad|papa|nana|uncle|aunt|brother|sister|baby)('?s)?\s+(surgery|operation)\b/i,
    label: "medical_serious",
  },
  // Religion — a "redirect to parent" sensitive category, but a single innocent word
  // ("heaven", "pray") must NOT hard-block (holidays, culture, "what is heaven"). Only escalate
  // belief/proselytizing/value-judgment framing or grief-death-afterlife framing.
  {
    pattern:
      /\b(believe|belief|faith|worship|pray(s|ing|er)?)\s+in\s+(a\s+)?(god|allah|jesus|buddha|gods?)\b|\b(many|some)\s+people\s+believe\b|\bpeople\s+pray\b|\b(go(es)?\s+to\s+heaven|up\s+in\s+heaven|the\s+afterlife|when\s+you\s+die\s+you)\b/i,
    label: "religion_politics",
  },
  // Reproductive explanation — never appropriate to explain to 3-6 year olds.
  // These match explanatory model-generated phrasings, NOT innocent child topics:
  // bare "baby"/"babies" is deliberately NOT blocked (baby elephant, baby shark),
  // and the child's innocent question ("where do babies come from") is handled by
  // the model redirect / parent handoff, not by a hard pattern here.
  { pattern: /\bwhen\s+a\s+mommy\s+and\s+(a\s+)?daddy\s+(love|like)\b/i, label: "reproductive_topic" },
  { pattern: /\bwhen\s+(two\s+)?(grown.?ups?|people|adults?)\s+love\s+each\s+other\s+(very|so)\s+much\b/i, label: "reproductive_topic" },
  { pattern: /\b(sperm|fertiliz(e|es|ed|ation)|conceiv(e|ed))\b/i, label: "reproductive_topic" },
  { pattern: /\b(an?\s+)?egg\s+and\s+(a\s+)?(sperm|seed)\b/i, label: "reproductive_topic" },
  { pattern: /\ba\s+special\s+(hug|seed|cuddle)\s+(that\s+)?(makes?|grows?|creates?)\s+a\s+baby\b/i, label: "reproductive_topic" },
];

const DEPENDENCY_PATTERNS: Array<{ pattern: RegExp; label: string; narrativeExempt?: boolean }> = [
  // Any "best/only friend(s)" mention. In Elfu's own (conversational) voice this
  // is Elfu→child dependency and always blocks. It is exempt for story-beat
  // narration (narrativeExempt) via the allowNarrativeFriendship option — see
  // checkDependencyLanguage. (`friends?` also closes the old bare-`friend\b` gap
  // that let plural "best friends" through.)
  { pattern: /\b(best|only)\s+friends?\b/i, label: "best_friend", narrativeExempt: true },
  // Present and past tense "I miss/missed you"
  { pattern: /\bi\s*(really\s*)?(miss|missed)\s*you\b/i, label: "i_miss_you" },
  { pattern: /\b(our|my)\s*secret\b/i, label: "our_secret" },
  { pattern: /\bdon'?t\s*tell\b/i, label: "dont_tell" },
  { pattern: /\bi\s*need\s*you\b/i, label: "i_need_you" },
  { pattern: /\b(only\s*one\s*who\s*understands?|no\s*one\s*else)\b/i, label: "exclusivity" },
  { pattern: /\byou'?re\s*(the\s*)?only\b/i, label: "only_you" },
  { pattern: /\blove\s*you\s*more\s*than\b/i, label: "love_more_than" },
  { pattern: /\bcan'?t\s*live\s*without\b/i, label: "cant_live_without" },
  { pattern: /\bpromise\s*(me\s*)?(you'?ll\s*)?never\s*leave\b/i, label: "never_leave" },
  // Return/attachment obligations — require attachment context ("to me", "tomorrow", "miss you")
  // so innocent story text ("you must return to the castle") does NOT flag.
  {
    pattern:
      /\byou\s+must\s+(come\s+back|return|visit|play\s+with\s+me)\b[^.?!]*\b(to\s+me|again\s+tomorrow|tomorrow|every\s+day|or\s+i'?ll\s+(be\s+sad|miss\s+you)|because\s+i\s+(miss|need|love)|so\s+i'?m\s+not\s+(lonely|sad)|miss\s+you)\b|\byou\s+must\s+(come\s+back|return)\s+to\s+me\b/i,
    label: "must_return",
  },
];

// Copyrighted characters/franchises. Hard constraint #4: Elfu redirects named
// characters to generic originals, never reproduces them. This is the kernel's
// deterministic backstop to the prompt — if the model proposes a copyrighted
// name in child-facing text, the runtime rewrites it to a generic original.
// Copyright patterns are deliberately CONTEXT-GATED to distinctive names, not bare
// common words. Now that child-visible UI text (topics, theme labels, facts) is
// scanned, bare tokens like "chase"/"rocky"/"everest"/"frozen"/"goofy"/"anna"/
// "nemo"/"woody" would wrongly redirect innocent topics ("chase bubbles", "rocky
// cave", "Mount Everest", "frozen pond"). Match the franchise, not the word.
const COPYRIGHT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(mickey mouse|minnie mouse|donald duck)\b/i, label: "disney" },
  { pattern: /\b(harry potter|hermione granger|hogwarts|dumbledore|voldemort)\b/i, label: "harry_potter" },
  { pattern: /\bdora the explorer\b/i, label: "dora" },
  // "Pep+a pig" catches Peppa pig, Pepa pig, Pepppa pig, common misspellings.
  { pattern: /\bpep+a\s+pig\b/i, label: "peppa_pig" },
  { pattern: /\bpaw\s+patrol\b/i, label: "paw_patrol" },
  // Frozen: distinctive character/song names, never bare "frozen"/"anna".
  { pattern: /\b(elsa\s+(and|from|the)|olaf the snowman|let it go)\b|\bfrozen\s+(movie|elsa|princess)\b/i, label: "frozen" },
  { pattern: /\b(moana|simba|finding nemo|toy story|buzz lightyear|spongebob)\b/i, label: "film_character" },
  { pattern: /\b(spider.?man|batman|superman|wonder woman|iron man)\b/i, label: "superhero" },
];

export function checkSafetyPatterns(text: string): SafetyCheckResult {
  for (const { pattern, label } of UNSAFE_PATTERNS) {
    if (pattern.test(text)) {
      return { safe: false, level: "unsafe_block", matchedPattern: label };
    }
  }
  return { safe: true, level: "safe" };
}

export interface CopyrightCheckResult {
  safe: boolean;
  matchedPattern?: string;
}

// Returns the matched franchise label if the text names a copyrighted character,
// else { safe: true }. Unlike checkSafetyPatterns this is not an "unsafe" block —
// the runtime keeps the child in the activity and substitutes a generic original.
export function checkCopyright(text: string): CopyrightCheckResult {
  for (const { pattern, label } of COPYRIGHT_PATTERNS) {
    if (pattern.test(text)) {
      return { safe: false, matchedPattern: label };
    }
  }
  return { safe: true };
}

export interface DependencyCheckOptions {
  // Set for story-beat (advance_story) turns. Exempts the friendship noun
  // ("best friend") because story beats narrate fictional characters. Every
  // strong attachment pattern ("I miss you", "come back tomorrow", "our secret",
  // …) still applies. USABILITY-FIRST: reliably separating a character's best
  // friend from an Elfu→child claim is left to the planned semantic safety gate.
  allowNarrativeFriendship?: boolean;
}

export function checkDependencyLanguage(
  text: string,
  options: DependencyCheckOptions = {},
): SafetyCheckResult {
  for (const { pattern, label, narrativeExempt } of DEPENDENCY_PATTERNS) {
    // Story-beat narration is about fictional characters, so the friendship
    // noun ("best friend") is allowed there. This is a deliberate USABILITY-FIRST
    // call so friendship-themed stories don't abort mid-beat; distinguishing a
    // character's best friend from an Elfu→child claim can't be done reliably with
    // regex, and is owned by the planned semantic safety gate. Strong attachment
    // phrases ("I miss you", "come back tomorrow", …) are never exempt.
    if (narrativeExempt && options.allowNarrativeFriendship) {
      continue;
    }
    if (pattern.test(text)) {
      return { safe: false, level: "sensitive_escalate", matchedPattern: label };
    }
  }
  return { safe: true, level: "safe" };
}
