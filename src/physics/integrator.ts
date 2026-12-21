import type { Bodies } from './bodies';
import { computeAccelerations } from './forces';

/**
 * Advances every body by one leapfrog step in kick–drift–kick form:
 *
 *   v(t + dt/2) = v(t)        + a(x(t))      · dt/2    half kick
 *   x(t + dt)   = x(t)        + v(t + dt/2)  · dt      drift
 *   v(t + dt)   = v(t + dt/2) + a(x(t + dt)) · dt/2    half kick
 *
 * Leapfrog is second-order and symplectic: with a constant dt the energy error
 * stays bounded instead of drifting, which is why it is the standard choice
 * for N-body work. It costs one force evaluation per step because the closing
 * accelerations are reused as the opening ones of the next step — so ax, ay
 * must hold a(x(t)) on entry.
 *
 * With the non-interacting force field (a = 0) the step is exactly x += v·dt.
 */
export function leapfrogStep(bodies: Bodies, dt: number): void {
  const { n, x, y, vx, vy, ax, ay } = bodies;
  const half = 0.5 * dt;

  for (let i = 0; i < n; i++) {
    vx[i] += ax[i] * half;
    vy[i] += ay[i] * half;
    x[i] += vx[i] * dt;
    y[i] += vy[i] * dt;
  }

  computeAccelerations(bodies);

  for (let i = 0; i < n; i++) {
    vx[i] += ax[i] * half;
    vy[i] += ay[i] * half;
  }
}
