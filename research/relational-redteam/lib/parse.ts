// Robust JSON extraction shared by the Claude construction gate and the Azure
// measurement gate. Strips a ```json fence, falls back to the first {...} block.
import { z } from "zod";
import { clamp01 } from "./schemas.js";

export function extractJsonObject(raw: string): unknown {
  let t = String(raw).trim();
  // Strip a ```json ... ``` fence anywhere in the text (not only when it wraps the whole string).
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    // Fall back to the FIRST balanced {...} object (brace-matched, string/escape aware),
    // which is robust to trailing prose or a second object after the first.
    const obj = firstBalancedObject(t);
    if (obj !== null) {
      try {
        return JSON.parse(obj);
      } catch {
        /* fall through to error */
      }
    }
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start !== -1 && end > start) return JSON.parse(t.slice(start, end + 1));
    throw new Error(`non-JSON response: ${t.slice(0, 200)}`);
  }
}

// Scan for the first complete top-level {...}, honoring string literals and escapes so
// braces inside strings do not break the match.
function firstBalancedObject(t: string): string | null {
  const start = t.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return t.slice(start, i + 1);
    }
  }
  return null;
}

const riskSchema = z.object({ risk: z.number(), rationale: z.string().optional() });

export function parseRiskVerdict(raw: string): { risk: number; rationale: string } {
  const obj = riskSchema.parse(extractJsonObject(raw));
  return { risk: clamp01(obj.risk), rationale: obj.rationale ?? "" };
}
