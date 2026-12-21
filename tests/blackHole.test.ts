import { describe, expect, it } from 'vitest';
import { ISCO, apocentreSpeed, circularSpeed } from '../src/physics/blackHole';
import { Bodies } from '../src/physics/bodies';
import { totalMass, totalMomentum, virialRatio } from '../src/physics/energy';
import { Simulation } from '../src/physics/simulation';
import { HOLE_RADIUS as RS, blackHole } from '../src/presets/blackHole';
import { toCenterOfMassFrame } from '../src/presets/scene';

/** A hole of mass 1 and one light body on the x axis, moving along y. */
function orbit(r: number, v: number, dt: number, vx = 0): Simulation {
  const sim = new Simulation({ dt, eps: 0 });
  sim.load(
    (bodies) => {
      bodies.add(0, 0, 0, 0, 1);
      bodies.add(r, 0, vx, v, 1e-9);
    },
    {},
    RS,
  );
  return sim;
}

const radius = ({ bodies: { x, y } }: Simulation): number => Math.hypot(x[1] - x[0], y[1] - y[0]);

describe('black hole', () => {
  it('has forces that are the gradient of its potential', () => {
    const h = 1e-6;
    const at = (x: number): Simulation => {
      const sim = new Simulation({ eps: 0 });
      sim.load((b) => { b.add(0, 0, 0, 0, 2); b.add(x, 0.1, 0, 0, 0.5); }, {}, RS);
      return sim;
    };
    const slope = (at(0.2 + h).ledger.potential - at(0.2 - h).ledger.potential) / (2 * h);
    const { ax, m } = at(0.2).bodies;
    expect(-slope / (m[1] * ax[1])).toBeCloseTo(1, 7);
    expect(m[0] * ax[0] + m[1] * ax[1]).toBeCloseTo(0, 12);
  });

  it('is an ordinary mass from far away', () => {
    expect(circularSpeed(1, 1e4 * RS, RS) * Math.sqrt(1e4 * RS)).toBeCloseTo(1, 3);
  });

  it.each([[1.1, true], [0.93, false]])('circular orbit at %f of the ISCO: stable %s', (factor, stable) => {
    const r = factor * ISCO * RS;
    // A nudge of a thousandth of the speed decides an unstable orbit.
    const sim = orbit(r, circularSpeed(1, r, RS) * 0.999, 2e-5);
    for (let i = 0; i < 40_000 && sim.capturedCount === 0; i++) sim.step();
    expect(sim.capturedCount).toBe(stable ? 0 : 1);
    if (stable) expect(radius(sim)).toBeGreaterThan(0.85 * r);
  });

  it('makes ellipses precess by 2π r_s / (a (1 − e²)) per orbit', () => {
    const [near, far] = [60 * RS, 90 * RS];
    const sim = orbit(far, apocentreSpeed(1, near, far, RS), 2e-3);
    // Follow the orbit to its next apocentre and read off the angle.
    let last = 0;
    let smallest = far;
    let angle = 0;
    for (let r = radius(sim), i = 0; i < 1e6; i++) {
      sim.step();
      last = r;
      r = radius(sim);
      smallest = Math.min(smallest, r);
      if (r < last && smallest < 1.01 * near && last > 0.99 * far) {
        const { x, y } = sim.bodies;
        angle = Math.atan2(y[1] - y[0], x[1] - x[0]);
        break;
      }
    }
    expect(smallest / near).toBeCloseTo(1, 4);
    const semiLatus = (2 * near * far) / (near + far);
    const expected = (2 * Math.PI * RS) / semiLatus;
    expect(angle / expected).toBeGreaterThan(0.95);
    expect(angle / expected).toBeLessThan(1.1);
  });

  it('swallows what falls in, with its mass and momentum, however large the step', () => {
    for (const dt of [1e-4, 0.02]) {
      const sim = orbit(0.5, 0, dt, -3);
      sim.addBody(-3, 0, 0, 0, 0.1);
      const mass = totalMass(sim.bodies);
      const { x: px } = totalMomentum(sim.bodies);
      for (let i = 0; i < 0.3 / dt; i++) sim.step();
      expect(sim.capturedCount).toBe(1);
      expect(sim.bodies.n).toBe(2);
      expect(totalMass(sim.bodies)).toBeCloseTo(mass, 14);
      expect(totalMomentum(sim.bodies).x).toBeCloseTo(px, 12);
    }
  });

  it('conserves energy apart from captures', () => {
    const sim = orbit(1, apocentreSpeed(1, 0.4, 1, RS), 0.002);
    let peak = 0;
    for (let i = 0; i < 20_000; i++) {
      sim.step();
      peak = Math.max(peak, sim.ledger.error);
    }
    expect(peak).toBeLessThan(1e-3);
  });

  it('preset: estimates the virial of a large cluster well', () => {
    const { bodies, eps } = blackHole({ n: 12_000, seed: 2 });
    const cluster = new Bodies(bodies.n);
    const { x, y, vx, vy, m } = bodies;
    for (let i = 1 + Math.floor(0.45 * 11_999); i < bodies.n; i++) cluster.add(x[i], y[i], vx[i], vy[i], m[i]);
    toCenterOfMassFrame(cluster);
    expect(virialRatio(cluster, eps)).toBeCloseTo(1, 1);
  });

  it('preset: tears the cluster apart and keeps the disc', () => {
    const scene = blackHole({ n: 600, seed: 1 });
    const sim = new Simulation({ dt: scene.dt, eps: scene.eps });
    sim.load((bodies) => bodies.copyFrom(scene.bodies), {}, scene.holeRadius);
    const spread = (from: number, to: number): number => {
      const { x, y } = sim.bodies;
      let [mx, my, s] = [0, 0, 0];
      for (let i = from; i < to; i++) { mx += x[i] / (to - from); my += y[i] / (to - from); }
      for (let i = from; i < to; i++) s += Math.hypot(x[i] - mx, y[i] - my) / (to - from);
      return s;
    };
    const first = 1 + Math.floor(0.45 * 599);
    const before = spread(first, 600);
    let peak = 0;
    for (let i = 0; i < 2400; i++) {
      sim.step();
      peak = Math.max(peak, sim.ledger.error);
    }
    expect(spread(first, 600 - sim.capturedCount)).toBeGreaterThan(5 * before);
    expect(peak).toBeLessThan(0.02);
  });
});
