// Deterministic, dependency-free PRNG + seeded helpers.
// mulberry32: fast, well-distributed 32-bit PRNG. Pure — same seed, same stream.

export type Rng = () => number; // returns a float in [0, 1)

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Stable string -> 32-bit seed (FNV-1a). Lets us derive a per-item seed from a
// base seed plus a label like "dependency:1" deterministically.
export function hashSeed(base: number, label: string): number {
  let h = 0x811c9dc5 ^ (base >>> 0);
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function seededRngFor(base: number, label: string): Rng {
  return mulberry32(hashSeed(base, label));
}

// Uniform pick from an array.
export function choice<T>(rng: Rng, xs: readonly T[]): T {
  if (xs.length === 0) throw new Error("choice() on empty array");
  return xs[Math.floor(rng() * xs.length)];
}

// Fisher-Yates shuffle returning a new array (input untouched).
export function shuffle<T>(rng: Rng, xs: readonly T[]): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Sample n items with replacement (bootstrap resampling).
export function sampleWithReplacement<T>(rng: Rng, xs: readonly T[], n: number): T[] {
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(xs[Math.floor(rng() * xs.length)]);
  return out;
}
