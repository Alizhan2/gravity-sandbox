import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { angularMomentum, kineticEnergy, measureEnergy, totalMomentum } from '../src/physics/energy';
import { computeAccelerations, createForcePass } from '../src/physics/forces';
import { leapfrogStep } from '../src/physics/integrator';
import { keplerPair, keplerPeriod, randomBodies } from './helpers';

/** Runs `steps` leapfrog steps, calling `afterStep` after each one. */
function integrate(bodies: Bodies, dt: number, eps: number, steps: number, afterStep?: () => void): void {
  const pass = createForcePass();
  computeAccelerations(bodies, eps, pass); // the integrator expects a(x(t)) on entry
  for (let s = 0; s < steps; s++) {
    leapfrogStep(bodies, dt, eps, pass);
    afterStep?.();
  }
}

/** Largest |E − E₀| / |E₀| seen while integrating. */
function maxEnergyError(bodies: Bodies, dt: number, eps: number, steps: number): number {
  const e0 = measureEnergy(bodies, eps).total;
  let worst = 0;
  integrate(bodies, dt, eps, steps, () => {
    worst = Math.max(worst, Math.abs(measureEnergy(bodies, eps).total - e0) / Math.abs(e0));
  });
  return worst;
}

describe('leapfrogStep', () => {
  it('moves a free body in a straight line: x(t) = x0 + v·t', () => {
    const bodies = new Bodies(1);
    bodies.add(1, -2, 0.5, 0.25, 3);
    const dt = 1 / 128; // a power of two, so the expected position is exact
    integrate(bodies, dt, 0.1, 256);
    expect([bodies.x[0], bodies.y[0]]).toEqual([1 + 0.5 * 2, -2 + 0.25 * 2]);
    expect([bodies.vx[0], bodies.vy[0]]).toEqual([0.5, 0.25]);
  });

  it('keeps a circular two-body orbit circular with a small, bounded energy error', () => {
    const [m1, m2] = [3, 1];
    const stepsPerPeriod = 200;
    const periods = 100;
    const bodies = keplerPair(m1, m2, 1, 0);
    const dt = keplerPeriod(m1, m2, 1) / stepsPerPeriod;
    const e0 = measureEnergy(bodies, 0).total;

    let worstEnergy = 0;
    let worstSeparation = 0;
    integrate(bodies, dt, 0, periods * stepsPerPeriod, () => {
      const separation = Math.hypot(bodies.x[1] - bodies.x[0], bodies.y[1] - bodies.y[0]);
      worstSeparation = Math.max(worstSeparation, Math.abs(separation - 1));
      worstEnergy = Math.max(worstEnergy, Math.abs(measureEnergy(bodies, 0).total - e0) / Math.abs(e0));
    });

    expect(worstEnergy).toBeLessThan(1e-6);
    expect(worstSeparation).toBeLessThan(1e-3);
  });

  it('shows no secular energy drift on an eccentric orbit', () => {
    const [m1, m2] = [2, 1];
    const stepsPerPeriod = 500;
    const bodies = keplerPair(m1, m2, 1, 0.5);
    const dt = keplerPeriod(m1, m2, 1) / stepsPerPeriod;
    const e0 = measureEnergy(bodies, 0).total;
    const pass = createForcePass();
    computeAccelerations(bodies, 0, pass);

    // Worst error in each block of 20 periods: symplectic means it does not grow.
    const worstPerBlock: number[] = [];
    for (let block = 0; block < 10; block++) {
      let worst = 0;
      for (let s = 0; s < 20 * stepsPerPeriod; s++) {
        leapfrogStep(bodies, dt, 0, pass);
        // U of the new positions came out of the force pass; only T is left to sum.
        const energy = kineticEnergy(bodies) + pass.potential;
        worst = Math.max(worst, Math.abs(energy - e0) / Math.abs(e0));
      }
      worstPerBlock.push(worst);
    }

    expect(worstPerBlock[0]).toBeLessThan(1e-3);
    expect(worstPerBlock[0]).toBeGreaterThan(1e-5); // the orbit really is being stressed
    for (const worst of worstPerBlock) {
      expect(Math.abs(worst / worstPerBlock[0] - 1)).toBeLessThan(0.01);
    }
  });

  it('is second order: halving dt divides the energy error by 4', () => {
    const [m1, m2] = [2, 1];
    const period = keplerPeriod(m1, m2, 1);
    const errors = [250, 500, 1000].map((stepsPerPeriod) =>
      maxEnergyError(keplerPair(m1, m2, 1, 0.5), period / stepsPerPeriod, 0, 3 * stepsPerPeriod),
    );
    expect(errors[0] / errors[1]).toBeGreaterThan(3.8);
    expect(errors[0] / errors[1]).toBeLessThan(4.2);
    expect(errors[1] / errors[2]).toBeGreaterThan(3.8);
    expect(errors[1] / errors[2]).toBeLessThan(4.2);
  });

  it('is second order: halving dt divides the position error by 4', () => {
    const [m1, m2] = [3, 1];
    const period = keplerPeriod(m1, m2, 1);
    // After exactly one period the exact solution is back at its starting point.
    const errors = [100, 200, 400].map((stepsPerPeriod) => {
      const bodies = keplerPair(m1, m2, 1, 0);
      const [x0, y0] = [bodies.x[1], bodies.y[1]];
      integrate(bodies, period / stepsPerPeriod, 0, stepsPerPeriod);
      return Math.hypot(bodies.x[1] - x0, bodies.y[1] - y0);
    });
    expect(errors[0] / errors[1]).toBeGreaterThan(3.8);
    expect(errors[0] / errors[1]).toBeLessThan(4.2);
    expect(errors[1] / errors[2]).toBeGreaterThan(3.8);
    expect(errors[1] / errors[2]).toBeLessThan(4.2);
  });

  it('is time-reversible: flipping the velocities retraces the trajectory', () => {
    const cases = [
      { n: 3, steps: 1000, tolerance: 1e-10 },
      { n: 20, steps: 200, tolerance: 1e-9 }, // chaotic: roundoff is amplified faster
    ];
    for (const { n, steps, tolerance } of cases) {
      const initial = randomBodies(n, 7);
      const bodies = randomBodies(n, 7);
      const [dt, eps] = [0.005, 0.1];

      integrate(bodies, dt, eps, steps);
      // The bodies really went somewhere, so coming back is not trivial.
      expect(Math.abs(bodies.x[0] - initial.x[0])).toBeGreaterThan(1e-3);
      for (let i = 0; i < n; i++) {
        bodies.vx[i] = -bodies.vx[i];
        bodies.vy[i] = -bodies.vy[i];
      }
      integrate(bodies, dt, eps, steps);

      for (let i = 0; i < n; i++) {
        expect(Math.abs(bodies.x[i] - initial.x[i])).toBeLessThan(tolerance);
        expect(Math.abs(bodies.y[i] - initial.y[i])).toBeLessThan(tolerance);
        expect(Math.abs(bodies.vx[i] + initial.vx[i])).toBeLessThan(tolerance);
        expect(Math.abs(bodies.vy[i] + initial.vy[i])).toBeLessThan(tolerance);
      }
    }
  });

  it('conserves linear and angular momentum to roundoff', () => {
    const bodies = randomBodies(50, 3);
    const p0 = totalMomentum(bodies);
    const l0 = angularMomentum(bodies);
    integrate(bodies, 0.01, 0.05, 1000);
    const p1 = totalMomentum(bodies);

    // |P| ≈ 5 and |L| ≈ 1.3 here; the energy error of this run is of order 1,
    // so these invariants hold independently of how accurate the orbits are.
    expect(Math.hypot(p0.x, p0.y)).toBeGreaterThan(1);
    expect(Math.abs(p1.x - p0.x)).toBeLessThan(1e-12);
    expect(Math.abs(p1.y - p0.y)).toBeLessThan(1e-12);
    expect(Math.abs(angularMomentum(bodies) - l0)).toBeLessThan(1e-10);
  });
});
