import { apocentreSpeed, circularSpeed } from '../physics/blackHole';
import { Bodies } from '../physics/bodies';
import { virial } from '../physics/energy';
import { PLUMMER_SCALE_RADIUS, samplePlummerSphere } from './plummer';
import { mulberry32 } from './random';
import { scaleToVirial, toCenterOfMassFrame, type PresetOptions, type Scene } from './scene';

const HOLE_MASS = 1;
/**
 * Schwarzschild radius, which sets the speed of light: c = √(2 G M / r_s) ≈ 7.
 * Far larger than for a real cluster of stars, so that relativity shows
 * within a few orbits.
 */
export const HOLE_RADIUS = 0.04;

/** Disc of light bodies on circular orbits, from twice the innermost stable orbit outwards. */
const DISC_MASS = 0.001;
const DISC_INNER = 6 * HOLE_RADIUS;
const DISC_OUTER = 0.95;
/** Share of the bodies that make up the disc; the others are the cluster. */
const DISC_SHARE = 0.45;

/**
 * The cluster that gets torn apart. The hole's tide exceeds its own gravity
 * inside r_t = R (M / m)^(1/3) ≈ 0.46 for a radius R = 0.1, and its orbit
 * dips to 0.4: it survives the way in and does not survive the turn.
 */
const CLUSTER_MASS = 0.01;
const CLUSTER_RADIUS = 0.1;
/** Stars beyond this many scale radii would be lost on the way anyway. */
const CLUSTER_EXTENT = 3;
const PERICENTRE = 0.4;
const APOCENTRE = 2.2;

const EPS = 0.02;
/** 120 steps for the innermost orbit of the disc. */
const DT = 0.005;
const SPEED = 2;
const VIEW_RADIUS = 2.55;

/**
 * Black hole: a cluster of stars on an eccentric orbit about a black hole with
 * a disc around it. At the first pericentre passage the tide pulls the cluster
 * out into a stream; relativistic precession turns every following orbit by some
 * 20 degrees, so the stream winds into a rosette that crosses itself.
 *
 * Body 0 is the hole, see physics/blackHole.ts.
 */
export function blackHole({ n, seed }: PresetOptions): Scene {
  const random = mulberry32(seed);
  const discCount = Math.floor(DISC_SHARE * (n - 1));
  const clusterCount = n - 1 - discCount;

  const cluster = sampleCluster(clusterCount, random);
  scaleToVirial(cluster, estimateVirial(cluster));

  const bodies = new Bodies(Math.max(1, n));
  bodies.add(0, 0, 0, 0, HOLE_MASS);
  for (let i = 0; i < discCount; i++) {
    const r = DISC_INNER + (DISC_OUTER - DISC_INNER) * random();
    const phi = 2 * Math.PI * random();
    const v = circularSpeed(HOLE_MASS, r, HOLE_RADIUS);
    bodies.add(r * Math.cos(phi), r * Math.sin(phi), -v * Math.sin(phi), v * Math.cos(phi), DISC_MASS / discCount);
  }
  // The cluster starts at its apocentre, on the left, and goes round like the disc: counter-clockwise.
  const v = apocentreSpeed(HOLE_MASS, PERICENTRE, APOCENTRE, HOLE_RADIUS);
  for (let i = 0; i < cluster.n; i++) {
    bodies.add(cluster.x[i] - APOCENTRE, cluster.y[i], cluster.vx[i], cluster.vy[i] - v, cluster.m[i]);
  }
  toCenterOfMassFrame(bodies);
  return {
    bodies,
    dt: DT,
    eps: EPS,
    mergeEnabled: false,
    speed: SPEED,
    viewRadius: VIEW_RADIUS,
    holeRadius: HOLE_RADIUS,
  };
}

/** Stars whose pairs are summed to find the virial of the cluster. */
const VIRIAL_SAMPLE = 4000;

/**
 * Virial of the cluster. Tens of thousands of stars have too many pairs to go
 * through while someone waits, so beyond VIRIAL_SAMPLE it is estimated from the
 * pairs of the first stars: they are independent draws with equal masses, so
 * the mean over their pairs is an unbiased estimate of the mean over all. It is
 * good to about a percent, and the cluster is torn apart soon anyway.
 */
function estimateVirial(cluster: Bodies): number {
  const { n } = cluster;
  if (n <= VIRIAL_SAMPLE) return virial(cluster, EPS);
  const sample = new Bodies(VIRIAL_SAMPLE);
  const { x, y, vx, vy, m } = cluster;
  for (let i = 0; i < VIRIAL_SAMPLE; i++) sample.add(x[i], y[i], vx[i], vy[i], m[i]);
  return (virial(sample, EPS) * n * (n - 1)) / (VIRIAL_SAMPLE * (VIRIAL_SAMPLE - 1));
}

/** A small projected Plummer cluster at rest at the origin, cut off at CLUSTER_EXTENT. */
function sampleCluster(n: number, random: () => number): Bodies {
  const bodies = new Bodies(Math.max(1, n));
  const scale = CLUSTER_RADIUS / PLUMMER_SCALE_RADIUS;
  const extent = CLUSTER_EXTENT * CLUSTER_RADIUS;
  while (bodies.n < n) {
    const { x, y, vx, vy } = samplePlummerSphere(n - bodies.n, random);
    for (let i = 0; i < x.length; i++) {
      if (Math.hypot(x[i], y[i]) * scale < extent) {
        bodies.add(x[i] * scale, y[i] * scale, vx[i], vy[i], CLUSTER_MASS / n);
      }
    }
  }
  toCenterOfMassFrame(bodies);
  return bodies;
}
