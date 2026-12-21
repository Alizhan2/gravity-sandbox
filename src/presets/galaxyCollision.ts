import { Bodies } from '../physics/bodies';
import { G } from '../physics/forces';
import { mulberry32, type Random } from './random';
import { toCenterOfMassFrame, type PresetOptions, type Scene } from './scene';

/** Mass of the central body of a galaxy: bulge, halo and black hole in one point. */
const CENTRAL_MASS = 1;
/**
 * Total mass of the disc particles. A cold disc is unstable to clumping when
 * it is heavy; at a tenth of the central mass it only grows faint, transient
 * spiral arms. Measured with 500 particles: over ten rotations the median
 * radius stays within 3 % while the outer edge slowly spreads.
 */
const DISC_MASS = 0.1;
/** The disc has a hole in the middle: orbits further in would need a much smaller time step. */
const INNER_RADIUS = 0.25;
/** Outer edge of the disc. */
export const DISC_RADIUS = 1;

/**
 * Softening length. Stars torn out of one disc fall straight at the other
 * centre; ε = 0.08 caps the speed of such a plunge so that DT still resolves
 * it. Measured for 1000 bodies over 78 time units (three passages), the
 * largest |ΔE/E₀| was 1.1e-3; with ε = 0.05 and the same step it reached 0.1.
 * It is set by the two central masses, which do not depend on n, so unlike the
 * cluster's it stays the same however many particles sample the discs.
 */
const EPS = 0.08;
/** About 85 steps per orbit at the inner edge of a disc, 600 at the outer edge. */
const DT = 0.01;
/** Covers both galaxies at their widest separation after the first passage. */
const VIEW_RADIUS = 4.5;

/** Disc mass inside radius r: for Σ ∝ 1/r every ring of equal width holds the same mass. */
function enclosedDiscMass(r: number): number {
  const fraction = (r - INNER_RADIUS) / (DISC_RADIUS - INNER_RADIUS);
  return DISC_MASS * Math.min(1, Math.max(0, fraction));
}

/**
 * Appends one galaxy of `count` bodies: a central mass at (cx, cy) moving with
 * (cvx, cvy), and count − 1 equal-mass disc particles around it.
 *
 * The surface density falls as Σ ∝ 1/r between the inner and the outer edge,
 * so the radii are simply uniform: every ring of equal width holds the same
 * number of particles. That keeps the outer disc — the part an encounter pulls
 * out into tails — well populated.
 *
 * Each particle moves on a circle with the speed that balances the pull of the
 * central mass plus the disc mass inside its orbit, for the softened force:
 *
 *   v_c² = G (M_c + M_d(<r)) r² / (r² + ε²)^(3/2).
 *
 * Treating the enclosed disc mass as if it sat at the centre is exact for a
 * sphere, not for a flat disc. The disc is a tenth of the central mass, so the
 * error is a small part of a small term: the orbits are near-circular rather
 * than exactly circular. `spin` = +1 turns the disc counter-clockwise, −1 clockwise.
 */
function addGalaxy(
  bodies: Bodies,
  random: Random,
  count: number,
  spin: 1 | -1,
  cx: number,
  cy: number,
  cvx: number,
  cvy: number,
): void {
  if (count < 1) return;
  bodies.add(cx, cy, cvx, cvy, CENTRAL_MASS);
  const particles = count - 1;
  const mass = DISC_MASS / particles;
  for (let i = 0; i < particles; i++) {
    const r = INNER_RADIUS + (DISC_RADIUS - INNER_RADIUS) * random();
    const phi = 2 * Math.PI * random();
    const speed = spin * Math.sqrt((G * (CENTRAL_MASS + enclosedDiscMass(r)) * r * r) / (r * r + EPS * EPS) ** 1.5);
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    bodies.add(cx + r * cos, cy + r * sin, cvx - speed * sin, cvy + speed * cos, mass);
  }
}

/**
 * One galaxy on its own, at rest at the origin. Not a panel preset: it is the
 * control experiment showing that the discs of the collision are stable until
 * they meet.
 */
