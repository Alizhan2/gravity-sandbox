import type { Bodies } from './bodies';

/** Gravitational constant. Dimensionless N-body units: G = 1. */
export const G = 1;

/** By-products of one force pass, written into a caller-owned object (no allocation). */
export interface ForcePass {
  /** Softened potential energy U of the configuration the forces were computed for. */
  potential: number;
  /** Smallest squared separation |r_j − r_i|² over all pairs (unsoftened); +∞ for n < 2. */
  minDist2: number;
}

export function createForcePass(): ForcePass {
  return { potential: 0, minDist2: Number.POSITIVE_INFINITY };
}

/**
 * Fills ax, ay with the gravitational acceleration of every body, by direct
 * summation over the n(n−1)/2 pairs, and returns the potential energy.
 *
 * Plummer-softened gravity, for a pair separated by d = r_j − r_i:
 *
 *   a_i += G m_j d / (|d|² + ε²)^(3/2)
 *   a_j −= G m_i d / (|d|² + ε²)^(3/2)        Newton's third law: one
 *                                              evaluation serves both bodies
 *   U   −= G m_i m_j / (|d|² + ε²)^(1/2)
 *
 * The softening length ε removes the 1/r² singularity, so a close encounter
 * cannot produce an arbitrarily large kick within one time step. The force is
 * exactly −∇U of the potential accumulated here, so E = T + U is the conserved
 * quantity of the softened system — that is the energy the error graph tracks.
 *
 * Because every pair contributes equal and opposite m·a, total momentum is
 * conserved to roundoff regardless of ε or dt.
 *
 * With `holeRadius` > 0 body 0 is a black hole of that Schwarzschild radius,
 * whose pairs follow another law: see addHoleForces().
 */
export function computeAccelerations(bodies: Bodies, eps: number, pass: ForcePass, holeRadius = 0): number {
  const { n, x, y, ax, ay, m } = bodies;
  const eps2 = eps * eps;
  let potential = 0;
  let minDist2 = Number.POSITIVE_INFINITY;

  for (let i = 0; i < n; i++) {
    ax[i] = 0;
    ay[i] = 0;
  }

  for (let i = holeRadius > 0 ? 1 : 0; i < n; i++) {
    const xi = x[i];
    const yi = y[i];
    const mi = m[i];
    // Pull of the bodies j > i on body i; the pull of j < i is already in ax[i].
    let axi = 0;
    let ayi = 0;
    for (let j = i + 1; j < n; j++) {
      const dx = x[j] - xi;
      const dy = y[j] - yi;
      const d2 = dx * dx + dy * dy;
      if (d2 < minDist2) minDist2 = d2;
      const r2 = d2 + eps2;
      // Coincident points without softening: the force has no direction and
      // U diverges. Skip the pair instead of spreading NaN through the system.
      if (r2 === 0) continue;
      const inv = 1 / Math.sqrt(r2);
      const inv3 = inv * inv * inv;
      const mj = m[j];
      const si = G * mj * inv3;
      const sj = G * mi * inv3;
      axi += si * dx;
      ayi += si * dy;
      ax[j] -= sj * dx;
      ay[j] -= sj * dy;
      potential -= G * mi * mj * inv;
    }
    ax[i] += axi;
    ay[i] += ayi;
  }

  if (holeRadius > 0) potential += addHoleForces(bodies, holeRadius);
  pass.potential = potential;
  pass.minDist2 = minDist2;
  return potential;
}

/**
 * The pairs of the black hole (body 0) with everything else, in the
 * Paczyński–Wiita potential described in blackHole.ts:
 *
 *   U = −G M m / (r − r_s),   |F| = G M m / (r − r_s)²
 *
 * Not softened: bodies that come closer than 2 r_s are swallowed before their
 * force is ever needed. The floor under r − r_s only matters for a star put
 * right on top of the hole by hand. Returns the potential energy of the pairs.
 */
function addHoleForces({ n, x, y, ax, ay, m }: Bodies, rs: number): number {
  let potential = 0;
  for (let j = 1; j < n; j++) {
    const dx = x[j] - x[0];
    const dy = y[j] - y[0];
    const r = Math.sqrt(dx * dx + dy * dy);
    const gap = Math.max(r - rs, rs);
    const s = G / (gap * gap * Math.max(r, rs));
    ax[0] += s * m[j] * dx;
    ay[0] += s * m[j] * dy;
    ax[j] -= s * m[0] * dx;
    ay[j] -= s * m[0] * dy;
    potential -= (G * m[0] * m[j]) / gap;
  }
  return potential;
}
