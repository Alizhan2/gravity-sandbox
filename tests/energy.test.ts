import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { kineticEnergy, potentialEnergy, virial, virialRatio } from '../src/physics/energy';
import { keplerPair, randomBodies } from './helpers';

describe('virial', () => {
  it('equals −U without softening (the force is homogeneous of degree −2)', () => {
    const bodies = randomBodies(12, 4);
    expect(virial(bodies, 0)).toBeCloseTo(-potentialEnergy(bodies, 0), 10);
  });

  it('is −Σ r·F for the softened force', () => {
    const bodies = new Bodies(2);
    bodies.add(-0.3, 0.1, 0, 0, 2);
    bodies.add(0.5, -0.5, 0, 0, 3);
    const eps = 0.4;
    const d2 = 0.8 ** 2 + 0.6 ** 2;
    // One pair: the attraction G m₁ m₂ d / (d² + ε²)^(3/2) times the separation d.
    expect(virial(bodies, eps)).toBeCloseTo((2 * 3 * d2) / (d2 + eps * eps) ** 1.5, 14);
    // Softening weakens the binding, so W < |U|.
    expect(virial(bodies, eps)).toBeLessThan(-potentialEnergy(bodies, eps));
  });

  it('gives virial ratio 1 for a circular orbit and 2 for a parabolic one at any point', () => {
    // Circular Kepler orbit: v² = G M / d, so 2T = G m₁ m₂ / d = W.
    const circular = keplerPair(2, 1, 1.5, 0);
    expect(virialRatio(circular, 0)).toBeCloseTo(1, 14);

    // Zero total energy: T = −U = W, hence 2T / W = 2.
    const parabolic = new Bodies(2);
    const speed = Math.sqrt((2 * 3) / 2); // relative speed at separation 2 for total mass 3
    parabolic.add(0, 0, 0, (-1 / 3) * speed, 2);
    parabolic.add(2, 0, 0, (2 / 3) * speed, 1);
    expect(kineticEnergy(parabolic) + potentialEnergy(parabolic, 0)).toBeCloseTo(0, 14);
    expect(virialRatio(parabolic, 0)).toBeCloseTo(2, 14);
  });
});
