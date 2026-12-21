import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { centerOfMass, totalMass, totalMomentum } from '../src/physics/energy';
import { mergeCloseBodies } from '../src/physics/merge';
import { randomBodies, rng } from './helpers';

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
    const random = rng(123);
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
