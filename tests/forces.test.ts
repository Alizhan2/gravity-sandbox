import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { potentialEnergy } from '../src/physics/energy';
import { computeAccelerations, createForcePass } from '../src/physics/forces';
import { randomBodies } from './helpers';

describe('computeAccelerations', () => {
  it('matches the softened two-body formula', () => {
    const bodies = new Bodies(2);
    bodies.add(0, 0, 0, 0, 2);
    bodies.add(3, 4, 0, 0, 5); // separation 5
    const eps = 0.5;
    const pass = createForcePass();
    const potential = computeAccelerations(bodies, eps, pass);

    const r2 = 25 + eps * eps;
    const inv3 = r2 ** -1.5;
    // a_0 = m_1·d / (r² + ε²)^(3/2), pointing at body 1; a_1 is its mirror, scaled by m_0.
    expect(bodies.ax[0]).toBeCloseTo(5 * 3 * inv3, 15);
    expect(bodies.ay[0]).toBeCloseTo(5 * 4 * inv3, 15);
    expect(bodies.ax[1]).toBeCloseTo(-2 * 3 * inv3, 15);
    expect(bodies.ay[1]).toBeCloseTo(-2 * 4 * inv3, 15);
    expect(potential).toBeCloseTo(-10 / Math.sqrt(r2), 15);
    expect(pass.potential).toBe(potential);
    expect(pass.minDist2).toBe(25);
  });

  it('reduces to Newtonian gravity without softening', () => {
    const bodies = new Bodies(2);
    bodies.add(-1, 0, 0, 0, 1);
    bodies.add(1, 0, 0, 0, 3);
    const potential = computeAccelerations(bodies, 0, createForcePass());
    expect(bodies.ax[0]).toBe(3 / 4); // G·m/r²
    expect(bodies.ax[1]).toBe(-1 / 4);
    expect(potential).toBe(-3 / 2); // −G·m1·m2/r
  });

  it('is the gradient of the potential it returns: m·a = −∇U', () => {
    const eps = 0.1;
    const h = 1e-5;
    const bodies = randomBodies(12, 42);
    const pass = createForcePass();
    computeAccelerations(bodies, eps, pass);
    const ax = Array.from(bodies.ax.subarray(0, bodies.n));
    const ay = Array.from(bodies.ay.subarray(0, bodies.n));

    // Central difference of the standalone potential with respect to each coordinate.
    const gradient = (coords: Float64Array, i: number): number => {
      const saved = coords[i];
      coords[i] = saved + h;
      const up = potentialEnergy(bodies, eps);
      coords[i] = saved - h;
      const down = potentialEnergy(bodies, eps);
      coords[i] = saved;
      return (up - down) / (2 * h);
    };

    for (let i = 0; i < bodies.n; i++) {
      const fx = bodies.m[i] * ax[i];
      const fy = bodies.m[i] * ay[i];
      const scale = Math.hypot(fx, fy);
      expect(Math.abs(fx + gradient(bodies.x, i)) / scale).toBeLessThan(1e-7);
      expect(Math.abs(fy + gradient(bodies.y, i)) / scale).toBeLessThan(1e-7);
    }
  });

  it('accumulates the same potential as the standalone sum', () => {
    const bodies = randomBodies(40, 1);
    for (const eps of [0, 0.01, 0.3]) {
      const inLoop = computeAccelerations(bodies, eps, createForcePass());
      const standalone = potentialEnergy(bodies, eps);
      expect(Math.abs(inLoop - standalone)).toBeLessThan(1e-13 * Math.abs(standalone));
    }
  });

  it('exerts no net force: Σ m·a = 0 (Newton III)', () => {
    const bodies = randomBodies(60, 9);
    computeAccelerations(bodies, 0.02, createForcePass());
    let fx = 0;
    let fy = 0;
    let scale = 0;
    for (let i = 0; i < bodies.n; i++) {
      fx += bodies.m[i] * bodies.ax[i];
      fy += bodies.m[i] * bodies.ay[i];
      scale += bodies.m[i] * Math.hypot(bodies.ax[i], bodies.ay[i]);
    }
    expect(Math.hypot(fx, fy)).toBeLessThan(1e-14 * scale);
  });

  it('reports the smallest pair separation', () => {
    const bodies = randomBodies(25, 4);
    const pass = createForcePass();
    computeAccelerations(bodies, 0.1, pass);
    let min = Number.POSITIVE_INFINITY;
    for (let i = 0; i < bodies.n; i++) {
      for (let j = i + 1; j < bodies.n; j++) {
        min = Math.min(min, (bodies.x[j] - bodies.x[i]) ** 2 + (bodies.y[j] - bodies.y[i]) ** 2);
      }
    }
    expect(pass.minDist2).toBe(min);

    computeAccelerations(new Bodies(1), 0.1, pass);
    expect(pass.minDist2).toBe(Number.POSITIVE_INFINITY);
  });

  it('keeps coincident bodies finite, with or without softening', () => {
    for (const eps of [0, 0.1]) {
      const bodies = new Bodies(3);
      bodies.add(1, 1, 0, 0, 1);
      bodies.add(1, 1, 0, 0, 2);
      bodies.add(2, 1, 0, 0, 1);
      const potential = computeAccelerations(bodies, eps, createForcePass());
      expect(Number.isFinite(potential)).toBe(true);
      for (let i = 0; i < 3; i++) {
        expect(Number.isFinite(bodies.ax[i])).toBe(true);
        expect(Number.isFinite(bodies.ay[i])).toBe(true);
      }
      // The coincident pair pulls on each other with zero net direction; both feel body 2.
      expect(bodies.ax[0]).toBeGreaterThan(0);
      expect(bodies.ax[0]).toBe(bodies.ax[1]);
    }
  });
});
