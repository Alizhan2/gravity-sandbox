import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { centerOfMass, totalMass, totalMomentum } from '../src/physics/energy';
import { computeAccelerations, createForcePass } from '../src/physics/forces';
import { leapfrogStep } from '../src/physics/integrator';
import { maxRelativeDrift, mergeCloseBodies, sweptDistance2 } from '../src/physics/merge';
import { mulberry32 } from '../src/presets/random';
import { randomBodies } from './helpers';

function row(bodies: Bodies, i: number): number[] {
  return [bodies.x[i], bodies.y[i], bodies.vx[i], bodies.vy[i], bodies.m[i]];
}

describe('mergeCloseBodies', () => {
  it('merges a close pair into its centre of mass, conserving mass and momentum', () => {
    const bodies = new Bodies(4);
    bodies.add(0, 0, 1, 0, 1);
    bodies.add(0.04, 0, -1, 2, 3); // 0.04 from body 0
    bodies.add(5, 5, 0.5, 0.5, 2); // far from everything

    expect(mergeCloseBodies(bodies, 0.05)).toBe(1);
    expect(bodies.n).toBe(2);
    // m = 4, x = (1·0 + 3·0.04)/4, v = (1·(1,0) + 3·(−1,2))/4
    expect(row(bodies, 0)).toEqual([0.03, 0, -0.5, 1.5, 4]);
    expect(row(bodies, 1)).toEqual([5, 5, 0.5, 0.5, 2]);
  });

  it('leaves bodies alone when no pair is closer than the radius', () => {
    const bodies = new Bodies(2);
    bodies.add(0, 0, 1, 2, 1);
    bodies.add(0.05, 0, 3, 4, 2); // exactly at the radius: not closer
    expect(mergeCloseBodies(bodies, 0.05)).toBe(0);
    expect(bodies.n).toBe(2);
    expect(row(bodies, 0)).toEqual([0, 0, 1, 2, 1]);
    expect(row(bodies, 1)).toEqual([0.05, 0, 3, 4, 2]);
  });

  it('merges a chain A–B–C into one body even though A and C are apart', () => {
    const bodies = new Bodies(4);
    bodies.add(0, 0, 0, 1, 1); // A
    bodies.add(9, 9, 0, 0, 1); // bystander
    bodies.add(0.16, 0, 0, -1, 1); // C: 0.16 from A, 0.08 from B
    bodies.add(0.08, 0, 3, 0, 2); // B
    expect(mergeCloseBodies(bodies, 0.1)).toBe(2);
    expect(bodies.n).toBe(2);
    // The merged body takes the lowest slot of its group; the others keep their order.
    expect(bodies.m[0]).toBe(4);
    expect(bodies.x[0]).toBeCloseTo((0 + 0.16 + 2 * 0.08) / 4, 15);
    expect(bodies.vx[0]).toBeCloseTo(1.5, 15);
    expect(bodies.vy[0]).toBeCloseTo(0, 15);
    expect(row(bodies, 1)).toEqual([9, 9, 0, 0, 1]);
  });

  it('gives the same result whatever the order of the bodies', () => {
    // Clumpy enough for several multi-body groups, with bystanders in between.
    const random = mulberry32(123);
    const source: number[][] = [];
    for (let i = 0; i < 40; i++) {
      source.push([random(), random(), random() - 0.5, random() - 0.5, 0.5 + random()]);
    }
    const build = (order: number[]): Bodies => {
      const bodies = new Bodies(64);
      for (const k of order) {
        const [x, y, vx, vy, m] = source[k];
        bodies.add(x, y, vx, vy, m);
      }
      return bodies;
    };
    const sortedRows = (bodies: Bodies): number[][] =>
      Array.from({ length: bodies.n }, (_, i) => row(bodies, i)).sort((a, b) => a[0] - b[0]);

    const forward = build(source.map((_, i) => i));
    const shuffled = build(source.map((_, i) => (i * 7 + 3) % 40)); // 7 and 40 are coprime: a permutation
    const removed = mergeCloseBodies(forward, 0.12);
    expect(mergeCloseBodies(shuffled, 0.12)).toBe(removed);
    expect(removed).toBeGreaterThan(5);
    expect(forward.n).toBeGreaterThan(5);

    const a = sortedRows(forward);
    const b = sortedRows(shuffled);
    for (let i = 0; i < a.length; i++) {
      for (let k = 0; k < 5; k++) expect(a[i][k]).toBeCloseTo(b[i][k], 12);
    }
  });

  it('conserves total mass, momentum and centre of mass for random bodies', () => {
    const bodies = randomBodies(200, 17);
    const mass = totalMass(bodies);
    const momentum = totalMomentum(bodies);
    const centre = centerOfMass(bodies);

    const removed = mergeCloseBodies(bodies, 0.08);
    expect(removed).toBeGreaterThan(20);
    expect(bodies.n).toBe(200 - removed);

    expect(totalMass(bodies)).toBeCloseTo(mass, 11);
    expect(totalMomentum(bodies).x).toBeCloseTo(momentum.x, 11);
    expect(totalMomentum(bodies).y).toBeCloseTo(momentum.y, 11);
    expect(centerOfMass(bodies).x).toBeCloseTo(centre.x, 13);
    expect(centerOfMass(bodies).y).toBeCloseTo(centre.y, 13);
  });

  it('lets a massive body absorb a massless one, and never merges two massless ones', () => {
    const bodies = new Bodies(4);
    bodies.add(0, 0, 0, 0, 0);
    bodies.add(0.01, 0, 1, 1, 0);
    expect(mergeCloseBodies(bodies, 0.1)).toBe(0);

    bodies.add(0.02, 0, 2, -2, 5);
    expect(mergeCloseBodies(bodies, 0.1)).toBe(2);
    expect(row(bodies, 0)).toEqual([0.02, 0, 2, -2, 5]);
  });
});

