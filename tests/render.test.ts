import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { SPEED_BINS, SPEED_COLORS, rampColor, speedBin } from '../src/render/palette';
import { SpeedScale, percentile } from '../src/render/speedScale';
import { coreRadius, flareAlpha, glowProfile, zoomScale } from '../src/render/stars';
import { FADE_SECONDS, FadeSchedule } from '../src/render/trails';

describe('speed colour ramp', () => {
  it('runs from red (slow) to blue (fast) through a warm white', () => {
    const [r0, , b0] = rampColor(0);
    const [r1, , b1] = rampColor(1);
    const mid = rampColor(0.5);
    expect(r0).toBeGreaterThan(200);
    expect(b0).toBeLessThan(100);
    expect(b1).toBeGreaterThan(200);
    expect(r1).toBeLessThan(120);
    expect(Math.min(...mid)).toBeGreaterThan(180);
  });

  it('has one colour per bin, and bins cover [0, 1]', () => {
    expect(SPEED_COLORS).toHaveLength(SPEED_BINS);
    expect(speedBin(0)).toBe(0);
    expect(speedBin(-1)).toBe(0);
    expect(speedBin(1)).toBe(SPEED_BINS - 1);
    expect(speedBin(0.5)).toBe(SPEED_BINS / 2);
  });
});

describe('percentile', () => {
  it('matches the sorted definition, with interpolation', () => {
    let seed = 7;
    const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const n of [1, 2, 3, 10, 101, 3000]) {
      const values = Float64Array.from({ length: n }, () => random());
      const sorted = Float64Array.from(values).sort();
      for (const p of [0, 0.05, 0.5, 0.95, 1]) {
        const rank = p * (n - 1);
        const k = Math.floor(rank);
        const expected = k + 1 < n ? sorted[k] + (rank - k) * (sorted[k + 1] - sorted[k]) : sorted[k];
        expect(percentile(Float64Array.from(values), n, p)).toBeCloseTo(expected, 12);
      }
    }
  });

  it('copes with ties and sorted input', () => {
    const same = new Float64Array(500).fill(2);
    expect(percentile(same, 500, 0.95)).toBe(2);
    const sorted = Float64Array.from({ length: 1000 }, (_, i) => i);
    expect(percentile(sorted, 1000, 0.5)).toBeCloseTo(499.5, 12);
  });
});

describe('SpeedScale', () => {
  const withSpeeds = (speeds: number[]): Bodies => {
    const bodies = new Bodies(speeds.length);
    for (const v of speeds) bodies.add(0, 0, v, 0, 1);
    return bodies;
  };

  it('spreads the 5th–95th percentile over the whole ramp', () => {
    const scale = new SpeedScale();
    const speeds = Array.from({ length: 101 }, (_, i) => i / 100);
    scale.update(withSpeeds(speeds), 0);
    expect(scale.position(0.05)).toBeCloseTo(0, 6);
    expect(scale.position(0.95)).toBeCloseTo(1, 6);
    expect(scale.position(0.5)).toBeCloseTo(0.5, 6);
    expect(scale.position(10)).toBe(1);
  });

  it('keeps nearly equal speeds in the middle instead of blowing them up', () => {
    const scale = new SpeedScale();
    scale.update(withSpeeds([1, 1.01]), 0);
    expect(scale.position(1)).toBeGreaterThan(0.4);
    expect(scale.position(1.01)).toBeLessThan(0.6);
  });

  it('follows a change with a time constant in seconds, not in frames', () => {
    const at = (hz: number): number => {
      const scale = new SpeedScale();
      scale.update(withSpeeds([0, 1]), 0);
      const faster = withSpeeds([0, 2]);
      for (let i = 0; i < hz; i++) scale.update(faster, 1 / hz);
      return scale.high;
    };
    expect(at(60)).toBeCloseTo(at(120), 10);
    expect(at(60)).toBeGreaterThan(1.7);
  });
});

