import type { BodyView } from '../physics/bodies';

/** A view that shows the bodies: centre and radius of the circle to fit, in world units. */
export interface Framing {
  x: number;
  y: number;
  radius: number;
}

/** Share of the bodies the framing circle must contain; the rest may be off screen. */
const FRAMING_PERCENTILE = 0.95;

/**
 * Smallest radius ever framed. One star, or a tight clump, would otherwise ask
 * for a zoom of millions: the view is never closer than this.
 */
const MIN_FRAMING_RADIUS = 0.5;

/**
 * The view that shows the system: the centre of mass, and the radius that
 * contains 95 % of the bodies about it.
 *
 *   R = Σ mᵢ rᵢ / Σ mᵢ
 *
 * Using a percentile instead of the farthest body keeps a few escapers (a hand-
 * thrown star, evaporated cluster members) from shrinking the rest of the
 * system to a dot. They would still drag the centre of mass away, so it is
 * computed twice: the second time only over the bodies inside the first
 * percentile radius. With few bodies the index rounds up, so a solar system of
 * nine bodies still shows its outermost planet.
 *
 * Returns null when there is nothing to show.
 */
export function framingOf(bodies: BodyView): Framing | null {
  const all = centreOfMass(bodies, 0, 0, Number.POSITIVE_INFINITY);
  if (!all) return null;
  const core = centreOfMass(bodies, all.x, all.y, percentileRadius(bodies, all.x, all.y)) ?? all;
  return { x: core.x, y: core.y, radius: Math.max(percentileRadius(bodies, core.x, core.y), MIN_FRAMING_RADIUS) };
}

/** Centre of mass of the bodies within `limit` of the point (px, py); null if they have no mass. */
function centreOfMass(bodies: BodyView, px: number, py: number, limit: number): { x: number; y: number } | null {
  const { n, x, y, m } = bodies;
  let mass = 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    if (Math.hypot(x[i] - px, y[i] - py) > limit) continue;
    mass += m[i];
    mx += m[i] * x[i];
    my += m[i] * y[i];
  }
  return mass > 0 ? { x: mx / mass, y: my / mass } : null;
}

/** Distance from (px, py) within which FRAMING_PERCENTILE of the bodies lie. */
function percentileRadius(bodies: BodyView, px: number, py: number): number {
  const { n, x, y } = bodies;
  const distances = new Float64Array(n);
  for (let i = 0; i < n; i++) distances[i] = Math.hypot(x[i] - px, y[i] - py);
  distances.sort();
  return distances[Math.ceil(FRAMING_PERCENTILE * (n - 1))];
}
