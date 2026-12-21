import { describe, expect, it } from 'vitest';
import type { Bodies } from '../src/physics/bodies';
import { Simulation } from '../src/physics/simulation';
import { DEFAULT_ENCOUNTER, DISC_RADIUS, galaxyCollision, isolatedGalaxy } from '../src/presets/galaxyCollision';

/** Radii of bodies [from, to) about body `centre`, sorted. */
function radiiAbout(bodies: Bodies, centre: number, from: number, to: number): number[] {
  const radii: number[] = [];
  for (let i = from; i < to; i++) radii.push(Math.hypot(bodies.x[i] - bodies.x[centre], bodies.y[i] - bodies.y[centre]));
  return radii.sort((a, b) => a - b);
}

function quantiles(sorted: number[]): number[] {
  return [0.1, 0.25, 0.5, 0.75, 0.9].map((q) => sorted[Math.floor(q * sorted.length)]);
}

/** Relative position and velocity of the second galaxy's centre with respect to the first's. */
function relativeOrbit(bodies: Bodies, second: number): { r: number; v2: number; h: number; radial: number } {
  const rx = bodies.x[second] - bodies.x[0];
  const ry = bodies.y[second] - bodies.y[0];
  const vx = bodies.vx[second] - bodies.vx[0];
  const vy = bodies.vy[second] - bodies.vy[0];
  const r = Math.hypot(rx, ry);
  return { r, v2: vx * vx + vy * vy, h: rx * vy - ry * vx, radial: (rx * vx + ry * vy) / r };
}

describe('isolatedGalaxy', () => {
  it('is a heavy centre with a light disc between the inner and the outer edge', () => {
    const n = 501;
    const { bodies } = isolatedGalaxy({ n, seed: 1 });
    expect(bodies.n).toBe(n);
    expect(bodies.m[0]).toBe(1);
    let discMass = 0;
    for (let i = 1; i < n; i++) discMass += bodies.m[i];
    expect(discMass).toBeCloseTo(0.1, 12);
    const radii = radiiAbout(bodies, 0, 1, n);
    expect(radii[0]).toBeGreaterThanOrEqual(0.25);
    expect(radii[n - 2]).toBeLessThanOrEqual(DISC_RADIUS);
    // Σ ∝ 1/r: radii are uniform between the edges, so the median is half-way.
    expect(radii[250]).toBeCloseTo(0.625, 1);
  });

  it('spins counter-clockwise on near-circular orbits', () => {
    const scene = isolatedGalaxy({ n: 400, seed: 2 });
    const { bodies } = scene;
    for (let i = 1; i < bodies.n; i++) {
      const rx = bodies.x[i] - bodies.x[0];
      const ry = bodies.y[i] - bodies.y[0];
      const vx = bodies.vx[i] - bodies.vx[0];
      const vy = bodies.vy[i] - bodies.vy[0];
      const r = Math.hypot(rx, ry);
      expect(Math.abs(rx * vx + ry * vy)).toBeLessThan(1e-13);
      expect(rx * vy - ry * vx).toBeGreaterThan(0);
      // Softened circular speed for the central mass plus the disc mass inside r,
      // which grows linearly from the inner edge (0.25) to the outer one.
      const enclosed = 1 + (0.1 * (r - 0.25)) / (DISC_RADIUS - 0.25);
      const v2 = vx * vx + vy * vy;
      expect(v2).toBeCloseTo((enclosed * r * r) / (r * r + scene.eps ** 2) ** 1.5, 12);
    }
  });

  it('keeps its radial profile over a rotation', () => {
    const n = 500;
    const scene = isolatedGalaxy({ n, seed: 1 });
    const sim = new Simulation({ dt: scene.dt, eps: scene.eps }, scene.bodies);
    const initial = quantiles(radiiAbout(sim.bodies, 0, 1, n));
    // One rotation of the outer edge: 2π / √(1.1) ≈ 6 time units.
    const steps = Math.ceil((2 * Math.PI) / Math.sqrt(1.1) / scene.dt);
    let worst = 0;
    for (let s = 1; s <= steps; s++) {
      sim.step();
      if (s % 60 !== 0 && s !== steps) continue;
      quantiles(radiiAbout(sim.bodies, 0, 1, n)).forEach((radius, k) => {
        worst = Math.max(worst, Math.abs(radius / initial[k] - 1));
      });
    }
    // Measured 6 %: the disc heats a little and its edge spreads, nothing more.
    expect(worst).toBeLessThan(0.12);
    expect(sim.ledger.error).toBeLessThan(1e-4);
  });
});

