import { Bodies } from '../physics/bodies';
import { kineticEnergy, virial } from '../physics/energy';
import { mulberry32, type Random } from './random';
import { toCenterOfMassFrame, type PresetOptions, type Scene } from './scene';

/**
 * Standard N-body (Hénon) units: G = 1, M = 1, E = −1/4. A Plummer sphere of
 * scale radius a has E = −(3π/64) G M² / a, so a = 3π/16 in these units, and
 * velocities scale as a^(−1/2).
 */
export const PLUMMER_SCALE_RADIUS = (3 * Math.PI) / 16;
const VELOCITY_SCALE = Math.sqrt(16 / (3 * Math.PI));

/**
 * The Plummer density falls off as r⁻⁵ but never reaches zero; the tail beyond
 * this many scale radii (1.5 % of the mass) is left out, so that a few stray
 * stars do not set the size of the scene.
 */
export const PLUMMER_TRUNCATION = 10;

const DT = 0.005;
/** Shows about 92 % of the stars; the truncation radius itself (5.9) would leave the core tiny. */
const VIEW_RADIUS = 2;

/** Positions and velocities of a three-dimensional sample, one array per component. */
export interface PhaseSpace3D {
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  vz: Float64Array;
}

/**
 * Draws `n` stars from the Plummer model by the method of Aarseth, Hénon &
 * Wielen (1974, A&A 37, 183), in Hénon units. Worked in G = M = a = 1 first:
 *
 *   radius    the mass inside r is M(r) = r³ (1 + r²)^(−3/2); setting it equal
 *             to a uniform X₁ and inverting gives r = (X₁^(−2/3) − 1)^(−1/2).
 *   speed     at radius r the escape speed is v_e = √2 (1 + r²)^(−1/4), and
 *             q = v / v_e is distributed as g(q) = q² (1 − q²)^(7/2) on [0, 1]
 *             (the isotropic distribution function f ∝ (−E)^(7/2) times the
 *             velocity-space volume q²). g has no closed-form inverse, so q is
 *             drawn by von Neumann rejection under the bound g < 0.1.
 *   direction both vectors are isotropic: cos θ uniform in [−1, 1], azimuth
 *             uniform in [0, 2π).
 */
export function samplePlummerSphere(n: number, random: Random): PhaseSpace3D {
  const sample: PhaseSpace3D = {
    x: new Float64Array(n),
    y: new Float64Array(n),
    z: new Float64Array(n),
    vx: new Float64Array(n),
    vy: new Float64Array(n),
    vz: new Float64Array(n),
  };
  for (let i = 0; i < n; i++) {
    let r: number;
    do {
      r = 1 / Math.sqrt(random() ** (-2 / 3) - 1);
    } while (!(r < PLUMMER_TRUNCATION));

    let q: number;
    do {
      q = random();
    } while (0.1 * random() >= q * q * (1 - q * q) ** 3.5);
    const speed = q * Math.SQRT2 * (1 + r * r) ** -0.25;

    const length = r * PLUMMER_SCALE_RADIUS;
    const z = 1 - 2 * random();
    const rho = Math.sqrt(1 - z * z);
    const phi = 2 * Math.PI * random();
    sample.x[i] = length * rho * Math.cos(phi);
    sample.y[i] = length * rho * Math.sin(phi);
    sample.z[i] = length * z;

    const v = speed * VELOCITY_SCALE;
    const vz = 1 - 2 * random();
    const vRho = Math.sqrt(1 - vz * vz);
    const vPhi = 2 * Math.PI * random();
    sample.vx[i] = v * vRho * Math.cos(vPhi);
    sample.vy[i] = v * vRho * Math.sin(vPhi);
    sample.vz[i] = v * vz;
  }
  return sample;
}

/**
 * Plummer cluster: `n` equal-mass stars (total mass 1) drawn from a Plummer
 * sphere and projected onto the plane of the simulation.
 *
 * THE PROJECTED SPHERE IS NOT AN EQUILIBRIUM OF THE PLANAR PROBLEM. The
 * simulation moves bodies in a plane but attracts them with the 3D law
 * (F ∝ 1/r²). Dropping z puts all the mass into one sheet, so every pair is
 * closer than it was and the binding is stronger; dropping v_z removes a third
 * of the kinetic energy. The projected cluster has a virial ratio 2T/W of only
 * 0.41 to 0.45 (measured for n = 1000 and 3000): left alone, it would collapse.
 *
 * So, once in the centre-of-mass frame, every velocity is multiplied by one
 * factor (about 1.5) chosen to satisfy the scalar virial theorem of the force actually
 * integrated (Plummer-softened, see virial() in energy.ts):
 *
 *   2T = W = Σ_{i<j} G m_i m_j r_ij² / (r_ij² + ε²)^(3/2)     (= |U| for ε = 0)
 *
 * The cluster then starts with virial ratio 2T/W = 1 exactly, i.e. d²I/dt² = 0:
 * no global collapse or expansion. It is still not a stationary solution — the
 * velocity distribution is that of the sphere, not of a sheet — so it mixes
 * for a few crossing times and then relaxes through two-body encounters, as a
 * real small-N cluster does.
 */
export function plummerCluster({ n, seed }: PresetOptions): Scene {
  const eps = plummerSoftening(n);
  const sphere = samplePlummerSphere(n, mulberry32(seed));
  const bodies = new Bodies(Math.max(1, n));
  for (let i = 0; i < n; i++) {
    bodies.add(sphere.x[i], sphere.y[i], sphere.vx[i], sphere.vy[i], 1 / n);
  }
  toCenterOfMassFrame(bodies);

  // T ∝ v², W does not depend on v: scaling v by √(W / 2T) makes 2T = W.
  const twiceKinetic = 2 * kineticEnergy(bodies);
  if (twiceKinetic > 0) {
    const factor = Math.sqrt(virial(bodies, eps) / twiceKinetic);
    for (let i = 0; i < n; i++) {
      bodies.vx[i] *= factor;
      bodies.vy[i] *= factor;
    }
  }

  return { bodies, dt: DT, eps, mergeEnabled: false, speed: 1, viewRadius: VIEW_RADIUS };
}

/**
 * Softening length for a cluster of `n` stars of mass 1/n.
 *
 * Two stars that sink to the bottom of each other's softened well orbit with
 * ω² = G · 2m / ε³, the fastest motion the cluster can contain. ε ∝ n^(−1/3)
 * keeps that frequency the same for every n: the period is 2π √(ε³ n / 2) ≈ 0.4
 * time units, about 80 steps of DT, so the integrator resolves even the
 * tightest pair. For n = 1000 it is ε = 0.02, a few per cent of the half-mass
 * radius and below the mean distance between neighbours.
 */
export function plummerSoftening(n: number): number {
  return 0.2 / Math.cbrt(n);
}
