import { Bodies } from '../physics/bodies';
import { circularAngularSpeed } from './binary';
import { mulberry32 } from './random';
import { toCenterOfMassFrame, type PresetOptions, type Scene } from './scene';

const STAR_MASS = 1;

/**
 * A stylised planetary system: orbital radius and mass of each planet, in
 * units of the star's mass. Like ours it has light inner planets and giants
 * further out, but the radii are compressed (a factor 8 instead of 80 between
 * the innermost and outermost orbit) so that all of them fit on one screen and
 * the outer ones visibly move.
 */
const PLANETS: ReadonlyArray<{ radius: number; mass: number }> = [
  { radius: 0.5, mass: 1e-6 },
  { radius: 0.72, mass: 3e-6 },
  { radius: 1.0, mass: 4e-6 },
  { radius: 1.35, mass: 2e-6 },
  { radius: 2.0, mass: 1e-3 },
  { radius: 2.75, mass: 3e-4 },
  { radius: 3.4, mass: 4e-5 },
  { radius: 4.0, mass: 6e-5 },
];

/**
 * Far below every separation in the scene, so the orbits are Keplerian to a
 * few parts in 10⁴; it only matters if a star is thrown at the sun by hand.
 */
const EPS = 0.01;
/** 888 steps per orbit of the innermost planet: its radius wobbles by (ω dt)² / 2 ≈ 2.5e-5. */
const DT = 0.0025;
/** 480 steps per second: the innermost planet goes round in 1.9 s, the outermost in 42 s. */
const SPEED = 8;

/**
 * Solar system: a heavy star and eight light planets on circular, coplanar
 * orbits in the same sense, with random phases.
 *
 * Each planet is given the circular velocity of the two-body problem it forms
 * with the star, for the softened force: ω² = G (M + m) / (r² + ε²)^(3/2).
 * The planets' pulls on each other (at most 1e-3 of the star's) are left as
 * the perturbation they are. The whole system is then moved to its
 * centre-of-mass frame, which gives the star the small reflex motion that
 * balances the planets' momentum.
 */
export function solarSystem({ seed }: Pick<PresetOptions, 'seed'>): Scene {
  const random = mulberry32(seed);
  const bodies = new Bodies(PLANETS.length + 1);
  bodies.add(0, 0, 0, 0, STAR_MASS);
  for (const { radius, mass } of PLANETS) {
    const phase = 2 * Math.PI * random();
    const speed = radius * circularAngularSpeed(STAR_MASS + mass, radius, EPS);
    // Counter-clockwise: the velocity is the radius vector turned by +90°.
    bodies.add(radius * Math.cos(phase), radius * Math.sin(phase), -speed * Math.sin(phase), speed * Math.cos(phase), mass);
  }
  toCenterOfMassFrame(bodies);

  const outermost = PLANETS[PLANETS.length - 1].radius;
  return { bodies, dt: DT, eps: EPS, mergeEnabled: false, speed: SPEED, viewRadius: 1.12 * outermost };
}