describe('galaxyCollision', () => {
  it('splits n bodies between two equal galaxies', () => {
    for (const n of [100, 1000, 1001]) {
      const { bodies } = galaxyCollision({ n, seed: 3 });
      expect(bodies.n).toBe(n);
      const second = Math.ceil(n / 2);
      expect(bodies.m[0]).toBe(1);
      expect(bodies.m[second]).toBe(1);
      const heavy = Array.from(bodies.m.subarray(0, n)).filter((m) => m > 0.5);
      expect(heavy.length).toBe(2);
      let firstMass = 0;
      let secondMass = 0;
      for (let i = 0; i < second; i++) firstMass += bodies.m[i];
      for (let i = second; i < n; i++) secondMass += bodies.m[i];
      expect(firstMass).toBeCloseTo(1.1, 12);
      expect(secondMass).toBeCloseTo(1.1, 12);
    }
  });

  it('starts the centres on the requested Kepler orbit, approaching off-centre', () => {
    const n = 400;
    const { bodies } = galaxyCollision({ n, seed: 3 });
    const { eccentricity: e, pericentre, separation } = DEFAULT_ENCOUNTER;
    const orbit = relativeOrbit(bodies, n / 2);
    const mu = 2.2;
    expect(orbit.r).toBeCloseTo(separation, 2);
    expect(orbit.radial).toBeLessThan(0);
    // Counter-clockwise, with the angular momentum of pericentre distance q: h² = μ q (1 + e).
    expect(orbit.h).toBeGreaterThan(0);
    expect(orbit.h * orbit.h).toBeCloseTo(mu * pericentre * (1 + e), 1);
    // Orbital energy of an ellipse with semi-major axis q / (1 − e): bound, but only just.
    expect(0.5 * orbit.v2 - mu / orbit.r).toBeCloseTo((-mu * (1 - e)) / (2 * pericentre), 2);
    // Off-centre: the impact parameter is a good fraction of the disc size.
    expect(pericentre).toBeGreaterThan(DISC_RADIUS);
    expect(separation).toBeGreaterThan(4 * DISC_RADIUS);
  });

  it('launches the centres on an exact parabola when asked to', () => {
    const n = 200;
    const { bodies } = galaxyCollision({ n, seed: 1 }, { ...DEFAULT_ENCOUNTER, eccentricity: 1, pericentre: 1.5 });
    const orbit = relativeOrbit(bodies, n / 2);
    expect(0.5 * orbit.v2 - 2.2 / orbit.r).toBeCloseTo(0, 2);
    expect(orbit.h * orbit.h).toBeCloseTo(2.2 * 1.5 * 2, 1);
  });

  it('spins both discs the way the orbit turns (prograde) by default, and can reverse one', () => {
    const n = 300;
    const spin = (bodies: Bodies, centre: number, from: number, to: number): number => {
      let lz = 0;
      for (let i = from; i < to; i++) {
        lz +=
          (bodies.x[i] - bodies.x[centre]) * (bodies.vy[i] - bodies.vy[centre]) -
          (bodies.y[i] - bodies.y[centre]) * (bodies.vx[i] - bodies.vx[centre]);
      }
      return lz;
    };
    expect(DEFAULT_ENCOUNTER.spins).toEqual([1, 1]);
    const prograde = galaxyCollision({ n, seed: 4 }).bodies;
    expect(spin(prograde, 0, 1, n / 2)).toBeGreaterThan(0);
    expect(spin(prograde, n / 2, n / 2 + 1, n)).toBeGreaterThan(0);

    const mixed = galaxyCollision({ n, seed: 4 }, { ...DEFAULT_ENCOUNTER, spins: [1, -1] }).bodies;
    expect(spin(mixed, 0, 1, n / 2)).toBeGreaterThan(0);
    expect(spin(mixed, n / 2, n / 2 + 1, n)).toBeLessThan(0);
  });

  it('passes through pericentre and tears stars out of the discs, without NaN', () => {
    const n = 200;
    const scene = galaxyCollision({ n, seed: 5 });
    const sim = new Simulation({ dt: scene.dt, eps: scene.eps }, scene.bodies);
    const { bodies } = sim;
    const second = n / 2;
    let closest = Number.POSITIVE_INFINITY;
    let maxError = 0;
    // 15 time units: the first passage (at t ≈ 9) and the start of the way out.
    for (let s = 0; s < 1500; s++) {
      sim.step();
      closest = Math.min(closest, Math.hypot(bodies.x[second] - bodies.x[0], bodies.y[second] - bodies.y[0]));
      maxError = Math.max(maxError, sim.ledger.error);
    }
    for (let i = 0; i < n; i++) {
      for (const field of [bodies.x, bodies.y, bodies.vx, bodies.vy, bodies.ax, bodies.ay]) {
        expect(Number.isFinite(field[i])).toBe(true);
      }
    }
    // Extended, soft galaxies fall a little deeper than two points would (q = 1.4).
    expect(closest).toBeGreaterThan(1.1);
    expect(closest).toBeLessThan(1.5);
    // The discs were intact before; now a good part of the first one is far from its centre.
    const radii = radiiAbout(bodies, 0, 1, second);
    expect(radii[Math.floor(0.9 * radii.length)]).toBeGreaterThan(2 * DISC_RADIUS);
    expect(maxError).toBeLessThan(1e-2);
  });
});
