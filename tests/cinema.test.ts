import { describe, expect, it } from 'vitest';
import { Kerr, type Vec3, type Vec4 } from '../src/cinema/kerr';
import { Observer } from '../src/cinema/observer';
import { blackBody, blackBodyTable } from '../src/cinema/planck';

const M = 0.5;

/** Follows light with the momentum k (lower indices) backwards in time until it is far away or at the horizon. */
function trace(hole: Kerr, from: Vec3, k: Vec4): { captured: boolean; direction: Vec3; at: Vec3; p: Vec3 } {
  let state = { at: from, p: [k[1], k[2], k[3]] as Vec3 };
  const E = -k[0];
  let r = hole.radius(from);
  for (let i = 0; i < 1e5; i++) {
    const { dx } = hole.flow(state.at, state.p, E);
    state = hole.advance(state.at, state.p, E, (-0.02 * r) / Math.hypot(...dx));
    const next = hole.radius(state.at);
    if (next < hole.photonOrbit && next < r) return { captured: true, direction: [0, 0, 0], ...state };
    r = next;
    if (r > 5000) return { captured: false, direction: hole.flow(state.at, state.p, E).dx.map((c) => -c) as Vec3, ...state };
  }
  throw new Error('light did not arrive');
}

/** Light seen by the observer at the angle `alpha` from the direction of the hole, towards +y. */
function seen(observer: Observer, alpha: number): Vec4 {
  const { velocity, right, forward } = observer.frame([0, 1, 0], [0, 0, 1], [-1, 0, 0]);
  return velocity.map((c, i) => c - Math.sin(alpha) * right[i] - Math.cos(alpha) * forward[i]) as Vec4;
}

function invariant(hole: Kerr, at: Vec3, p: Vec3, E: number): number {
  const { f, l } = hole.field(at);
  const q = E + l[0] * p[0] + l[1] * p[1] + l[2] * p[2];
  return -E * E + p[0] ** 2 + p[1] ** 2 + p[2] ** 2 - f * q * q;
}

