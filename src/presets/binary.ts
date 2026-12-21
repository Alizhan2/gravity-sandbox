import { Bodies } from '../physics/bodies';
import { G } from '../physics/forces';
import type { Scene } from './scene';

const PRIMARY_MASS = 1;
const SECONDARY_MASS = 0.5;
const SEPARATION = 1;
/** Point masses: the exact two-body problem. */
const EPS = 0;
/**
 * Leapfrog turns a circular orbit into a slightly oval one whose separation
 * wobbles by (ω dt)² / 2. With ω = 1.22 this step keeps it below 1e-6 — about
 * 5100 steps per orbit, which costs nothing for two bodies.
 */
const DT = 0.001;
/** 960 steps per second: one orbit takes about five seconds. */
const SPEED = 16;

/**
 * Angular speed of a circular orbit of two bodies a distance `d` apart under
 * Plummer-softened gravity. The attraction is G m₁ m₂ d / (d² + ε²)^(3/2), and
 * each body circles the centre of mass at radius d · m_other / (m₁ + m₂), so
 * balancing the centripetal force gives
 *
 *   ω² = G (m₁ + m₂) / (d² + ε²)^(3/2),
 *
 * which is Kepler's third law when ε = 0.
 */
export function circularAngularSpeed(totalMass: number, d: number, eps: number): number {
  return Math.sqrt((G * totalMass) / (d * d + eps * eps) ** 1.5);
}

/**
 * Binary star: two unequal stars on a circular orbit about their common centre
 * of mass, which sits at the origin. The heavier star moves on the smaller
 * circle: r₁ / r₂ = m₂ / m₁, and both turn with the same ω, so the total
 * momentum m₁ v₁ + m₂ v₂ vanishes by construction.
 */
export function binaryStar(): Scene {
  const total = PRIMARY_MASS + SECONDARY_MASS;
  const omega = circularAngularSpeed(total, SEPARATION, EPS);
  const r1 = (-SECONDARY_MASS / total) * SEPARATION;
  const r2 = (PRIMARY_MASS / total) * SEPARATION;

  const bodies = new Bodies(2);
  // On the x axis, moving along y: v = ω × r (counter-clockwise).
  bodies.add(r1, 0, 0, omega * r1, PRIMARY_MASS);
  bodies.add(r2, 0, 0, omega * r2, SECONDARY_MASS);

  return { bodies, dt: DT, eps: EPS, mergeEnabled: false, speed: SPEED, viewRadius: 1.25 * SEPARATION };
}
