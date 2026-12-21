import { describe, expect, it } from 'vitest';
import { BASE_STEPS_PER_SECOND, StepClock } from '../src/physics/clock';

/** A clock whose timer only moves when a step "costs" time. */
function fakeClock(stepCostMs = 0): { clock: StepClock; step: () => void } {
  let now = 0;
  const clock = new StepClock(() => now);
  return {
    clock,
    step: () => {
      now += stepCostMs;
    },
  };
}

/** Runs `seconds` of wall-clock time at a display rate of `hz` and returns the steps taken. */
function stepsAt(hz: number, seconds: number, speed = 1): number {
  const { clock, step } = fakeClock();
  clock.speed = speed;
  let steps = 0;
  for (let frame = 0; frame < hz * seconds; frame++) steps += clock.tick(1 / hz, step);
  return steps;
}

describe('StepClock', () => {
  it('takes 60 steps per second whatever the display rate', () => {
    expect(BASE_STEPS_PER_SECOND).toBe(60);
    for (const hz of [30, 60, 75, 120, 144, 240]) {
      // The carried fraction may hold back at most one step.
      const steps = stepsAt(hz, 10);
      expect(steps).toBeGreaterThanOrEqual(599);
      expect(steps).toBeLessThanOrEqual(600);
    }
  });

  it('spreads the steps evenly: every other frame at 120 Hz, two per frame at 30 Hz', () => {
    const fast = fakeClock();
    const perFrame120 = Array.from({ length: 8 }, () => fast.clock.tick(1 / 120, fast.step));
    expect(perFrame120.reduce((a, b) => a + b)).toBe(4);
    expect(Math.max(...perFrame120)).toBe(1);

    const slow = fakeClock();
    const perFrame30 = Array.from({ length: 8 }, () => slow.clock.tick(1 / 30, slow.step));
    expect(perFrame30.reduce((a, b) => a + b)).toBe(16);
    expect(Math.max(...perFrame30)).toBe(2);
  });

  it('scales the step rate with speed', () => {
    expect(stepsAt(60, 10, 4)).toBeGreaterThanOrEqual(2399);
    expect(stepsAt(60, 10, 4)).toBeLessThanOrEqual(2400);
    expect(stepsAt(120, 10, 0.5)).toBeGreaterThanOrEqual(299);
    expect(stepsAt(120, 10, 0.5)).toBeLessThanOrEqual(300);
  });

  it('exposes the fraction of a step still owed', () => {
    const { clock, step } = fakeClock();
    clock.tick(1 / 120, step); // half a step
    expect(clock.lead).toBeCloseTo(0.5, 12);
    clock.tick(1 / 120, step);
    expect(clock.lead).toBeCloseTo(0, 12);
    clock.tick(1 / 120, step);
    clock.reset();
    expect(clock.lead).toBe(0);
  });

  it('drops the backlog when steps are too slow, instead of spiralling', () => {
    // 20 ms per step cannot keep up with 60 steps per second.
    const { clock, step } = fakeClock(20);
    clock.speed = 8;
    const perFrame: number[] = [];
    for (let frame = 0; frame < 50; frame++) perFrame.push(clock.tick(1 / 60, step));
    // 8 steps are due every frame; the time budget lets one through and the
    // rest is forgotten, so the work per frame does not grow.
    expect(perFrame.every((steps) => steps === 1)).toBe(true);
    expect(clock.lead).toBeLessThan(1);
  });

  it('fits as many steps as the time budget allows', () => {
    const { clock, step } = fakeClock(3); // budget 8 ms → 3 steps of 3 ms
    clock.speed = 100;
    expect(clock.tick(1 / 60, step)).toBe(3);
  });

  it('does not catch up after a long gap', () => {
    const { clock, step } = fakeClock();
    clock.tick(1 / 60, step);
    // The tab was hidden for a minute: at most a tenth of a second is honoured.
    expect(clock.tick(60, step)).toBeLessThanOrEqual(6);
    expect(clock.tick(1 / 60, step)).toBeLessThanOrEqual(1);
  });

  it('caps the steps per frame even with a timer that never advances', () => {
    const { clock, step } = fakeClock(0);
    clock.speed = 1000;
    expect(clock.tick(0.1, step)).toBe(240);
  });

  it('ignores negative elapsed time', () => {
    const { clock, step } = fakeClock();
    expect(clock.tick(-5, step)).toBe(0);
    expect(clock.lead).toBe(0);
  });
});