describe('Kerr spacetime', () => {
  it('has the known horizons and stable orbits', () => {
    const still = new Kerr(0);
    expect([still.horizon, still.innerHorizon]).toEqual([1, 0]);
    expect(still.isco).toBeCloseTo(3, 12);
    expect(still.photonOrbit).toBeCloseTo(1.5, 12);
    // Bardeen, Press & Teukolsky: 2.3209 M at a = 0.9 M; 1.2370 M at 0.998 M.
    expect(new Kerr(0.9).isco / M).toBeCloseTo(2.3209, 3);
    expect(new Kerr(0.998).isco / M).toBeCloseTo(1.237, 3);
  });

  it('has equations of motion that follow from the Hamiltonian', () => {
    const hole = new Kerr(0.9);
    const at: Vec3 = [1.3, -0.7, 0.9];
    const p: Vec3 = [0.4, 0.2, -0.6];
    const { dx, dp } = hole.flow(at, p, 1.1);
    for (let i = 0; i < 3; i++) {
      const slope = (which: 'x' | 'p'): number => {
        const value = (h: number): number => {
          const [a, b] = [[...at], [...p]] as [Vec3, Vec3];
          (which === 'x' ? a : b)[i] += h;
          return 0.5 * invariant(hole, a, b, 1.1);
        };
        return (value(1e-5) - value(-1e-5)) / 2e-5;
      };
      expect(dx[i]).toBeCloseTo(slope('p'), 8);
      expect(dp[i]).toBeCloseTo(-slope('x'), 8);
    }
  });

  it.each([0, 0.5, 0.95])('keeps light on null geodesics and conserves its angular momentum, spin %f', (spin) => {
    const hole = new Kerr(spin);
    const observer = new Observer(hole, [9, 0, 2]);
    for (const alpha of [0.35, 0.6, -0.4]) {
      const k = seen(observer, alpha);
      expect(invariant(hole, observer.position, [k[1], k[2], k[3]], -k[0])).toBeCloseTo(0, 12);
      const end = trace(hole, observer.position, k);
      const lz = (x: Vec3, p: Vec3): number => x[0] * p[1] - x[1] * p[0];
      expect(lz(end.at, end.p)).toBeCloseTo(lz(observer.position, [k[1], k[2], k[3]]), 4);
    }
  });

  it('shows a shadow of the size given by Synge (1966) without rotation', () => {
    const hole = new Kerr(0);
    for (const r of [3, 10, 30]) {
      const observer = new Observer(hole, [r, 0, 0]);
      const edge = Math.asin((1.5 * Math.sqrt(3) * Math.sqrt(1 - 1 / r)) / r);
      expect(trace(hole, observer.position, seen(observer, 0.995 * edge)).captured).toBe(true);
      expect(trace(hole, observer.position, seen(observer, 1.005 * edge)).captured).toBe(false);
    }
  });

  it.each([0.5, 0.9, 0.99])('shows a lopsided shadow with rotation: spin %f', (spin) => {
    // Critical impact parameters L/E in the equatorial plane, with and against the rotation.
    const hole = new Kerr(spin);
    const withIt = -hole.a + 6 * M * Math.cos(Math.acos(-spin) / 3);
    const against = -(hole.a + 6 * M * Math.cos(Math.acos(spin) / 3));
    const observer = new Observer(hole, [400, 0, 0]);
    for (const critical of [withIt, against]) {
      // Look for the edge of the shadow on this side.
      let [dark, bright] = [0, (-1.5 * critical) / 400];
      for (let i = 0; i < 18; i++) {
        const middle = 0.5 * (dark + bright);
        if (trace(hole, observer.position, seen(observer, middle)).captured) dark = middle;
        else bright = middle;
      }
      const k = seen(observer, dark);
      expect((400 * k[2]) / -k[0] / critical).toBeCloseTo(1, 2);
    }
  });

  it('bends light by 2 r_s / b far away', () => {
    const hole = new Kerr(0);
    const observer = new Observer(hole, [4999, 0, 0]);
    const b = 200;
    const k = seen(observer, Math.asin(b / 4999));
    const { direction } = trace(hole, observer.position, k);
    const start = hole.flow(observer.position, [k[1], k[2], k[3]], -k[0]).dx;
    const angle = (v: Vec3): number => Math.atan2(v[1], v[0]);
    const bend = Math.abs(angle(direction) - angle(start.map((c) => -c) as Vec3));
    expect(Math.min(bend, 2 * Math.PI - bend) / (2 / b)).toBeCloseTo(1, 1);
  });
});

describe('observer', () => {
  it('takes (π/2) r₀^(3/2) to fall from rest to the centre without rotation', () => {
    const observer = new Observer(new Kerr(0), [8, 0, 0]);
    expect(observer.timeUntil(1e-3) / ((Math.PI / 2) * 8 ** 1.5)).toBeCloseTo(1, 2);
  });

  it('reaches the speed of light at the edge of the ergosphere and falls on through the horizon', () => {
    const hole = new Kerr(0.9);
    const observer = new Observer(hole, [5, 0, 1]);
    expect(observer.speed).toBeCloseTo(0, 6);
    let last = 0;
    while (observer.r > 1.02 * hole.innerHorizon) {
      last = observer.speed ?? last;
      observer.fall(2e-4 + 2e-3 * observer.r);
      expect(Number.isFinite(observer.r)).toBe(true);
    }
    expect(last).toBeGreaterThan(0.98);
    // Dragged along by the rotation of the hole.
    expect(observer.timeDilation).toBeNull();
  });

  it('measures a frame of perpendicular unit vectors, at rest and inside the horizon', () => {
    const hole = new Kerr(0.8);
    const observer = new Observer(hole, [4, 1, 2]);
    const check = (): void => {
      const { velocity, right, up, forward } = observer.frame([0, 1, 0], [0, 0, 1], [-1, 0, 0]);
      // Any direction gives light: k = u − s is null exactly if the frame is orthonormal.
      for (const s of [[1, 0, 0], [0, 1, 0], [0, 0, -1], [0.6, 0.48, 0.64], [-0.6, 0.8, 0]]) {
        const k = velocity.map((c, i) => c - s[0] * right[i] - s[1] * up[i] - s[2] * forward[i]);
        expect(invariant(hole, observer.position, [k[1], k[2], k[3]], -k[0])).toBeCloseTo(0, 8);
      }
    };
    check();
    while (observer.r > 0.9 * hole.horizon) observer.fall(1e-3);
    check();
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