describe('star size', () => {
  it('grows with mass, keeps planets visible and the sun small', () => {
    expect(coreRadius(1e-6)).toBeGreaterThanOrEqual(0.9);
    expect(coreRadius(1e-4)).toBeGreaterThan(coreRadius(1e-6));
    expect(coreRadius(1)).toBeGreaterThan(coreRadius(1e-3));
    expect(coreRadius(100)).toBeGreaterThan(coreRadius(1));
    expect(coreRadius(1e6)).toBeLessThanOrEqual(4.2);
    expect(coreRadius(0)).toBeGreaterThan(0);
  });

  it('only heavy stars get the wide glow, growing with mass', () => {
    expect(flareAlpha(1e-3)).toBe(0);
    expect(flareAlpha(0.01)).toBe(0);
    expect(flareAlpha(1)).toBeGreaterThan(flareAlpha(0.1));
    expect(flareAlpha(1e6)).toBeLessThanOrEqual(0.45);
  });

  it('responds mildly to zoom, within limits', () => {
    expect(zoomScale(200, 200)).toBe(1);
    expect(zoomScale(3200, 200)).toBeCloseTo(2, 12);
    expect(zoomScale(1e6, 200)).toBe(2);
    expect(zoomScale(1, 200)).toBe(0.6);
  });

  it('glow is brightest in the middle and exactly zero at the sprite edge', () => {
    expect(glowProfile(0)).toBeGreaterThan(1);
    expect(glowProfile(0.3)).toBeLessThan(glowProfile(0.1));
    expect(glowProfile(0.99)).toBeLessThan(1e-4);
    expect(glowProfile(1)).toBe(0);
  });
});

/**
 * The trail layer's arithmetic on one 8-bit channel, as the canvas does it:
 * a translucent fill rounds to the nearest level, the subtraction is exact.
 */
function fadeChannel(
  start: number,
  background: number,
  hz: number,
  seconds: number,
  round: (v: number) => number = Math.round,
): number[] {
  const schedule = new FadeSchedule();
  let x = start;
  const history = [x];
  for (let frame = 0; frame < seconds * hz; frame++) {
    schedule.advance(1 / hz);
    if (schedule.fade === 0 && schedule.subtract === 0) {
      history.push(x);
      continue;
    }
    if (schedule.fade > 0) x = round(x * (1 - schedule.fade) + background * schedule.fade);
    // 'lighten' with b + d, then 'difference' with d.
    x = Math.abs(Math.max(x, background + schedule.subtract) - schedule.subtract);
    history.push(x);
  }
  return history;
}

describe('trail fade', () => {
  it('returns exactly to the background, at 60 and at 120 Hz', () => {
    for (const hz of [60, 120]) {
      for (const background of [0, 10]) {
        const history = fadeChannel(255, background, hz, 6);
        expect(history[history.length - 1]).toBe(background);
      }
    }
  });

  it('never leaves the background, even when a fill rounds below it', () => {
    // Chrome's 8-bit blending can round down: a fill of b over b comes out b − 1.
    const truncating = (v: number): number => Math.floor(v - 0.5);
    for (const hz of [60, 120]) {
      const history = fadeChannel(200, 10, hz, 6, truncating);
      expect(Math.min(...history)).toBe(10);
      expect(history[history.length - 1]).toBe(10);
    }
  });

  it('without the subtraction a translucent fill alone would stick above the background', () => {
    // The pitfall being fixed: at 120 Hz one frame fades by ~1 %, which cannot move a level below ~50.
    const a = 1 - Math.exp(-1 / 120 / FADE_SECONDS);
    let x = 255;
    for (let i = 0; i < 120 * 30; i++) x = Math.round(x * (1 - a));
    expect(x).toBeGreaterThan(20);
  });

  it('fades by wall-clock time: 60 Hz and 120 Hz look the same', () => {
    const slow = fadeChannel(255, 0, 60, 4);
    const fast = fadeChannel(255, 0, 120, 4);
    for (let t = 0; t <= 4; t += 0.25) {
      expect(Math.abs(slow[Math.round(t * 60)] - fast[Math.round(t * 120)])).toBeLessThanOrEqual(12);
    }
    // About 1/e after one time constant.
    expect(slow[Math.round(FADE_SECONDS * 60)]).toBeGreaterThan(60);
    expect(slow[Math.round(FADE_SECONDS * 60)]).toBeLessThan(110);
  });
});
