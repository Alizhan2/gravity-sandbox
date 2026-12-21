import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { kineticEnergy, measureEnergy } from '../src/physics/energy';
import { leapfrogStep } from '../src/physics/integrator';

describe('leapfrogStep with non-interacting bodies', () => {
  it('moves every body in a straight line: x(t) = x0 + v·t', () => {
    const bodies = new Bodies(4);
    bodies.add(1, -2, 0.5, 0.25, 1);
    bodies.add(-3, 4, -1, 2, 3);
    bodies.add(0, 0, 0, 0, 1);

    const dt = 1 / 128; // a power of two, so the expected positions are exact
    const steps = 256;
    for (let s = 0; s < steps; s++) leapfrogStep(bodies, dt);
    const t = steps * dt;

    expect([bodies.x[0], bodies.y[0]]).toEqual([1 + 0.5 * t, -2 + 0.25 * t]);
    expect([bodies.x[1], bodies.y[1]]).toEqual([-3 - t, 4 + 2 * t]);
    expect([bodies.x[2], bodies.y[2]]).toEqual([0, 0]);
    expect([bodies.vx[1], bodies.vy[1]]).toEqual([-1, 2]);
  });

  it('conserves energy exactly', () => {
    const bodies = new Bodies(2);
    bodies.add(0, 0, 3, 4, 2); // K = ½·2·25 = 25
    bodies.add(1, 1, -1, 0, 4); // K = ½·4·1  = 2
    const before = measureEnergy(bodies);
    expect(before).toEqual({ kinetic: 27, potential: 0, total: 27 });

    for (let s = 0; s < 100; s++) leapfrogStep(bodies, 0.01);
    expect(kineticEnergy(bodies)).toBe(27);
    expect(measureEnergy(bodies).total).toBe(before.total);
  });
});
