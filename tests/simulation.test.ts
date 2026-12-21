import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { centerOfMass, measureEnergy, totalMass, totalMomentum } from '../src/physics/energy';
import { computeAccelerations, createForcePass } from '../src/physics/forces';
import { DEFAULT_PARAMS, SimEvent, Simulation } from '../src/physics/simulation';
import { keplerPair, keplerPeriod, randomBodies } from './helpers';

/** Checks the invariant step() relies on: ax, ay and the ledger match the current state. */
function expectConsistent(sim: Simulation): void {
  const { bodies } = sim;
  const copy = new Bodies(bodies.capacity, bodies.buffer.slice(0), bodies.n);
  computeAccelerations(copy, sim.eps, createForcePass());
  for (let i = 0; i < bodies.n; i++) {
    expect(bodies.ax[i]).toBe(copy.ax[i]);
    expect(bodies.ay[i]).toBe(copy.ay[i]);
  }
  const energy = measureEnergy(bodies, sim.eps);
  expect(sim.ledger.kinetic).toBeCloseTo(energy.kinetic, 12);
  expect(sim.ledger.potential).toBeCloseTo(energy.potential, 10);
}

describe('Simulation', () => {
  it('starts empty with the default parameters, merging off', () => {
    const sim = new Simulation();
    expect(sim.bodies.n).toBe(0);
    expect(sim.dt).toBe(DEFAULT_PARAMS.dt);
    expect(sim.eps).toBe(DEFAULT_PARAMS.eps);
    expect(sim.mergeEnabled).toBe(false);
    expect(sim.ledger.error).toBe(0);
    sim.step(); // stepping empty space is harmless
    expect(sim.stepCount).toBe(1);
    expect(sim.ledger.error).toBe(0);
  });

  it('adopts bodies passed to the constructor and counts time in steps of dt', () => {
    const sim = new Simulation({ dt: 0.25, eps: 0.1 }, randomBodies(5, 2));
    expect(sim.bodies.n).toBe(5);
    expectConsistent(sim);
    for (let s = 0; s < 8; s++) sim.step();
    expect(sim.stepCount).toBe(8);
    expect(sim.time).toBe(2);
    expectConsistent(sim);
  });

  it('rejects parameters that make no sense', () => {
    expect(() => new Simulation({ dt: 0 })).toThrow(RangeError);
    expect(() => new Simulation({ eps: -1 })).toThrow(RangeError);
    const sim = new Simulation();
    expect(() => sim.setDt(Number.NaN)).toThrow(RangeError);
    expect(() => sim.setEps(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => sim.setMergeRadius(-0.1)).toThrow(RangeError);
  });

  it('recomputes accelerations after every kind of change', () => {
    const sim = new Simulation({ dt: 0.01, eps: 0.1 }, randomBodies(6, 5));
    for (let s = 0; s < 10; s++) sim.step();

    sim.addBody(0.3, -0.2, 0, 1, 2);
    expect(sim.bodies.n).toBe(7);
    expectConsistent(sim);

    sim.setEps(0.3);
    expectConsistent(sim);

    sim.removeBody(2);
    expect(sim.bodies.n).toBe(6);
    expectConsistent(sim);

    sim.edit(0, (bodies) => {
      bodies.x[0] += 0.5;
    });
    expectConsistent(sim);

    sim.load((bodies) => {
      bodies.add(0, 0, 0, 0, 1);
      bodies.add(1, 0, 0, 1, 1);
    });
    expect(sim.bodies.n).toBe(2);
    expect(sim.time).toBe(0);
    expect(sim.stepCount).toBe(0);
    expectConsistent(sim);
  });

  it('gives the same trajectory as restarting from the same state (one force pass per step is enough)', () => {
    const a = new Simulation({ dt: 0.01, eps: 0.1 }, randomBodies(8, 21));
    const b = new Simulation({ dt: 0.01, eps: 0.1 }, randomBodies(8, 21));
    for (let s = 0; s < 50; s++) a.step();
    for (let s = 0; s < 50; s++) {
      b.step();
      b.edit(0, () => {}); // forces a full recompute between steps
    }
    for (let i = 0; i < 8; i++) {
      expect(b.bodies.x[i]).toBe(a.bodies.x[i]);
      expect(b.bodies.vy[i]).toBe(a.bodies.vy[i]);
    }
  });

  it('keeps events out of the integrator error: adding a body or changing ε rebases E₀', () => {
    const sim = new Simulation({ dt: keplerPeriod(2, 1, 1) / 300, eps: 0 }, keplerPair(2, 1, 1, 0.5));
    for (let s = 0; s < 500; s++) sim.step();
    const accumulated = sim.ledger.total - sim.ledger.reference;
    expect(Math.abs(accumulated)).toBeGreaterThan(1e-6); // there is a real integrator error to protect

    const before = sim.ledger.total;
    sim.addBody(0.2, 0.3, 0, 0, 5);
    expect(Math.abs(sim.ledger.total - before)).toBeGreaterThan(1); // the event changed E a lot…
    expect(sim.ledger.total - sim.ledger.reference).toBeCloseTo(accumulated, 12); // …but not E − E₀

    sim.setEps(0.2);
    expect(sim.ledger.total - sim.ledger.reference).toBeCloseTo(accumulated, 12);

    sim.setDt(sim.dt / 2);
    expect(sim.ledger.total - sim.ledger.reference).toBeCloseTo(accumulated, 12);
  });

  it('reports a finite, zero error when there is no energy to compare against', () => {
    const sim = new Simulation();
    sim.addBody(0, 0, 0, 0, 1); // a single body at rest: E = E₀ = 0
    for (let s = 0; s < 10; s++) sim.step();
    expect(sim.ledger.reference).toBe(0);
    expect(sim.ledger.error).toBe(0);

    sim.addBody(1, 0, 0, 0, 1); // now E₀ = U < 0 and the error is relative to it
    for (let s = 0; s < 10; s++) sim.step();
    expect(sim.ledger.relativeToReference).toBe(true);
    expect(sim.ledger.error).toBeGreaterThan(0);
    expect(sim.ledger.error).toBeLessThan(1e-3);
  });

  it('flags events with the energy samples and clears them once read', () => {
    const sim = new Simulation({ dt: 0.01 });
    expect(sim.takeSample().events).toBe(SimEvent.Reset);
    expect(sim.takeSample().events).toBe(0);

    sim.addBody(0, 0, 0, 0, 1);
    sim.setEps(0.2);
    sim.setDt(0.02);
    expect(sim.events).toBe(SimEvent.BodyAdded | SimEvent.Softening | SimEvent.TimeStep);
    sim.step();
    const sample = sim.takeSample();
    expect(sample.events).toBe(SimEvent.BodyAdded | SimEvent.Softening | SimEvent.TimeStep);
    expect(sample.time).toBe(0.02);
    expect(sim.events).toBe(0);

    sim.setDt(0.02); // unchanged value: not an event
    sim.setEps(0.2);
    expect(sim.events).toBe(0);
  });

  it('samples the peak error between reads, not just the latest value', () => {
    const sim = new Simulation({ dt: keplerPeriod(2, 1, 1) / 200, eps: 0 }, keplerPair(2, 1, 1, 0.6));
    sim.takeSample();
    let worst = 0;
    for (let s = 0; s < 200; s++) {
      sim.step();
      worst = Math.max(worst, sim.ledger.error);
    }
    const sample = sim.takeSample();
    expect(sample.peak).toBe(worst);
    expect(sample.peak).toBeGreaterThan(10 * sample.error); // back at apocentre the error is far below its peak
  });

  describe('merging', () => {
    it('is off by default: bodies pass through each other', () => {
      const sim = new Simulation({ dt: 0.005, eps: 0.1 });
      sim.addBody(-0.2, 0, 0, 0, 1);
      sim.addBody(0.2, 0, 0, 0, 1);
      for (let s = 0; s < 400; s++) sim.step();
      expect(sim.bodies.n).toBe(2);
      expect(sim.mergedCount).toBe(0);
    });

    it('merges colliding bodies, conserving mass, momentum and centre of mass', () => {
      const sim = new Simulation({ dt: 0.005, eps: 0.1, mergeEnabled: true, mergeRadius: 0.05 });
      sim.addBody(-0.2, 0.1, 0.3, 0, 1);
      sim.addBody(0.2, 0.1, 0, 0.1, 3);
      sim.addBody(4, -3, 0, 0, 0.5); // a distant bystander
      const mass = totalMass(sim.bodies);
      const momentum = totalMomentum(sim.bodies);
      const centre = centerOfMass(sim.bodies);
      sim.takeSample();

      let steps = 0;
      while (sim.bodies.n === 3 && steps < 2000) {
        sim.step();
        steps++;
      }
      expect(sim.bodies.n).toBe(2);
      expect(sim.mergedCount).toBe(1);
      expect(sim.takeSample().events & SimEvent.Merge).toBe(SimEvent.Merge);
      expectConsistent(sim);

      expect(totalMass(sim.bodies)).toBe(mass);
      expect(totalMomentum(sim.bodies).x).toBeCloseTo(momentum.x, 13);
      expect(totalMomentum(sim.bodies).y).toBeCloseTo(momentum.y, 13);
      // The centre of mass moves at P/M; the merge must not displace it.
      const expectedX = centre.x + (momentum.x / mass) * sim.time;
      const expectedY = centre.y + (momentum.y / mass) * sim.time;
      expect(centerOfMass(sim.bodies).x).toBeCloseTo(expectedX, 12);
      expect(centerOfMass(sim.bodies).y).toBeCloseTo(expectedY, 12);
    });

    it('does not count the energy lost in a merge as integrator error', () => {
      const build = (mergeEnabled: boolean): Simulation => {
        const sim = new Simulation({ dt: 0.002, eps: 0.1, mergeEnabled, mergeRadius: 0.05 });
        sim.addBody(-0.3, 0, 0, 0, 1);
        sim.addBody(0.3, 0, 0, 0, 1);
        sim.addBody(0, 3, 0.2, 0, 1);
        return sim;
      };
      const sim = build(true);
      const twin = build(false); // same trajectory up to the merge, but no merge
      const energyBefore = sim.ledger.total;
      while (sim.bodies.n === 3) {
        sim.step();
        twin.step();
      }

      // Two bodies fell onto each other from rest: their kinetic energy is gone…
      expect(Math.abs(sim.ledger.total - energyBefore)).toBeGreaterThan(0.1);
      // …yet E − E₀ is exactly the integrator error the twin accumulated without merging.
      const integratorError = twin.ledger.total - twin.ledger.reference;
      expect(Math.abs(integratorError)).toBeGreaterThan(1e-6);
      expect(sim.ledger.total - sim.ledger.reference).toBeCloseTo(integratorError, 12);
    });

    it('merges at once when it is switched on, or the radius grows, over a close pair', () => {
      const sim = new Simulation({ eps: 0.1, mergeRadius: 0.05 });
      sim.addBody(0, 0, 0, 0, 1);
      sim.addBody(0.04, 0, 0, 0, 1);
      sim.addBody(0.2, 0, 0, 0, 1);
      expect(sim.bodies.n).toBe(3);

      sim.setMergeEnabled(true);
      expect(sim.bodies.n).toBe(2);
      expect(sim.bodies.x[0]).toBe(0.02);
      expectConsistent(sim);

      sim.setMergeRadius(0.5);
      expect(sim.bodies.n).toBe(1);
      expect(sim.bodies.m[0]).toBe(3);
      expectConsistent(sim);
    });

    it('cascades: a merged body that lands within the radius of a third merges again', () => {
      const sim = new Simulation({ eps: 0.1, mergeRadius: 0.1 });
      sim.addBody(0, 0, 0, 0, 1);
      sim.addBody(0.09, 0, 0, 0, 1); // merges with the first into x = 0.045
      sim.addBody(0.14, 0, 0, 0, 1); // 0.05 from the second, 0.095 from the merged body
      sim.addBody(0.19, 0, 0, 0, 1); // 0.05 from the third: one chain
      sim.addBody(0.5, 0, 0, 0, 1); // out of reach of the final body at x = 0.105
      sim.setMergeEnabled(true);
      expect(sim.bodies.n).toBe(2);
      expect(sim.bodies.m[0]).toBe(4);
      expect(sim.bodies.x[0]).toBeCloseTo(0.105, 14);
      expect(sim.mergedCount).toBe(3);
    });

    it('is deterministic: the same run twice gives identical bodies', () => {
      const run = (): Simulation => {
        const sim = new Simulation({ dt: 0.005, eps: 0.05, mergeEnabled: true, mergeRadius: 0.06 }, randomBodies(60, 99));
        for (let s = 0; s < 300; s++) sim.step();
        return sim;
      };
      const a = run();
      const b = run();
      expect(a.mergedCount).toBeGreaterThan(5);
      expect(b.bodies.n).toBe(a.bodies.n);
      for (let i = 0; i < a.bodies.n; i++) {
        expect(b.bodies.x[i]).toBe(a.bodies.x[i]);
        expect(b.bodies.vx[i]).toBe(a.bodies.vx[i]);
        expect(b.bodies.m[i]).toBe(a.bodies.m[i]);
      }
    });
  });
});
