import type { Bodies } from './bodies';

/**
 * Fills ax, ay with the acceleration of every body in its current position.
 *
 * Force model so far: the bodies do not interact, so a_i = 0 and each one
 * moves in a straight line. Pairwise gravity replaces this field in stage 2;
 * the integrator only ever talks to this function.
 */
export function computeAccelerations(bodies: Bodies): void {
  bodies.ax.fill(0, 0, bodies.n);
  bodies.ay.fill(0, 0, bodies.n);
}
