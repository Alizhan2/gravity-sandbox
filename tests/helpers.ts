import { Bodies } from '../src/physics/bodies';
import { mulberry32 } from '../src/presets/random';

/** `n` bodies with positions in [-1, 1]², velocities in [-0.5, 0.5]² and masses in [0.5, 1.5). */
export function randomBodies(n: number, seed: number): Bodies {
  const random = mulberry32(seed);
  const bodies = new Bodies(n);
  for (let i = 0; i < n; i++) {
    bodies.add(2 * random() - 1, 2 * random() - 1, random() - 0.5, random() - 0.5, 0.5 + random());
  }
  return bodies;
}

/**
 * Two bodies on a Kepler orbit about their common centre of mass, starting at
 * apocentre on the x axis. `a` is the semi-major axis of the relative orbit and
 * `e` its eccentricity (0 = circular). The period is 2π·√(a³ / (m1 + m2)).
 */
export function keplerPair(m1: number, m2: number, a: number, e: number): Bodies {
  const total = m1 + m2;
  const separation = a * (1 + e);
  // Vis-viva at apocentre: v² = G·M·(2/r − 1/a) = G·M·(1 − e) / (a·(1 + e)).
  const speed = Math.sqrt((total * (1 - e)) / (a * (1 + e)));
  const bodies = new Bodies(2);
  bodies.add((-m2 / total) * separation, 0, 0, (-m2 / total) * speed, m1);
  bodies.add((m1 / total) * separation, 0, 0, (m1 / total) * speed, m2);
  return bodies;
}

export function keplerPeriod(m1: number, m2: number, a: number): number {
  return 2 * Math.PI * Math.sqrt(a ** 3 / (m1 + m2));
}
