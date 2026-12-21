import type { Bodies } from './bodies';
import { G } from './forces';

export interface Energy {
  kinetic: number;
  potential: number;
  total: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

/** Kinetic energy T = Σ ½ m_i |v_i|². */
export function kineticEnergy(bodies: Bodies): number {
  const { n, vx, vy, m } = bodies;
  let twiceT = 0;
  for (let i = 0; i < n; i++) {
    twiceT += m[i] * (vx[i] * vx[i] + vy[i] * vy[i]);
  }
  return 0.5 * twiceT;
}

/**
 * Softened potential energy U = −Σ_{i<j} G m_i m_j / √(|r_j − r_i|² + ε²).
 *
 * Same Plummer form as the force loop in forces.ts, which accumulates it for
 * free on every step; this standalone O(n²) version exists for tests and
 * diagnostics.
 */
export function potentialEnergy(bodies: Bodies, eps: number): number {
  const { n, x, y, m } = bodies;
  const eps2 = eps * eps;
  let potential = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = x[j] - x[i];
      const dy = y[j] - y[i];
      const r2 = dx * dx + dy * dy + eps2;
      if (r2 === 0) continue; // same convention as the force loop
      potential -= (G * m[i] * m[j]) / Math.sqrt(r2);
    }
  }
  return potential;
}

/** Energy budget E = T + U of the softened system. */
export function measureEnergy(bodies: Bodies, eps: number): Energy {
  const kinetic = kineticEnergy(bodies);
  const potential = potentialEnergy(bodies, eps);
  return { kinetic, potential, total: kinetic + potential };
}

/**
 * Virial of the softened pair forces,
 *
 *   W = −Σ_i r_i · F_i = Σ_{i<j} G m_i m_j r_ij² / (r_ij² + ε²)^(3/2).
 *
 * It enters through the moment of inertia I = Σ m_i |r_i|²: differentiating
 * twice gives ½ d²I/dt² = 2T − W. Without softening the force is homogeneous
 * in r and W = −U; with it, W is what stands in the theorem instead of |U|.
 */
export function virial(bodies: Bodies, eps: number): number {
  const { n, x, y, m } = bodies;
  const eps2 = eps * eps;
  let w = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = x[j] - x[i];
      const dy = y[j] - y[i];
      const d2 = dx * dx + dy * dy;
      const r2 = d2 + eps2;
      if (r2 === 0) continue; // same convention as the force loop
      w += (G * m[i] * m[j] * d2) / (r2 * Math.sqrt(r2));
    }
  }
  return w;
}

/**
 * The same virial from accelerations that are already known (ax, ay of the
 * current positions, whoever computed them): W = −Σ_i m_i r_i · a_i, one O(n)
 * sweep. The origin does not matter, because the forces add up to zero.
 */
export function virialFromAccelerations(bodies: Bodies): number {
  const { n, x, y, ax, ay, m } = bodies;
  let w = 0;
  for (let i = 0; i < n; i++) w -= m[i] * (x[i] * ax[i] + y[i] * ay[i]);
  return w;
}

/**
 * Virial ratio Q = 2T / W. A system that neither collapses nor expands as a
 * whole has Q = 1 (scalar virial theorem, d²I/dt² = 0); Q < 1 falls inwards,
 * Q > 1 spreads out. NaN when the bodies do not attract each other (W = 0).
 */
export function virialRatio(bodies: Bodies, eps: number): number {
  return (2 * kineticEnergy(bodies)) / virial(bodies, eps);
}

/** Total mass M = Σ m_i. */
export function totalMass(bodies: Bodies): number {
  const { n, m } = bodies;
  let mass = 0;
  for (let i = 0; i < n; i++) mass += m[i];
  return mass;
}

/** Total linear momentum P = Σ m_i v_i. Conserved: the pair forces cancel. */
export function totalMomentum(bodies: Bodies): Vec2 {
  const { n, vx, vy, m } = bodies;
  let px = 0;
  let py = 0;
  for (let i = 0; i < n; i++) {
    px += m[i] * vx[i];
    py += m[i] * vy[i];
  }
  return { x: px, y: py };
}

/** Centre of mass R = Σ m_i r_i / M; the origin for a massless or empty system. */
export function centerOfMass(bodies: Bodies): Vec2 {
  const { n, x, y, m } = bodies;
  let mass = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    mass += m[i];
    sx += m[i] * x[i];
    sy += m[i] * y[i];
  }
  return mass > 0 ? { x: sx / mass, y: sy / mass } : { x: 0, y: 0 };
}

/**
 * Angular momentum about the origin, L_z = Σ m_i (x_i v_y,i − y_i v_x,i).
 * Conserved because the pair forces are central; leapfrog preserves it to
 * roundoff, like every quadratic invariant.
 */
export function angularMomentum(bodies: Bodies): number {
  const { n, x, y, vx, vy, m } = bodies;
  let lz = 0;
  for (let i = 0; i < n; i++) {
    lz += m[i] * (x[i] * vy[i] - y[i] * vx[i]);
  }
  return lz;
}