export function isolatedGalaxy({ n, seed }: PresetOptions): Scene {
  const bodies = new Bodies(Math.max(1, n));
  addGalaxy(bodies, mulberry32(seed), n, 1, 0, 0, 0, 0);
  toCenterOfMassFrame(bodies);
  return { bodies, dt: DT, eps: EPS, mergeEnabled: false, speed: 1, viewRadius: 1.6 * DISC_RADIUS };
}

/** The relative orbit the two galaxy centres are launched on, and the spins of the discs. */
export interface Encounter {
  /** Eccentricity of the Kepler orbit of the centres: 1 is a parabola, below 1 an ellipse. */
  eccentricity: number;
  /** Distance of closest approach on that orbit. */
  pericentre: number;
  /** Distance between the centres at the start. */
  separation: number;
  /** Spin of each disc: +1 counter-clockwise (prograde, the orbit turns that way too), −1 clockwise. */
  spins: readonly [1 | -1, 1 | -1];
}

/**
 * A bound, strongly eccentric orbit rather than an exact parabola: near
 * pericentre, where the tides act, the two are close (the speed there is
 * √((1 + e)/2) = 91 % of the parabolic one), but on this orbit the galaxies
 * turn round 6 to 7 length units apart instead of leaving for good, and come
 * back for a second passage. The pericentre is 1.4 disc radii: each centre
 * passes outside the other's disc, through its outskirts. Both discs are
 * prograde.
 */
export const DEFAULT_ENCOUNTER: Encounter = {
  eccentricity: 0.65,
  pericentre: 1.4,
  separation: 5.5,
  spins: [1, 1],
};

/**
 * Galaxy collision: two equal disc galaxies falling towards each other on an
 * off-centre orbit, `n` bodies in all.
 *
 * The centres are started on the Kepler orbit of two point masses M₁, M₂ with
 * eccentricity e and pericentre distance q. With μ = G (M₁ + M₂) and
 * semi-latus rectum p = q (1 + e), at true anomaly ν
 *
 *   r = p / (1 + e cos ν),   v = √(μ/p) · (−sin ν, e + cos ν),
 *
 * and the start is the point before pericentre where r equals the initial
 * separation. The galaxies are extended and soft, so the real path only
 * follows this orbit until they touch: at closest approach the discs overlap
 * and orbital energy goes into their stars.
 *
 * The orbit is counter-clockwise. A disc that spins the same way (prograde)
 * has its outer stars moving along with the passing companion; they stay
 * under its pull for longest and are drawn out into a bridge and a long tail.
 */
export function galaxyCollision({ n, seed }: PresetOptions, encounter: Encounter = DEFAULT_ENCOUNTER): Scene {
  const { eccentricity: e, pericentre, separation, spins } = encounter;
  const random = mulberry32(seed);
  const first = Math.ceil(n / 2);
  const second = n - first;
  const mu = G * 2 * (CENTRAL_MASS + DISC_MASS);
  const p = pericentre * (1 + e);

  // Relative position and velocity (second minus first), pericentre on the +x axis.
  const nu = -Math.acos((p / separation - 1) / e);
  const k = Math.sqrt(mu / p);
  const rx = separation * Math.cos(nu);
  const ry = separation * Math.sin(nu);
  const vx = -k * Math.sin(nu);
  const vy = k * (e + Math.cos(nu));
  // Turn the picture so that the galaxies start side by side on the x axis.
  const cos = Math.cos(-nu);
  const sin = Math.sin(-nu);
  const dx = rx * cos - ry * sin;
  const dy = rx * sin + ry * cos;
  const dvx = vx * cos - vy * sin;
  const dvy = vx * sin + vy * cos;

  // Equal masses: each centre carries half of the relative vector.
  const bodies = new Bodies(Math.max(1, n));
  addGalaxy(bodies, random, first, spins[0], -0.5 * dx, -0.5 * dy, -0.5 * dvx, -0.5 * dvy);
  addGalaxy(bodies, random, second, spins[1], 0.5 * dx, 0.5 * dy, 0.5 * dvx, 0.5 * dvy);
  toCenterOfMassFrame(bodies);

  return { bodies, dt: DT, eps: EPS, mergeEnabled: false, speed: 1, viewRadius: VIEW_RADIUS };
}
