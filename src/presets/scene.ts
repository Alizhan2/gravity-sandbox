import type { Bodies } from '../physics/bodies';
import { kineticEnergy } from '../physics/energy';

/**
 * A set of initial conditions together with the parameters it should be run
 * with. Plain data, so it can be built anywhere and handed to the simulation.
 */
export interface Scene {
  /** Bodies in the centre-of-mass frame: R = 0, P = 0. */
  bodies: Bodies;
  /** Recommended integrator time step. */
  dt: number;
  /** Softening length the scene was built for (its velocities assume this force law). */
  eps: number;
  /** Presets are point-mass dynamics: merging starts switched off. */
  mergeEnabled: boolean;
  /**
   * Recommended clock speed: the simulation takes 60 · speed steps per second.
   * Few-body scenes need a small dt to stay accurate and would crawl at 60
   * steps per second, while costing next to nothing per step.
   */
  speed: number;
  /** Radius of the circle about the origin that the camera should show. */
  viewRadius: number;
  /**
   * The velocities still have to be scaled to virial equilibrium (see
   * scaleToVirial), because `deferVirial` was asked for.
   */
  needsVirial?: boolean;
  /** Body 0 is a black hole with this Schwarzschild radius (see physics/blackHole.ts). */
  holeRadius?: number;
}

export interface PresetOptions {
  /** Requested number of bodies; presets with a fixed cast ignore it. */
  n: number;
  /** Seed of the random numbers: the same seed gives the same scene. */
  seed: number;
  /**
   * Leave out the O(n²) sum over all pairs that a scene in virial equilibrium
   * needs, and mark the scene instead: for a caller that evaluates all forces
   * anyway and can do it faster (the GPU, at tens of thousands of bodies).
   */
  deferVirial?: boolean;
}

/** A named scene builder, as shown in the panel. */
export interface Preset {
  readonly id: string;
  readonly name: string;
  /** One-line description for the tooltip. */
  readonly hint: string;
  /** Whether the scene depends on the requested number of bodies. */
  readonly usesBodyCount: boolean;
  /** Mass suggested for stars placed by hand, if the usual one would wreck the scene. */
  readonly starMass?: number;
  /** A pure function of its options: no hidden state, no Math.random. */
  build(options: PresetOptions): Scene;
}

/**
 * Moves the bodies to their centre-of-mass frame:
 *
 *   r_i ← r_i − R,  R = Σ m_i r_i / M        centre of mass at the origin
 *   v_i ← v_i − V,  V = Σ m_i v_i / M        total momentum zero
 *
 * A Galilean shift changes neither the relative positions nor the relative
 * velocities, so the dynamics are untouched; it only keeps the scene from
 * drifting out of view.
 */
export function toCenterOfMassFrame(bodies: Bodies): void {
  const { n, x, y, vx, vy, m } = bodies;
  let mass = 0;
  let sx = 0;
  let sy = 0;
  let px = 0;
  let py = 0;
  for (let i = 0; i < n; i++) {
    mass += m[i];
    sx += m[i] * x[i];
    sy += m[i] * y[i];
    px += m[i] * vx[i];
    py += m[i] * vy[i];
  }
  if (!(mass > 0)) return;
  const rx = sx / mass;
  const ry = sy / mass;
  const ux = px / mass;
  const uy = py / mass;
  for (let i = 0; i < n; i++) {
    x[i] -= rx;
    y[i] -= ry;
    vx[i] -= ux;
    vy[i] -= uy;
  }
}

/**
 * Multiplies all velocities by one factor so that 2T equals the virial `w` of
 * the pair forces: T ∝ v² and W does not depend on v, so the factor is √(W / 2T).
 */
export function scaleToVirial(bodies: Bodies, w: number): void {
  const twiceKinetic = 2 * kineticEnergy(bodies);
  if (!(twiceKinetic > 0)) return;
  const factor = Math.sqrt(w / twiceKinetic);
  for (let i = 0; i < bodies.n; i++) {
    bodies.vx[i] *= factor;
    bodies.vy[i] *= factor;
  }
}