describe('sweptDistance2', () => {
  // A pair that ends a unit-time drift at d = (3, 1) after moving with relative velocity w.
  it('is the separation at the end while the pair is still closing in', () => {
    expect(sweptDistance2(3, 1, -2, 0, 1)).toBe(10);
    expect(sweptDistance2(3, 1, 0, 0, 1)).toBe(10); // no relative motion at all
  });

  it('is the closest approach when that happened inside the drift', () => {
    // Moving along +x at speed 5: it passed x = 0 at τ = 0.6, where the separation was (0, 1).
    expect(sweptDistance2(3, 1, 5, 0, 1)).toBeCloseTo(1, 14);
    // Head-on through the origin: the bodies passed through each other.
    expect(sweptDistance2(3, 0, 5, 0, 1)).toBeCloseTo(0, 14);
  });

  it('is the separation at the start when the pair moved apart all along', () => {
    // Speed 2 for one time unit: it started at (1, 1).
    expect(sweptDistance2(3, 1, 2, 0, 1)).toBeCloseTo(2, 14);
  });

  it('agrees with a brute-force scan of the segment', () => {
    const random = mulberry32(7);
    for (let k = 0; k < 200; k++) {
      const [dx, dy, wx, wy] = [random() - 0.5, random() - 0.5, 4 * random() - 2, 4 * random() - 2];
      const dt = 0.1 + random();
      let scanned = Number.POSITIVE_INFINITY;
      for (let s = 0; s <= 2000; s++) {
        const tau = (dt * s) / 2000;
        scanned = Math.min(scanned, (dx - wx * tau) ** 2 + (dy - wy * tau) ** 2);
      }
      const exact = sweptDistance2(dx, dy, wx, wy, dt);
      expect(exact).toBeLessThanOrEqual(scanned + 1e-12);
      expect(exact).toBeGreaterThan(scanned - 1e-5);
    }
  });
});

