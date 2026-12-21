import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { angularMomentum, totalMass } from '../src/physics/energy';
import { Simulation } from '../src/physics/simulation';
import { binaryStar, circularAngularSpeed } from '../src/presets/binary';
import { FIGURE_EIGHT_PERIOD, figureEight } from '../src/presets/figureEight';
import type { Scene } from '../src/presets/scene';
import { solarSystem } from '../src/presets/solarSystem';

function simulate(scene: Scene): Simulation {
  return new Simulation({ dt: scene.dt, eps: scene.eps }, scene.bodies);
}

function distance(bodies: Bodies, i: number, j: number): number {
  return Math.hypot(bodies.x[i] - bodies.x[j], bodies.y[i] - bodies.y[j]);
}

/** Largest relative departure of the i–j separation from its starting value over `steps` steps. */
function separationDrift(sim: Simulation, i: number, j: number, steps: number): number {
  const initial = distance(sim.bodies, i, j);
  let worst = 0;
  for (let s = 0; s < steps; s++) {
    sim.step();
    worst = Math.max(worst, Math.abs(distance(sim.bodies, i, j) / initial - 1));
  }
  return worst;
}

describe('binaryStar', () => {
  it('is two unequal point masses, the heavier one closer to the centre', () => {
    const scene = binaryStar();
    const { bodies } = scene;
    expect(bodies.n).toBe(2);
    expect(scene.eps).toBe(0);
    expect(bodies.m[0]).toBeGreaterThan(bodies.m[1]);
    expect(Math.abs(bodies.x[0]) * bodies.m[0]).toBeCloseTo(Math.abs(bodies.x[1]) * bodies.m[1], 14);
    // Both turn the same way at the same rate: v = ω × r.
    const omega = circularAngularSpeed(totalMass(bodies), distance(bodies, 0, 1), scene.eps);
    expect(bodies.vy[0] / bodies.x[0]).toBeCloseTo(omega, 14);
    expect(bodies.vy[1] / bodies.x[1]).toBeCloseTo(omega, 14);
    expect(bodies.vx[0]).toBe(0);
    expect(bodies.vx[1]).toBe(0);
  });

  it('keeps its separation to 1e-6 over ten orbits at the recommended step', () => {
    const scene = binaryStar();
    const sim = simulate(scene);
    const period = (2 * Math.PI) / circularAngularSpeed(totalMass(sim.bodies), distance(sim.bodies, 0, 1), scene.eps);
    const steps = Math.ceil((10 * period) / scene.dt);
    expect(steps).toBeGreaterThan(50_000);
    expect(separationDrift(sim, 0, 1, steps)).toBeLessThan(1e-6);
    expect(sim.ledger.error).toBeLessThan(1e-10);
  });

  it('comes back to where it started after one period', () => {
    const scene = binaryStar();
    const sim = simulate(scene);
    const x0 = sim.bodies.x[1];
    const period = (2 * Math.PI) / circularAngularSpeed(totalMass(sim.bodies), distance(sim.bodies, 0, 1), scene.eps);
    const steps = Math.round(period / scene.dt);
    for (let s = 0; s < steps; s++) sim.step();
    // Within the last fraction of a step (the period is not a whole number of
    // steps) plus leapfrog's phase error, 2π (ω dt)² / 24 per orbit.
    expect(sim.bodies.x[1]).toBeCloseTo(x0, 5);
    expect(Math.abs(sim.bodies.y[1])).toBeLessThan(1e-3);
  });
});

describe('circularAngularSpeed', () => {
  it('is Kepler\'s third law without softening', () => {
    expect(circularAngularSpeed(4, 2, 0)).toBeCloseTo(Math.sqrt(4 / 8), 14);
  });

  it('gives a circular orbit under the softened force too', () => {
    // Softening comparable to the separation: the Kepler speed would be far too high.
    const eps = 0.6;
    const d = 1;
    const m1 = 2;
    const m2 = 1;
    const omega = circularAngularSpeed(m1 + m2, d, eps);
    expect(omega).toBeLessThan(0.8 * circularAngularSpeed(m1 + m2, d, 0));

    const bodies = new Bodies(2);
    bodies.add((-m2 / 3) * d, 0, 0, (-m2 / 3) * d * omega, m1);
    bodies.add((m1 / 3) * d, 0, 0, (m1 / 3) * d * omega, m2);
    const dt = 0.001;
    const sim = new Simulation({ dt, eps }, bodies);
    const steps = Math.ceil((3 * 2 * Math.PI) / omega / dt);
    // Leapfrog's own wobble is (ω dt)² / 2 ≈ 5e-7; a Kepler speed would give tens of per cent.
    expect(separationDrift(sim, 0, 1, steps)).toBeLessThan(2e-6);
  });
});

