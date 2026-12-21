/** A source of uniform random numbers in [0, 1). */
export type Random = () => number;

/**
 * mulberry32: a 32-bit seeded generator, uniform in [0, 1). Statistically more
 * than good enough for sampling initial conditions, and the same seed gives the
 * same scene on every machine — which is what makes the presets testable.
 */
export function mulberry32(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
