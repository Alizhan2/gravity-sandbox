import type { Bodies } from './bodies';

export interface Energy {
  kinetic: number;
  potential: number;
  total: number;
}

/** Kinetic energy K = Σ ½ m_i |v_i|². */
export function kineticEnergy(bodies: Bodies): number {
  const { n, vx, vy, m } = bodies;
  let twiceK = 0;
  for (let i = 0; i < n; i++) {
    twiceK += m[i] * (vx[i] * vx[i] + vy[i] * vy[i]);
  }
  return 0.5 * twiceK;
}

/**
 * Energy budget E = K + U of the system.
 *
 * U must be the potential of whatever field forces.ts applies, otherwise E is
 * not the conserved quantity. That field is currently zero (non-interacting
 * bodies), so U = 0 and E = K.
 */
export function measureEnergy(bodies: Bodies): Energy {
  const kinetic = kineticEnergy(bodies);
  const potential = 0;
  return { kinetic, potential, total: kinetic + potential };
}