describe('solarSystem', () => {
  it('has one heavy star and eight light planets with different masses and spaced radii', () => {
    const { bodies } = solarSystem({ seed: 1 });
    expect(bodies.n).toBe(9);
    expect(bodies.m[0]).toBe(1);
    const masses = Array.from(bodies.m.subarray(1, bodies.n));
    for (const mass of masses) {
      expect(mass).toBeGreaterThanOrEqual(1e-6);
      expect(mass).toBeLessThanOrEqual(1e-3);
    }
    expect(new Set(masses).size).toBe(masses.length);
    const radii = masses.map((_, k) => distance(bodies, k + 1, 0));
    for (let k = 1; k < radii.length; k++) expect(radii[k] / radii[k - 1]).toBeGreaterThan(1.15);
  });

  it('puts the planets at random phases that depend on the seed', () => {
    const phases = (seed: number): number[] => {
      const { bodies } = solarSystem({ seed });
      return Array.from({ length: bodies.n - 1 }, (_, k) =>
        Math.atan2(bodies.y[k + 1] - bodies.y[0], bodies.x[k + 1] - bodies.x[0]),
      );
    };
    const a = phases(1);
    expect(phases(1)).toEqual(a);
    expect(phases(2)).not.toEqual(a);
    // Not lined up: the phases cover more than half a turn.
    expect(Math.max(...a) - Math.min(...a)).toBeGreaterThan(Math.PI);
  });

  it('starts every planet on the circular orbit of its two-body problem with the star', () => {
    const scene = solarSystem({ seed: 4 });
    const { bodies } = scene;
    for (let i = 1; i < bodies.n; i++) {
      const rx = bodies.x[i] - bodies.x[0];
      const ry = bodies.y[i] - bodies.y[0];
      const vx = bodies.vx[i] - bodies.vx[0];
      const vy = bodies.vy[i] - bodies.vy[0];
      const r = Math.hypot(rx, ry);
      // No radial velocity, counter-clockwise, and v = ω r for the softened force.
      expect(Math.abs(rx * vx + ry * vy)).toBeLessThan(1e-14);
      expect(rx * vy - ry * vx).toBeGreaterThan(0);
      expect(Math.hypot(vx, vy)).toBeCloseTo(r * circularAngularSpeed(1 + bodies.m[i], r, scene.eps), 13);
    }
  });

  it('keeps every planet at its distance from the star over five orbits of the innermost', () => {
    for (const seed of [1, 2, 3]) {
      const scene = solarSystem({ seed });
      const sim = simulate(scene);
      const { bodies } = sim;
      const initial = Array.from({ length: bodies.n }, (_, i) => distance(bodies, i, 0));
      const worst = new Float64Array(bodies.n);
      const innerPeriod = (2 * Math.PI) / circularAngularSpeed(1, initial[1], scene.eps);
      const steps = Math.ceil((5 * innerPeriod) / scene.dt);
      for (let s = 0; s < steps; s++) {
        sim.step();
        for (let i = 1; i < bodies.n; i++) {
          worst[i] = Math.max(worst[i], Math.abs(distance(bodies, i, 0) / initial[i] - 1));
        }
      }
      // The innermost planet barely feels the others: only the integrator's wobble is left.
      expect(worst[1]).toBeLessThan(5e-4);
      // The rest are tugged by the giant planet (1e-3 of the star) next door, by up to a per cent.
      for (let i = 2; i < bodies.n; i++) expect(worst[i]).toBeLessThan(2e-2);
      expect(sim.ledger.error).toBeLessThan(1e-8);
    }
  });
});

