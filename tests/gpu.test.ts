import { describe, expect, it } from 'vitest';
import { TILE, packBodies, paddedCount } from '../src/gpu/bodies';
import { StepClock } from '../src/physics/clock';
import { virial, virialFromAccelerations, virialRatio } from '../src/physics/energy';
import { computeAccelerations, createForcePass } from '../src/physics/forces';
import { buildScene, receiveScene } from '../src/presets/build';
import { plummerCluster } from '../src/presets/plummer';
import { scaleToVirial } from '../src/presets/scene';
import { coreRadius, flareAlpha } from '../src/render/stars';
import { randomBodies } from './helpers';

/*
 * What the GPU backend does on the CPU. The shaders themselves need a browser
 * with WebGPU and are not covered here.
 */

describe('GPU body layout', () => {
  it('pads to whole tiles', () => {
    expect([0, 1, TILE - 1, TILE, TILE + 1, 30_000].map(paddedCount)).toEqual([0, TILE, TILE, TILE, 2 * TILE, 30_016]);
  });

  it('packs positions with masses, velocities, and the look of the stars', () => {
    const bodies = randomBodies(5, 1);
    const { position, velocity, look } = packBodies(bodies);
    expect(position).toHaveLength(20);
    const f = Math.fround;
    for (let i = 0; i < 5; i++) {
      expect(Array.from(position.subarray(4 * i, 4 * i + 4))).toEqual([f(bodies.x[i]), f(bodies.y[i]), f(bodies.m[i]), 0]);
      expect(Array.from(velocity.subarray(2 * i, 2 * i + 2))).toEqual([f(bodies.vx[i]), f(bodies.vy[i])]);
      expect(Array.from(look.subarray(2 * i, 2 * i + 2))).toEqual([f(coreRadius(bodies.m[i])), f(flareAlpha(bodies.m[i]))]);
    }
  });
});

describe('virial from accelerations', () => {
  it('equals the sum over pairs, wherever the origin is', () => {
    const bodies = randomBodies(300, 4);
    for (const eps of [0, 0.1]) {
      computeAccelerations(bodies, eps, createForcePass());
      const w = virial(bodies, eps);
      expect(virialFromAccelerations(bodies) / w).toBeCloseTo(1, 11);
      for (let i = 0; i < bodies.n; i++) bodies.x[i] += 3;
      expect(virialFromAccelerations(bodies) / w).toBeCloseTo(1, 10);
    }
  });

  it('completes a cluster that was built without the sum over pairs', () => {
    const whole = plummerCluster({ n: 500, seed: 9 });
    const { bodies, eps, needsVirial } = plummerCluster({ n: 500, seed: 9, deferVirial: true });
    expect(whole.needsVirial).toBe(false);
    expect(needsVirial).toBe(true);
    expect(virialRatio(bodies, eps)).toBeLessThan(0.6);
    computeAccelerations(bodies, eps, createForcePass());
    scaleToVirial(bodies, virialFromAccelerations(bodies));
    expect(virialRatio(bodies, eps)).toBeCloseTo(1, 10);
    for (let i = 0; i < 500; i++) expect(bodies.vx[i]).toBeCloseTo(whole.bodies.vx[i], 10);
  });
});

describe('scenes from the scene worker', () => {
  it('arrive as they were built', () => {
    const options = { n: 200, seed: 3, deferVirial: true };
    const built = buildScene({ id: 'plummer', options });
    const { bodies, ...scene } = receiveScene(structuredClone(built, { transfer: [built.buffer] }));
    const { bodies: expected, ...expectedScene } = plummerCluster(options);
    expect(scene).toEqual(expectedScene);
    expect(bodies.n).toBe(200);
    expect(bodies.vy).toEqual(expected.vy);
  });
});

describe('StepClock.take', () => {
  /** Frames of `ms` milliseconds for `seconds`; returns the steps taken in each. */
  const frames = (clock: StepClock, time: { now: number }, ms: number, seconds: number, limit: number): number[] => {
    const taken: number[] = [];
    for (let t = 0; t < seconds * 1000; t += ms) {
      time.now += ms;
      taken.push(clock.take(limit));
    }
    return taken;
  };
  const setup = (speed: number): { clock: StepClock; time: { now: number } } => {
    const time = { now: 1000 };
    const clock = new StepClock(() => time.now);
    clock.setSpeed(speed);
    clock.start();
    return { clock, time };
  };
  const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

  it('hands out 60 · speed steps per second at any frame rate', () => {
    for (const ms of [1000 / 144, 1000 / 60, 40]) {
      for (const speed of [0.5, 1, 4]) {
        const { clock, time } = setup(speed);
        expect(Math.abs(sum(frames(clock, time, ms, 2, 1000)) - 120 * speed)).toBeLessThanOrEqual(2);
        expect(clock.rate).toBe(60 * speed);
      }
    }
  });

  it('never exceeds the limit, reports the real pace, and does not make up for lost steps later', () => {
    const { clock, time } = setup(16);
    const taken = frames(clock, time, 20, 4, 3);
    expect(Math.max(...taken)).toBe(3);
    expect(clock.rate).toBeCloseTo(150, 0);
    // At most 50 ms worth of steps are still owed.
    expect(sum(frames(clock, time, 20, 0.02, 1000))).toBeLessThanOrEqual(0.07 * 960 + 1);
  });

  it('keeps a finite pace when a single step takes longer than the clock accounts for', () => {
    const { clock, time } = setup(1);
    expect(Math.max(...frames(clock, time, 3000, 60, 1))).toBe(1);
    expect(clock.rate).toBeCloseTo(1 / 3, 2);
    expect(Number.isFinite(clock.dueAt)).toBe(true);
  });
});
