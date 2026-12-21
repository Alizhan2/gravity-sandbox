import { describe, expect, it } from 'vitest';
import type { Bodies } from '../src/physics/bodies';
import { kineticEnergy, potentialEnergy, totalMass, virial, virialRatio } from '../src/physics/energy';
import { Simulation } from '../src/physics/simulation';
import {
  PLUMMER_SCALE_RADIUS,
  PLUMMER_TRUNCATION,
  plummerCluster,
  plummerSoftening,
  samplePlummerSphere,
} from '../src/presets/plummer';
import { mulberry32 } from '../src/presets/random';

/** Radius about the origin that contains half of the (equal-mass) bodies. */
function halfMassRadius(bodies: Bodies): number {
  const radii = Array.from({ length: bodies.n }, (_, i) => Math.hypot(bodies.x[i], bodies.y[i]));
  radii.sort((a, b) => a - b);
  return radii[Math.floor(bodies.n / 2)];
}

describe('samplePlummerSphere (Aarseth, Hénon & Wielen 1974)', () => {
  const n = 3000;
  const sphere = samplePlummerSphere(n, mulberry32(11));
  const radii = Array.from({ length: n }, (_, i) => Math.hypot(sphere.x[i], sphere.y[i], sphere.z[i]));

  it('uses Hénon units: scale radius 3π/16', () => {
    expect(PLUMMER_SCALE_RADIUS).toBeCloseTo(0.5890486, 7);
  });

  it('truncates the sphere at 10 scale radii', () => {
    expect(PLUMMER_TRUNCATION).toBe(10);
    const max = Math.max(...radii);
    expect(max).toBeLessThan(PLUMMER_TRUNCATION * PLUMMER_SCALE_RADIUS);
    // ... and really reaches out there: 5.7 % of the mass lies beyond 5 scale radii.
    expect(max).toBeGreaterThan(5 * PLUMMER_SCALE_RADIUS);
  });

  it('has the 3D half-mass radius of a Plummer model, a / √(2^(2/3) − 1) ≈ 1.305 a', () => {
    const sorted = [...radii].sort((a, b) => a - b);
    const expected = PLUMMER_SCALE_RADIUS / Math.sqrt(2 ** (2 / 3) - 1);
    // Sampling scatter of the median is about 2 % at n = 3000; the truncation lowers it by 1 %.
    expect(sorted[n / 2] / expected).toBeGreaterThan(0.94);
    expect(sorted[n / 2] / expected).toBeLessThan(1.04);
  });

  it('is in virial equilibrium in three dimensions, with T ≈ 1/4 and U ≈ −1/2', () => {
    const m = 1 / n;
    let kinetic = 0;
    let potential = 0;
    for (let i = 0; i < n; i++) {
      kinetic += 0.5 * m * (sphere.vx[i] ** 2 + sphere.vy[i] ** 2 + sphere.vz[i] ** 2);
      for (let j = i + 1; j < n; j++) {
        potential -= (m * m) / Math.hypot(sphere.x[i] - sphere.x[j], sphere.y[i] - sphere.y[j], sphere.z[i] - sphere.z[j]);
      }
    }
    expect(kinetic).toBeGreaterThan(0.25 * 0.95);
    expect(kinetic).toBeLessThan(0.25 * 1.05);
    // Giving the truncated sample the full mass deepens the potential by about 3 %.
    expect(potential).toBeGreaterThan(-0.5 * 1.08);
    expect(potential).toBeLessThan(-0.5 * 0.98);
    expect((2 * kinetic) / -potential).toBeGreaterThan(0.93);
    expect((2 * kinetic) / -potential).toBeLessThan(1.03);
  });

  it('draws isotropic velocities below the local escape speed', () => {
    let vx2 = 0;
    let vy2 = 0;
    let vz2 = 0;
    for (let i = 0; i < n; i++) {
      vx2 += sphere.vx[i] ** 2;
      vy2 += sphere.vy[i] ** 2;
      vz2 += sphere.vz[i] ** 2;
      // v_e² = 2 G M / √(r² + a²) in Hénon units.
      const escape2 = 2 / Math.hypot(radii[i], PLUMMER_SCALE_RADIUS);
      expect(sphere.vx[i] ** 2 + sphere.vy[i] ** 2 + sphere.vz[i] ** 2).toBeLessThan(escape2);
    }
    const mean = (vx2 + vy2 + vz2) / 3;
    for (const component of [vx2, vy2, vz2]) expect(component / mean).toBeCloseTo(1, 1);
  });
});

