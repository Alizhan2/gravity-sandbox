import { describe, expect, it } from 'vitest';
import { BASE_STEPS_PER_SECOND, StepClock } from '../src/physics/clock';

/**
 * Runs a StepClock against a simulated wall clock: every step costs
 * `stepCostMs`, and the thread sleeps for clock.delay between slices, plus
 * `lateness()` for a timer that fires late.
 */
class Rig {
  time = 1000;
  steps = 0;
  stepCostMs = 0;
  readonly clock = new StepClock(() => this.time);

  constructor(
    speed = 1,
    private readonly lateness: () => number = () => 0,
  ) {
    this.clock.setSpeed(speed);
    this.clock.start();
  }

  slice(): number {
    const done = this.clock.run(() => {
      this.steps++;
      this.time += this.stepCostMs;
    });
    return done;
  }

  /** Lets `ms` of wall-clock time pass; calls `after` after every slice. */
  runFor(ms: number, after: () => void = () => {}): void {
    const end = this.time + ms;
    while (this.time < end) {
      this.slice();
      after();
      if (this.clock.delay > 0) this.time += this.clock.delay + this.lateness();
      else if (this.stepCostMs === 0) this.time += 0.01; // a slice is never entirely free
    }
  }
}

describe('StepClock', () => {
  it('takes 60 · speed steps per second, however late the timers fire', () => {
    expect(BASE_STEPS_PER_SECOND).toBe(60);
    for (const speed of [0.125, 1, 16]) {
      for (const late of [0, 1, 7]) {
        let k = 0;
        const rig = new Rig(speed, () => (late * (k++ % 3)) / 2);
        rig.runFor(10_000);
        expect(Math.abs(rig.steps - 600 * speed)).toBeLessThanOrEqual(1 + 0.02 * 60 * speed);
      }
    }
  });

  it('places every state on one straight line in time while the machine keeps up', () => {
    let k = 0;
    const rig = new Rig(1, () => (k++ % 5) * 2);
    rig.stepCostMs = 12; // 72 % busy
    rig.runFor(5000, () => {
      expect(rig.clock.rate).toBe(60);
      // Step number s belongs to 1000 + s · 16.67 ms, whenever it was computed.
      expect(rig.clock.dueAt).toBeCloseTo(1000 + (rig.steps * 1000) / 60, 6);
    });
  });

  it('reports the pace it achieves when steps are too slow, and does not pile up debt', () => {
    const rig = new Rig();
    rig.stepCostMs = 40; // 25 steps per second at most
    rig.runFor(3000);
    const before = rig.steps;
    rig.runFor(2000, () => {
      expect(rig.clock.rate).toBeGreaterThan(24);
      expect(rig.clock.rate).toBeLessThan(26);
      // The display runs a constant three steps ahead.
      expect(((rig.time - rig.clock.dueAt) * rig.clock.rate) / 1000).toBeCloseTo(3, 6);
      expect(rig.clock.delay).toBe(0); // flat out
    });
    expect(rig.steps - before).toBe(50);

    // Fast again: at most the bounded debt is caught up, no burst.
    rig.stepCostMs = 0;
    const steps = rig.steps;
    rig.runFor(1000);
    expect(rig.steps - steps).toBeLessThanOrEqual(60 + 5);
    expect(rig.clock.rate).toBe(60);
  });

  it('bounds the length of a slice, so that commands are looked at in between', () => {
    const rig = new Rig(16);
    rig.stepCostMs = 3;
    rig.time += 100;
    expect(rig.slice()).toBe(3); // 8 ms budget
    rig.stepCostMs = 50;
    expect(rig.slice()).toBe(1); // one step is the minimum
  });

  it('does not catch up after a long gap, nor for the time before start()', () => {
    const rig = new Rig();
    rig.time += 60_000;
    expect(rig.slice()).toBeLessThanOrEqual(6);
    rig.time += 60_000;
    rig.clock.start();
    expect(rig.slice()).toBe(0);
  });

  it('keeps the time already passed at the old rate when the speed changes', () => {
    const rig = new Rig(1);
    rig.time += 10; // 0.6 steps
    rig.clock.setSpeed(16);
    expect(rig.clock.delay).toBe(1); // 0.4 steps at 960 per second
    rig.clock.setSpeed(0.125);
    expect(rig.clock.delay).toBeGreaterThan(50);
  });

  it('adds up the time spent stepping', () => {
    const rig = new Rig();
    rig.stepCostMs = 5;
    rig.runFor(1000);
    expect(rig.clock.busyMs).toBeCloseTo(5 * rig.steps, 6);
  });
});
