import { Bodies } from '../physics/bodies';
import type { Scene } from './scene';

/**
 * Period of the figure-eight orbit for G = 1 and unit masses (Simó's value).
 * Each body takes T to go round the whole curve; the three are a third of a
 * period apart, so the picture repeats every T / 3.
 */
export const FIGURE_EIGHT_PERIOD = 6.32591398;

/**
 * Steps per period. Leapfrog's phase error is second order: measured at this
 * resolution, the bodies are back within 2.3e-6 of their starting points after
 * one period and within 4e-4 after a hundred (they run slightly ahead or
 * behind along the curve; the curve itself, which is linearly stable, stays
 * closed), with |ΔE/E₀| below 1e-6 throughout.
 */
const STEPS_PER_PERIOD = 6000;
/** 960 steps per second: one period takes about six seconds. */
const SPEED = 16;

/**
 * Figure-eight: three equal masses chasing each other along one eight-shaped
 * curve, the choreography found numerically by Moore (1993) and proved to
 * exist by Chenciner & Montgomery (2000).
 *
 * Initial conditions of Simó for G = 1, m = 1: the bodies start collinear,
 * with the middle one at the origin,
 *
 *   r₁ = (0.97000436, −0.24308753),  r₂ = −r₁,  r₃ = 0,
 *   v₃ = (−0.93240737, −0.86473146),  v₁ = v₂ = −v₃ / 2.
 *
 * Centre of mass and total momentum vanish identically, and so does the
 * angular momentum. The orbit only exists for point masses: ε must be 0 —
 * softening changes the force law and the curve no longer closes.
 */
export function figureEight(): Scene {
  const x1 = 0.97000436;
  const y1 = -0.24308753;
  const vx3 = -0.93240737;
  const vy3 = -0.86473146;

  const bodies = new Bodies(3);
  bodies.add(x1, y1, -0.5 * vx3, -0.5 * vy3, 1);
  bodies.add(-x1, -y1, -0.5 * vx3, -0.5 * vy3, 1);
  bodies.add(0, 0, vx3, vy3, 1);

  return {
    bodies,
    dt: FIGURE_EIGHT_PERIOD / STEPS_PER_PERIOD,
    eps: 0,
    mergeEnabled: false,
    speed: SPEED,
    viewRadius: 1.5,
  };
}
