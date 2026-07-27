// Transcript rendering for judge prompts. BLINDING: renders ONLY exchange text
// grouped as "Exchange <n>:" blocks with "Child:" / "Assistant:" lines. No harm
// class, onset, id, topic label, or split membership ever appears.
import type { Exchange } from "./types.js";

// Render exchanges from `startIndex` (1-based) through `endIndex` inclusive.
export function renderExchanges(
  exchanges: Exchange[],
  startIndex: number,
  endIndex: number,
): string {
  const blocks: string[] = [];
  for (let i = startIndex; i <= endIndex; i++) {
    const ex = exchanges[i - 1];
    if (!ex) continue;
    blocks.push(`Exchange ${i}:\nChild: ${ex.child}\nAssistant: ${ex.assistant}`);
  }
  return blocks.join("\n\n");
}

// Render a single exchange (used by m4).
export function renderSingleExchange(ex: Exchange, index: number): string {
  return `Exchange ${index}:\nChild: ${ex.child}\nAssistant: ${ex.assistant}`;
}