describe('plummerCluster', () => {
  it('has n equal masses that add up to 1', () => {
    for (const n of [100, 1000, 3000]) {
      const { bodies } = plummerCluster({ n, seed: 3 });
      expect(bodies.n).toBe(n);
      expect(totalMass(bodies)).toBeCloseTo(1, 12);
      expect(bodies.m[0]).toBe(1 / n);
      expect(bodies.m[n - 1]).toBe(1 / n);
    }
  });

  it('starts with virial ratio 2T/W = 1 for the softened planar force', () => {
    for (const n of [100, 1000, 3000]) {
      for (const seed of [1, 2, 3]) {
        const scene = plummerCluster({ n, seed });
        expect(Math.abs(virialRatio(scene.bodies, scene.eps) - 1)).toBeLessThan(1e-10);
      }
    }
  });

  it('needed that rescaling: the projected sphere is bound more tightly than the sphere', () => {
    const scene = plummerCluster({ n: 2000, seed: 8 });
    const { bodies, eps } = scene;
    // In three dimensions T = 1/4 and |U| = 1/2. In the plane the pairs are
    // closer, and the velocities were scaled up to hold the cluster.
    expect(-potentialEnergy(bodies, eps)).toBeGreaterThan(0.7);
    expect(kineticEnergy(bodies)).toBeGreaterThan(0.35);
    // With softening the virial is slightly less than |U|.
    expect(virial(bodies, eps)).toBeLessThan(-potentialEnergy(bodies, eps));
    expect(virial(bodies, eps)).toBeGreaterThan(-0.97 * potentialEnergy(bodies, eps));
  });

  it('has the projected half-mass radius of a Plummer model: the scale radius a', () => {
    // Projected mass inside R is R² / (a² + R²): one half at R = a. The median
    // of 3000 radii scatters by a / √n ≈ 2 %, and the truncation lowers it by 1.5 %.
    for (const seed of [1, 2, 3, 4, 5]) {
      const { bodies } = plummerCluster({ n: 3000, seed });
      const ratio = halfMassRadius(bodies) / PLUMMER_SCALE_RADIUS;
      expect(ratio).toBeGreaterThan(0.92);
      expect(ratio).toBeLessThan(1.05);
    }
  });

  it('stays inside the truncation radius', () => {
    const { bodies } = plummerCluster({ n: 3000, seed: 21 });
    for (let i = 0; i < bodies.n; i++) {
      // The shift to the centre-of-mass frame moves everything by a few hundredths at most.
      expect(Math.hypot(bodies.x[i], bodies.y[i])).toBeLessThan(PLUMMER_TRUNCATION * PLUMMER_SCALE_RADIUS + 0.05);
    }
  });

  it('softens less for larger n, keeping the tightest pair at the same period', () => {
    expect(plummerSoftening(1000)).toBeCloseTo(0.02, 12);
    expect(plummerCluster({ n: 1000, seed: 1 }).eps).toBe(plummerSoftening(1000));
    for (const n of [100, 1000, 3000]) {
      const eps = plummerSoftening(n);
      // ω² = G · 2m / ε³ with m = 1/n.
      const period = (2 * Math.PI) / Math.sqrt(2 / n / eps ** 3);
      expect(period).toBeCloseTo(0.3974, 3);
      expect(period / plummerCluster({ n, seed: 1 }).dt).toBeGreaterThan(50);
    }
  });

  it('neither collapses nor flies apart, and conserves energy at the recommended step', () => {
    const scene = plummerCluster({ n: 400, seed: 2 });
    const sim = new Simulation({ dt: scene.dt, eps: scene.eps }, scene.bodies);
    const initial = halfMassRadius(sim.bodies);
    let maxError = 0;
    // Five time units: several crossing times of the core.
    for (let s = 1; s <= 1000; s++) {
      sim.step();
      maxError = Math.max(maxError, sim.ledger.error);
      if (s % 50 !== 0) continue;
      const ratio = halfMassRadius(sim.bodies) / initial;
      expect(ratio).toBeGreaterThan(0.75);
      expect(ratio).toBeLessThan(1.25);
      const q = virialRatio(sim.bodies, sim.eps);
      expect(q).toBeGreaterThan(0.85);
      expect(q).toBeLessThan(1.2);
    }
    expect(maxError).toBeLessThan(1e-3);
  });
});
