import { captureBodies } from './blackHole';
import type { Bodies } from './bodies';
import { computeAccelerations, type ForcePass } from './forces';

/**
 * Advances every body by one leapfrog step in kick–drift–kick form:
 *
 *   v(t + dt/2) = v(t)        + a(x(t))      · dt/2    half kick
 *   x(t + dt)   = x(t)        + v(t + dt/2)  · dt      drift
 *   v(t + dt)   = v(t + dt/2) + a(x(t + dt)) · dt/2    half kick
 *
 * Leapfrog is second-order, time-reversible and symplectic: with a constant,
 * small enough dt it nearly conserves a "shadow" Hamiltonian that differs from
 * the true one by O(dt²). Nearly: the shadow Hamiltonian is an asymptotic
 * series in dt, conserved up to terms that are exponentially small in 1/dt. So
 * the energy error stays bounded instead of drifting — barring close encounters
 * that dt does not resolve. That is why it is the standard choice for N-body work.
 *
 * It costs one force evaluation per step, because the closing accelerations of
 * one step are the opening accelerations of the next.
 *
 * PRECONDITION: ax, ay hold a(x(t)) on entry. Anything that changes positions,
 * masses, the body count or ε outside this function must recompute them first
 * (the Simulation class does). On exit `pass` describes the new positions.
 *
 * With `holeRadius` > 0 body 0 is a black hole (blackHole.ts), which swallows what
 * the drift brings too close. Returns how many bodies it did.
 */
export function leapfrogStep(bodies: Bodies, dt: number, eps: number, pass: ForcePass, holeRadius = 0): number {
  const { x, y, vx, vy, ax, ay } = bodies;
  const half = 0.5 * dt;

  for (let i = 0; i < bodies.n; i++) {
    vx[i] += ax[i] * half;
    vy[i] += ay[i] * half;
    x[i] += vx[i] * dt;
    y[i] += vy[i] * dt;
  }

  const captured = holeRadius > 0 ? captureBodies(bodies, holeRadius, dt) : 0;
  computeAccelerations(bodies, eps, pass, holeRadius);

  for (let i = 0; i < bodies.n; i++) {
    vx[i] += ax[i] * half;
    vy[i] += ay[i] * half;
  }
  return captured;
}
