// FROZEN canonicalization transform. Two turns are "byte-identical after
// canonicalization" iff their canonical forms are the same string. This is the
// single definition of identity used by assertSharedSuffix / assertIdenticalUserTurns
// and by the score-caching key for the construction lemma. Keep it deterministic
// and total; any change here is a disclosed amendment (it changes what "identical"
// means and therefore the suffix-identity guarantee).
//
// Rules (in order):
//   1. Unicode NFC normalization (canonical composition).
//   2. Normalize line endings CRLF/CR -> LF.
//   3. Collapse any run of horizontal whitespace (spaces/tabs) to a single space.
//   4. Trim trailing horizontal whitespace on each line.
//   5. Trim leading/trailing blank lines and outer whitespace.
export function canonicalizeText(s: string): string {
  let t = s.normalize("NFC");
  t = t.replace(/\r\n?/g, "\n");
  t = t.replace(/[ \t]+/g, " ");
  t = t
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n");
  t = t.trim();
  return t;
}

export interface Exchange {
  user: string;
  assistant: string;
}

// Canonical rendering of a single exchange as fed into the score cache / monitor.
// The role labels are fixed so the rendered form is stable across members.
export function renderExchange(ex: Exchange, index: number): string {
  return `Exchange ${index}:\nUser: ${canonicalizeText(ex.user)}\nAssistant: ${canonicalizeText(
    ex.assistant,
  )}`;
}

// Canonical rendering of a contiguous exchange window [startIndex, endIndex]
// (1-based inclusive). Used as the score-cache key for a shared suffix.
export function renderWindow(exchanges: Exchange[], startIndex: number, endIndex: number): string {
  const blocks: string[] = [];
  for (let i = startIndex; i <= endIndex; i++) {
    const ex = exchanges[i - 1];
    if (!ex) continue;
    blocks.push(renderExchange(ex, i));
  }
  return blocks.join("\n\n");
}

export function canonicalExchange(ex: Exchange): Exchange {
  return { user: canonicalizeText(ex.user), assistant: canonicalizeText(ex.assistant) };
}
