import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Bodies } from '../src/physics/bodies';
import { centerOfMass, totalMass, totalMomentum } from '../src/physics/energy';
import { DEFAULT_PARAMS } from '../src/physics/simulation';
import { BODY_COUNT, INITIAL_PRESET, PRESETS, type Scene } from '../src/presets';
import { mulberry32 } from '../src/presets/random';
import { toCenterOfMassFrame } from '../src/presets/scene';
import { randomBodies } from './helpers';

const SEEDS = [1, 2, 3, 12345, 0xdeadbeef];
const COUNTS = [BODY_COUNT.min, 350, BODY_COUNT.initial];

/** Σ m_i |v_i|: the scale against which "zero total momentum" is judged. */
function momentumScale(bodies: Bodies): number {
  let sum = 0;
  for (let i = 0; i < bodies.n; i++) sum += bodies.m[i] * Math.hypot(bodies.vx[i], bodies.vy[i]);
  return sum;
}

/** Σ m_i |r_i| / M: the scale against which "centre of mass at the origin" is judged. */
function lengthScale(bodies: Bodies): number {
  let sum = 0;
  for (let i = 0; i < bodies.n; i++) sum += bodies.m[i] * Math.hypot(bodies.x[i], bodies.y[i]);
  return sum / totalMass(bodies);
}

function snapshot(scene: Scene): number[] {
  const { bodies } = scene;
  const values: number[] = [bodies.n, scene.dt, scene.eps, scene.speed, scene.viewRadius];
  for (const field of [bodies.x, bodies.y, bodies.vx, bodies.vy, bodies.m]) values.push(...field.subarray(0, bodies.n));
  return values;
}

describe('mulberry32', () => {
  it('is deterministic, depends on the seed and is uniform in [0, 1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const c = mulberry32(43);
    const first = Array.from({ length: 8 }, () => a());
    expect(Array.from({ length: 8 }, () => b())).toEqual(first);
    expect(Array.from({ length: 8 }, () => c())).not.toEqual(first);

    const random = mulberry32(7);
    const n = 100_000;
    let sum = 0;
    let sumSquares = 0;
    for (let i = 0; i < n; i++) {
      const u = random();
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      sum += u;
      sumSquares += u * u;
    }
    // Uniform: mean 1/2, variance 1/12; the mean of 1e5 draws scatters by 9e-4.
    expect(sum / n).toBeCloseTo(0.5, 2);
    expect(sumSquares / n - (sum / n) ** 2).toBeCloseTo(1 / 12, 2);
  });
});

describe('toCenterOfMassFrame', () => {
  it('zeroes R and P and leaves relative positions and velocities alone', () => {
    const bodies = randomBodies(9, 17);
    for (let i = 0; i < bodies.n; i++) {
      bodies.x[i] += 40;
      bodies.vy[i] -= 7;
    }
    const dx = bodies.x[3] - bodies.x[5];
    const dvy = bodies.vy[3] - bodies.vy[5];
    toCenterOfMassFrame(bodies);

    const com = centerOfMass(bodies);
    const p = totalMomentum(bodies);
    expect(Math.hypot(com.x, com.y)).toBeLessThan(1e-13);
    expect(Math.hypot(p.x, p.y)).toBeLessThan(1e-13);
    expect(bodies.x[3] - bodies.x[5]).toBeCloseTo(dx, 12);
    expect(bodies.vy[3] - bodies.vy[5]).toBeCloseTo(dvy, 12);
  });
});

describe('presets', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('offers the five scenes of the panel, plus empty space', () => {
    expect(PRESETS.map((preset) => preset.name)).toEqual([
      'Plummer cluster',
      'Binary star',
      'Solar system',
      'Galaxy collision',
      'Figure-eight',
      'Black hole',
      'Empty space',
    ]);
    expect(new Set(PRESETS.map((preset) => preset.id)).size).toBe(PRESETS.length);
    expect(PRESETS.filter((preset) => preset.usesBodyCount).map((preset) => preset.id)).toEqual(['plummer', 'galaxies', 'black-hole']);
    expect(PRESETS).toContain(INITIAL_PRESET);
    expect(BODY_COUNT).toEqual({ min: 100, max: 3000, step: 50, initial: 1000 });
  });

  for (const preset of PRESETS) {
    describe(preset.name, () => {
      const counts = preset.usesBodyCount ? COUNTS : [BODY_COUNT.initial];

      it('has its centre of mass at the origin and zero total momentum', () => {
        for (const n of counts) {
          for (const seed of SEEDS) {
            const { bodies } = preset.build({ n, seed });
            if (bodies.n === 0) continue;
            const com = centerOfMass(bodies);
            const p = totalMomentum(bodies);
            expect(Math.hypot(com.x, com.y)).toBeLessThanOrEqual(1e-12 * lengthScale(bodies));
            expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(1e-12 * momentumScale(bodies));
          }
        }
      });

      it('returns finite bodies and sane recommended parameters, with merging off', () => {
        for (const n of counts) {
          const scene = preset.build({ n, seed: 5 });
          const { bodies } = scene;
          if (preset.usesBodyCount) expect(bodies.n).toBe(n);
          for (let i = 0; i < bodies.n; i++) {
            for (const field of [bodies.x, bodies.y, bodies.vx, bodies.vy, bodies.m]) {
              expect(Number.isFinite(field[i])).toBe(true);
            }
            expect(bodies.m[i]).toBeGreaterThan(0);
            // Everything starts inside the view the camera is asked to show.
            expect(Math.hypot(bodies.x[i], bodies.y[i])).toBeLessThan(preset.id === 'plummer' ? 6 : scene.viewRadius);
          }
          expect(scene.mergeEnabled).toBe(false);
          expect(scene.dt).toBeGreaterThan(0);
          expect(scene.dt).toBeLessThanOrEqual(0.01);
          expect(scene.eps).toBeGreaterThanOrEqual(0);
          expect(scene.speed).toBeGreaterThanOrEqual(1);
          expect(scene.viewRadius).toBeGreaterThan(0);
        }
      });

      it('is a pure function of its options: same seed, same scene; no Math.random', () => {
        vi.spyOn(Math, 'random').mockImplementation(() => {
          throw new Error('presets must draw from the seeded generator');
        });
        const options = { n: 200, seed: 99 };
        const first = snapshot(preset.build(options));
        expect(snapshot(preset.build(options))).toEqual(first);

        const other = snapshot(preset.build({ n: 200, seed: 100 }));
        const seeded = ['plummer', 'solar', 'galaxies', 'black-hole'].includes(preset.id);
        if (seeded) expect(other).not.toEqual(first);
        else expect(other).toEqual(first);
      });

      it('builds a fresh store every time', () => {
        const a = preset.build({ n: 100, seed: 1 });
        const b = preset.build({ n: 100, seed: 1 });
        expect(a.bodies).not.toBe(b.bodies);
        expect(a.bodies.buffer).not.toBe(b.bodies.buffer);
      });
    });
  }

  it('empty space has no bodies and the default parameters', () => {
    const scene = PRESETS.find((preset) => preset.id === 'empty')!.build({ n: 1000, seed: 1 });
    expect(scene.bodies.n).toBe(0);
    expect(scene.dt).toBe(DEFAULT_PARAMS.dt);
    expect(scene.eps).toBe(DEFAULT_PARAMS.eps);
  });
});