describe('figureEight', () => {
  it('uses Simó\'s initial conditions for three unit point masses', () => {
    const scene = figureEight();
    const { bodies } = scene;
    expect(bodies.n).toBe(3);
    expect(scene.eps).toBe(0);
    expect(Array.from(bodies.m.subarray(0, 3))).toEqual([1, 1, 1]);
    expect([bodies.x[0], bodies.y[0]]).toEqual([0.97000436, -0.24308753]);
    expect([bodies.x[1], bodies.y[1]]).toEqual([-0.97000436, 0.24308753]);
    expect([bodies.x[2], bodies.y[2]]).toEqual([0, 0]);
    expect([bodies.vx[2], bodies.vy[2]]).toEqual([-0.93240737, -0.86473146]);
    expect([bodies.vx[0], bodies.vy[0]]).toEqual([0.93240737 / 2, 0.86473146 / 2]);
    expect([bodies.vx[1], bodies.vy[1]]).toEqual([0.93240737 / 2, 0.86473146 / 2]);
    // The choreography has zero angular momentum.
    expect(Math.abs(angularMomentum(bodies))).toBeLessThan(1e-15);
    // A whole number of steps per period.
    expect(FIGURE_EIGHT_PERIOD / scene.dt).toBeCloseTo(6000, 8);
  });

  it('returns to the initial positions after one period, with a tiny energy error', () => {
    const scene = figureEight();
    const sim = simulate(scene);
    const { bodies } = sim;
    const x0 = Array.from(bodies.x.subarray(0, 3));
    const y0 = Array.from(bodies.y.subarray(0, 3));
    const steps = Math.round(FIGURE_EIGHT_PERIOD / scene.dt);
    let maxError = 0;
    let reach = 0;
    for (let s = 0; s < steps; s++) {
      sim.step();
      maxError = Math.max(maxError, sim.ledger.error);
      reach = Math.max(reach, Math.abs(bodies.x[0]));
    }
    for (let i = 0; i < 3; i++) {
      expect(Math.hypot(bodies.x[i] - x0[i], bodies.y[i] - y0[i])).toBeLessThan(1e-5);
    }
    expect(maxError).toBeLessThan(1e-6);
    // The bodies really went round: the curve is about 2.2 wide.
    expect(reach).toBeGreaterThan(1);
  });

  it('is a choreography: after a third of a period each body stands where the next one started', () => {
    const scene = figureEight();
    const sim = simulate(scene);
    const { bodies } = sim;
    const x0 = Array.from(bodies.x.subarray(0, 3));
    const y0 = Array.from(bodies.y.subarray(0, 3));
    const steps = Math.round(FIGURE_EIGHT_PERIOD / 3 / scene.dt);
    for (let s = 0; s < steps; s++) sim.step();
    const successor = [2, 0, 1];
    for (let i = 0; i < 3; i++) {
      expect(Math.hypot(bodies.x[i] - x0[successor[i]], bodies.y[i] - y0[successor[i]])).toBeLessThan(1e-5);
    }
  });

  it('stays closed for many periods', () => {
    const scene = figureEight();
    const sim = simulate(scene);
    const { bodies } = sim;
    const x0 = Array.from(bodies.x.subarray(0, 3));
    const y0 = Array.from(bodies.y.subarray(0, 3));
    const steps = 30 * Math.round(FIGURE_EIGHT_PERIOD / scene.dt);
    for (let s = 0; s < steps; s++) sim.step();
    for (let i = 0; i < 3; i++) {
      expect(Math.hypot(bodies.x[i] - x0[i], bodies.y[i] - y0[i])).toBeLessThan(1e-3);
    }
    expect(sim.ledger.error).toBeLessThan(1e-6);
  });

  it('needs point masses: with softening the curve does not close', () => {
    const scene = figureEight();
    const sim = new Simulation({ dt: scene.dt, eps: 0.1 }, scene.bodies);
    const { bodies } = sim;
    const x0 = bodies.x[0];
    const y0 = bodies.y[0];
    const steps = Math.round(FIGURE_EIGHT_PERIOD / scene.dt);
    for (let s = 0; s < steps; s++) sim.step();
    expect(Math.hypot(bodies.x[0] - x0, bodies.y[0] - y0)).toBeGreaterThan(1e-2);
  });
});