describe('swept merging', () => {
  /** One leapfrog step, leaving the state the sweep expects: synchronised, with current accelerations. */
  function step(bodies: Bodies, dt: number, eps: number): void {
    const pass = createForcePass();
    computeAccelerations(bodies, eps, pass);
    leapfrogStep(bodies, dt, eps, pass);
  }

  it('merges a pair that passed through each other within one step', () => {
    const build = (): Bodies => {
      const bodies = new Bodies(3);
      bodies.add(-0.5, 0, 10, 0, 1);
      bodies.add(0.5, 0.01, -10, 0, 1); // closing speed 20: they swap sides in a step of 0.1
      bodies.add(0, 5, 0, 0, 1); // bystander
      return bodies;
    };
    const dt = 0.1;

    const sampled = build();
    step(sampled, dt, 0.1);
    expect(sampled.x[0]).toBeGreaterThan(sampled.x[1]); // they have crossed…
    expect(mergeCloseBodies(sampled, 0.05)).toBe(0); // …and the end-of-step test never saw it

    const swept = build();
    step(swept, dt, 0.1);
    const momentum = totalMomentum(swept);
    const centre = centerOfMass(swept);
    expect(mergeCloseBodies(swept, 0.05, dt)).toBe(1);
    expect(swept.n).toBe(2);
    expect(swept.m[0]).toBe(2);
    expect(totalMomentum(swept).x).toBeCloseTo(momentum.x, 13);
    expect(totalMomentum(swept).y).toBeCloseTo(momentum.y, 13);
    expect(centerOfMass(swept).x).toBeCloseTo(centre.x, 13);
    expect(centerOfMass(swept).y).toBeCloseTo(centre.y, 13);
  });

  it('leaves a pair alone whose path stayed outside the radius', () => {
    const bodies = new Bodies(2);
    bodies.add(-0.5, 0, 10, 0, 1e-6);
    bodies.add(0.5, 0.2, -10, 0, 1e-6); // passes 0.2 away: outside a radius of 0.05
    step(bodies, 0.1, 0.1);
    expect(mergeCloseBodies(bodies, 0.05, 0.1)).toBe(0);
    expect(bodies.n).toBe(2);
  });

  it('finds exactly the pairs whose straight paths came within the radius', () => {
    // Heavy bodies and a long step: the kicks dominate the velocities, so the
    // drift velocity recovered from the end state really is put to the test.
    const [dt, radius] = [0.02, 0.04];
    const random = mulberry32(11);
    const bodies = new Bodies(40);
    for (let i = 0; i < 40; i++) bodies.add(random(), random(), random() - 0.5, random() - 0.5, 2 + 6 * random());
    const start = new Bodies(bodies.capacity, bodies.buffer.slice(0), bodies.n);
    step(bodies, dt, 0.05);

    // Reference: the paths taken from the recorded start and end positions.
    const group = Array.from({ length: bodies.n }, (_, i) => i);
    let touching = 0;
    let touchingAtEnd = 0;
    for (let i = 0; i < bodies.n; i++) {
      for (let j = i + 1; j < bodies.n; j++) {
        const dx = bodies.x[j] - bodies.x[i];
        const dy = bodies.y[j] - bodies.y[i];
        const wx = (dx - (start.x[j] - start.x[i])) / dt;
        const wy = (dy - (start.y[j] - start.y[i])) / dt;
        if (dx * dx + dy * dy < radius * radius) touchingAtEnd++;
        if (sweptDistance2(dx, dy, wx, wy, dt) >= radius * radius) continue;
        touching++;
        const [from, to] = [group[j], group[i]];
        for (let k = 0; k < group.length; k++) if (group[k] === from) group[k] = to;
      }
    }
    expect(touching).toBeGreaterThan(touchingAtEnd + 3); // most contacts happen between samples

    const removed = mergeCloseBodies(bodies, radius, dt);
    expect(bodies.n).toBe(new Set(group).size);
    expect(removed).toBe(40 - bodies.n);
  });

  it('bounds the relative motion of any pair during the step', () => {
    const largestMove = (bodies: Bodies, dt: number, eps: number): number => {
      const before = new Bodies(bodies.capacity, bodies.buffer.slice(0), bodies.n);
      step(bodies, dt, eps);
      let largest = 0;
      for (let i = 0; i < bodies.n; i++) {
        for (let j = i + 1; j < bodies.n; j++) {
          const moved = Math.hypot(
            bodies.x[j] - bodies.x[i] - (before.x[j] - before.x[i]),
            bodies.y[j] - bodies.y[i] - (before.y[j] - before.y[i]),
          );
          largest = Math.max(largest, moved);
        }
      }
      return largest;
    };

    const cloud = randomBodies(30, 3);
    const moved = largestMove(cloud, 0.02, 0.05);
    const bound = maxRelativeDrift(cloud, 0.02);
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThanOrEqual(bound);
    expect(bound).toBeLessThan(4 * moved); // a bound, but not a useless one

    // Two heavy bodies released from rest that swap sides within the step: the
    // closing kick cancels the opening one, so they END nearly at rest. The
    // bound must come from the drift velocity, not from the final one.
    // a = m·d / (d² + ε²)^(3/2) = 500 at m = 10·√2, so a·dt/2 · dt = d = 0.1.
    const pair = new Bodies(2);
    pair.add(-0.05, 0, 0, 0, 10 * Math.SQRT2);
    pair.add(0.05, 0, 0, 0, 10 * Math.SQRT2);
    const swapped = largestMove(pair, 0.02, 0.1);
    expect(pair.x[0]).toBeGreaterThan(0);
    expect(Math.abs(pair.vx[0]) * 0.02).toBeLessThan(0.25 * swapped);
    expect(swapped).toBeLessThanOrEqual(maxRelativeDrift(pair, 0.02));
  });
});
