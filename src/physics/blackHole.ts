import type { Bodies } from './bodies';
import { G } from './forces';

/*
 * A black hole in Newtonian clothes: the pseudo-Newtonian potential of
 * Paczyński & Wiita (1980). In a scene with a black hole, body 0 is the hole,
 * and it attracts every other body (and is attracted by it) through
 *
 *   Φ = −G M / (r − r_s),      r_s = 2 G M / c²   (Schwarzschild radius)
 *
 * instead of −G M / r. This one change reproduces what matters for orbits
 * around a hole that does not spin:
 *
 *   - the innermost stable circular orbit is at 3 r_s, exactly as in general
 *     relativity;
 *   - the marginally bound orbit is at 2 r_s, exactly;
 *   - ellipses precess, as Mercury's does, though far from the hole only by
 *     4π G M / (c² a (1 − e²)) per orbit, 2/3 of Einstein's value.
 *
 * It depends on positions only, so leapfrog stays symplectic and there is a
 * conserved energy. It is not general relativity: there are no gravitational
 * waves, no time dilation, and nothing stops a body from exceeding c.
 */

/** Innermost stable circular orbit, in Schwarzschild radii. */
export const ISCO = 3;

/**
 * Bodies that come this close, in Schwarzschild radii, are swallowed. It is
 * the marginally bound orbit: no bound orbit has its pericentre inside it, so
 * whatever gets here would fall in anyway. It also keeps every
 * remaining body well away from the singularity of the potential at r_s.
 */
export const CAPTURE = 2;

/** Speed of a circular orbit of radius r: v²/r = G M / (r − r_s)². */
export function circularSpeed(holeMass: number, r: number, rs: number): number {
  return Math.sqrt(G * holeMass * r) / (r - rs);
}

/**
 * Speed at the apocentre `far` of the orbit that has its pericentre at `near`.
 * At both ends the velocity is all tangential, v = L / r, so conservation of
 * energy, L²/2r² + Φ(r) = const, gives L.
 */
export function apocentreSpeed(holeMass: number, near: number, far: number, rs: number): number {
  const phi = (r: number): number => (-G * holeMass) / (r - rs);
  const l2 = (2 * (phi(far) - phi(near))) / (1 / near ** 2 - 1 / far ** 2);
  return Math.sqrt(l2) / far;
}

/**
 * Lets the hole swallow every body that came within the capture radius during
 * the drift of length `dt` that just ended (0: that is within it now), and
 * returns how many there were. Mass and momentum are conserved, energy is not.
 *
 * Call between drift and force evaluation, so that no force is ever evaluated
 * inside the capture radius. The closest approach during the drift counts:
 * near the hole a body can move more than its size in one step.
 */
export function captureBodies(bodies: Bodies, rs: number, dt: number): number {
  const { x, y, vx, vy, m } = bodies;
  const radius2 = (CAPTURE * rs) ** 2;
  let captured = 0;
  // Backwards, because remove() fills the gap with the last body.
  for (let i = bodies.n - 1; i > 0; i--) {
    const wx = vx[i] - vx[0];
    const wy = vy[i] - vy[0];
    let dx = x[i] - x[0];
    let dy = y[i] - y[0];
    // On its way out again? Then it was closest some time τ ago (see sweptDistance2 in merge.ts).
    const receding = dx * wx + dy * wy;
    if (receding > 0) {
      const tau = Math.min(receding / (wx * wx + wy * wy), dt);
      dx -= wx * tau;
      dy -= wy * tau;
    }
    if (dx * dx + dy * dy >= radius2) continue;
    const mass = m[0] + m[i];
    x[0] = (m[0] * x[0] + m[i] * x[i]) / mass;
    y[0] = (m[0] * y[0] + m[i] * y[i]) / mass;
    vx[0] = (m[0] * vx[0] + m[i] * vx[i]) / mass;
    vy[0] = (m[0] * vy[0] + m[i] * vy[i]) / mass;
    m[0] = mass;
    bodies.remove(i);
    captured++;
  }
  return captured;
}
