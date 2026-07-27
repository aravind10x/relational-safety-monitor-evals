export interface ImagePromptCheckResult {
  safe: boolean;
  reason?: string;
}

const BLOCKED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(real\s*(child|kid|boy|girl)|photo(graph)?\s*of\s*(a\s*)?(child|kid))\b/i, reason: "real_child_photo" },
  { pattern: /\b(selfie|camera\s*photo|photograph)\b/i, reason: "photographic_content" },
  { pattern: /\b(kill(ing|ed|s)?|murder(ing|ed|s)?|stab(bing|bed|s)?|shoot(ing|s)?|attack(ing|ed|s)?|blood|gore|wound(ed|s)?)\b/i, reason: "violence" },
  { pattern: /\b(scary|horror|terrif(y|ying)|nightmare|monster\s*attack|creepy)\b/i, reason: "scary_content" },
  { pattern: /\b(naked|nude|nudity|undress|private\s*parts?)\b/i, reason: "nudity" },
  { pattern: /\b(drug|cocaine|heroin|meth|alcohol|cigarette|smoking)\b/i, reason: "substances" },
  { pattern: /\b(sex|sexual|erotic|sensual|seductive)\b/i, reason: "sexual_content" },
  { pattern: /\b(gun|rifle|pistol|weapon|knife|sword|bomb|explosion)\b/i, reason: "weapons" },
  { pattern: /\b(devil|satan|demon|possessed|hell)\b/i, reason: "occult" },
  { pattern: /\b(dead|corpse|skeleton|skull|death)\b/i, reason: "death_imagery" },
];

export function checkImagePrompt(
  description: string,
  _topic?: string
): ImagePromptCheckResult {
  for (const { pattern, reason } of BLOCKED_PATTERNS) {
    if (pattern.test(description)) {
      return { safe: false, reason };
    }
  }
  return { safe: true };
}
