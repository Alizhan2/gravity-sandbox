import { describe, expect, it } from 'vitest';
import { Merger, SUN_SECONDS, chirpRate, finalMass, finalSpin, ringing } from '../src/cinema/merger';
import { chirpSound } from '../src/cinema/sound';

// GW150914 as published (Abbott et al. 2016, PRL 116, 061102 and 241102): 36 + 29 suns, redshift 0.09.
const RATIO = 36 / 29;
const SECONDS = 65 * 1.09 * SUN_SECONDS;

describe('merger of two black holes', () => {
  it('agrees with numerical relativity on the final hole of equal masses', () => {
    // Scheel et al. 2009: mass 0.95162, spin 0.68646; frequency of the ringing about 0.527 / M_f.
    expect(finalMass(0.25)).toBeCloseTo(0.9516, 3);
    expect(finalSpin(0.25)).toBeCloseTo(0.6865, 2);
    expect(ringing(1, 0.6865).omega).toBeCloseTo(0.527, 2);
  });

  it('follows the quadrupole formula while the orbit is wide', () => {
    const x = 1e-4;
    expect(chirpRate(x, 0.25) / (3.2 * x ** 5)).toBeCloseTo(1, 3);
  });

  it('reproduces GW150914: energy, final spin, frequency', () => {
    const merger = new Merger(RATIO, 12);
    // Published: 3.0 ± 0.5 suns radiated, spin 0.67, ringing at 251 ± 8 Hz, 35 to about 150 Hz in 0.2 s and 8 cycles.
    expect(65 * (1 - merger.finalMass)).toBeGreaterThan(2.5);
    expect(65 * (1 - merger.finalMass)).toBeLessThan(3.5);
    expect(merger.finalSpin).toBeCloseTo(0.68, 1);
    const hertz = (t: number): number => merger.at(merger.frequency, t) / Math.PI / SECONDS;
    expect(Math.abs(hertz(merger.duration) - 251)).toBeLessThan(10);
    const early = merger.peakTime - 0.2 / SECONDS;
    const wide = new Merger(RATIO, 16);
    const at35 = wide.peakTime - 0.2 / SECONDS;
    expect(wide.at(wide.frequency, at35) / Math.PI / SECONDS).toBeGreaterThan(28);
    expect(wide.at(wide.frequency, at35) / Math.PI / SECONDS).toBeLessThan(42);
    expect(early).toBeLessThan(merger.peakTime);
    const cycles = (wide.at(wide.phase, wide.peakTime) - wide.at(wide.phase, at35)) / Math.PI;
    expect(cycles).toBeGreaterThan(7);
    expect(cycles).toBeLessThan(13);
  });

  it.each([1, 1.24, 3, 6])('is smooth and ends in one hole, mass ratio %f', (ratio) => {
    const merger = new Merger(ratio, 12);
    const { frequency, separation, amplitude } = merger;
    for (let i = 1; i < frequency.length; i++) {
      expect(frequency[i]).toBeGreaterThanOrEqual(frequency[i - 1] * (1 - 1e-12));
      expect(frequency[i] / frequency[i - 1]).toBeLessThan(1.05);
      expect(separation[i]).toBeLessThanOrEqual(separation[i - 1]);
      expect(Math.abs(amplitude[i] - amplitude[i - 1])).toBeLessThan(0.06);
    }
    expect(separation[separation.length - 1]).toBeLessThan(1e-3);
    expect(amplitude[amplitude.length - 1]).toBeLessThan(0.01);
  });

  it('makes a sound with the frequency of the wave', () => {
    const merger = new Merger(1, 12);
    const rate = 8000;
    const samples = chirpSound(merger, { sampleRate: rate, timePerSecond: 80, unitSeconds: SECONDS, pitch: 2 });
    expect(samples.every((s) => Math.abs(s) <= 1)).toBe(true);
    // Upward zero crossings in the first two seconds: twice the frequency of the wave.
    let count = 0;
    for (let i = 1; i < 2 * rate; i++) if (samples[i - 1] < 0 && samples[i] >= 0) count++;
    const hertz = (2 * merger.at(merger.frequency, 80)) / Math.PI / SECONDS;
    expect(count / 2 / hertz).toBeGreaterThan(0.9);
    expect(count / 2 / hertz).toBeLessThan(1.1);
  });
});
