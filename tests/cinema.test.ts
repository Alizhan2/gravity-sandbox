import { describe, expect, it } from 'vitest';
import { fall, hovering, infall, lapse2, localSpeed, timeDilation } from '../src/cinema/observer';
import { blackBody, blackBodyTable } from '../src/cinema/planck';

/** Follows light backwards from the observer with the equation of blackhole.frag, in the plane of the orbit. */
function trace(r: number, energy: number, angle: number): { E: number; turned: number; captured: boolean } {
  const w = infall({ r, energy });
  const [sr, st] = [Math.cos(angle), Math.sin(angle)];
  let [x, y, vx, vy] = [r, 0, w + energy * sr, st];
  const h2 = (x * vy - y * vx) ** 2;
  const E = energy + w * sr;
  for (let i = 0; i < 2e6; i++) {
    const d = Math.hypot(x, y);
    if (d < 1 && x * vx + y * vy < 0) return { E, turned: 0, captured: true };
    if (d > 1e4) return { E, turned: Math.atan2(vy, vx), captured: false };
    const dl = (2e-3 * d) / Math.hypot(vx, vy);
    const k = (-1.5 * h2) / d ** 5;
    vx += 0.5 * dl * k * x;
    vy += 0.5 * dl * k * y;
    x += dl * vx;
    y += dl * vy;
    const n = Math.hypot(x, y);
    const l = (-1.5 * h2) / n ** 5;
    vx += 0.5 * dl * l * x;
    vy += 0.5 * dl * l * y;
  }
  throw new Error('light did not arrive');
}

describe('observer near a black hole', () => {
  it.each([
    [20, hovering(20).energy],
    [3, hovering(12).energy],
    [0.4, hovering(12).energy],
  ])('starts light on null geodesics at r = %f', (r, energy) => {
    const w = infall({ r, energy });
    for (let a = 0; a < 3.1; a += 0.3) {
      const E = energy + w * Math.cos(a);
      const dr = w + energy * Math.cos(a);
      expect(dr * dr).toBeCloseTo(E * E - lapse2(r) * Math.sin(a) ** 2, 12);
    }
  });

  it('sees a shadow with the critical impact parameter (3√3/2) r_s', () => {
    // Hovering at r, the edge of the shadow is at sin α = (3√3/2) √(1 − 1/r) / r (Synge 1966).
    for (const r of [3, 10, 30]) {
      const edge = Math.asin((1.5 * Math.sqrt(3) * Math.sqrt(lapse2(r))) / r);
      const { energy } = hovering(r);
      expect(trace(r, energy, Math.PI - 0.995 * edge).captured).toBe(true);
      expect(trace(r, energy, Math.PI - 1.005 * edge).captured).toBe(false);
    }
  });

  it('bends light by 2 r_s / b far away', () => {
    const r = 1e4 - 1;
    const b = 300;
    const { energy } = hovering(r);
    const angle = Math.PI - Math.asin((b * Math.sqrt(lapse2(r))) / r);
    const straight = Math.PI - Math.asin(b / r);
    const { turned } = trace(r, energy, angle);
    const bend = straight - (turned < 0 ? turned + 2 * Math.PI : turned);
    expect(Math.abs(bend) / (2 / b)).toBeGreaterThan(0.98);
    expect(Math.abs(bend) / (2 / b)).toBeLessThan(1.02);
  });

  it('takes the proper time of a cycloid, (π/2) r₀^(3/2), to fall from rest to the centre', () => {
    const observer = { r: 8, energy: hovering(8).energy };
    let tau = 0;
    for (; observer.r > 1e-3; tau += 1e-3) fall(observer, 1e-3);
    expect(tau / ((Math.PI / 2) * 8 ** 1.5)).toBeCloseTo(1, 2);
  });

  it('crosses the horizon at the speed of light and then has none', () => {
    const { energy } = hovering(10);
    expect(localSpeed({ r: 1 + 1e-9, energy })).toBeCloseTo(1, 6);
    expect(localSpeed({ r: 0.9, energy })).toBeNull();
    expect(timeDilation(4 / 3)).toBeCloseTo(2, 12);
  });
});

describe('black body', () => {
  it('goes from red over white to blue', () => {
    const [r1, , b1] = blackBody(2000);
    const [r2, , b2] = blackBody(6500);
    const [r3, , b3] = blackBody(20_000);
    expect(r1).toBeGreaterThan(5 * b1);
    expect(b2 / r2).toBeGreaterThan(0.85);
    expect(b2 / r2).toBeLessThan(1.15);
    expect(b3).toBeGreaterThan(1.5 * r3);
  });

  it('gets brighter with temperature, throughout the table', () => {
    const table = blackBodyTable(64, 5000);
    for (let i = 1; i < 64; i++) expect(table[4 * i + 3]).toBeGreaterThan(table[4 * i - 1]);
  });
});
