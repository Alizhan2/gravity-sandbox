import { describe, expect, it } from 'vitest';
import { Bodies, FIELDS_PER_BODY } from '../src/physics/bodies';

/** Body i gets recognisable values: field k of body i is 10·i + k. */
function addTagged(bodies: Bodies, i: number): number {
  const t = 10 * i;
  return bodies.add(t, t + 1, t + 2, t + 3, t + 6);
}

function row(bodies: Bodies, i: number): number[] {
  return [bodies.x[i], bodies.y[i], bodies.vx[i], bodies.vy[i], bodies.ax[i], bodies.ay[i], bodies.m[i]];
}

const tagged = (i: number): number[] => [10 * i, 10 * i + 1, 10 * i + 2, 10 * i + 3, 0, 0, 10 * i + 6];

describe('Bodies', () => {
  it('keeps all seven fields in one buffer, back to back', () => {
    const bodies = new Bodies(8);
    const fields = [bodies.x, bodies.y, bodies.vx, bodies.vy, bodies.ax, bodies.ay, bodies.m];

    expect(bodies.buffer.byteLength).toBe(8 * FIELDS_PER_BODY * 8);
    fields.forEach((field, k) => {
      expect(field.buffer).toBe(bodies.buffer);
      expect(field.byteOffset).toBe(k * 8 * 8);
      expect(field.length).toBe(8);
    });
  });

  it('adds bodies with zero acceleration and returns their index', () => {
    const bodies = new Bodies(4);
    bodies.ax[0] = 99; // stale data left in the slot must not leak into a new body
    expect(addTagged(bodies, 0)).toBe(0);
    expect(addTagged(bodies, 1)).toBe(1);
    expect(bodies.n).toBe(2);
    expect(row(bodies, 0)).toEqual(tagged(0));
    expect(row(bodies, 1)).toEqual(tagged(1));
  });

  it('removes by swapping the last body into the freed slot', () => {
    const bodies = new Bodies(4);
    for (let i = 0; i < 4; i++) addTagged(bodies, i);

    bodies.remove(1);
    expect(bodies.n).toBe(3);
    expect(row(bodies, 0)).toEqual(tagged(0));
    expect(row(bodies, 1)).toEqual(tagged(3));
    expect(row(bodies, 2)).toEqual(tagged(2));

    bodies.remove(2); // removing the last body moves nothing
    expect(bodies.n).toBe(2);
    expect(row(bodies, 1)).toEqual(tagged(3));

    expect(() => bodies.remove(2)).toThrow(RangeError);
    expect(() => bodies.remove(-1)).toThrow(RangeError);
  });

  it('grows on demand and preserves the bodies', () => {
    const bodies = new Bodies(2);
    const firstBuffer = bodies.buffer;
    for (let i = 0; i < 9; i++) addTagged(bodies, i);

    expect(bodies.n).toBe(9);
    expect(bodies.capacity).toBe(16);
    expect(bodies.buffer).not.toBe(firstBuffer);
    expect(bodies.buffer.byteLength).toBe(Bodies.byteLength(16));
    for (let i = 0; i < 9; i++) expect(row(bodies, i)).toEqual(tagged(i));
  });

  it('clear() empties the store but keeps its capacity', () => {
    const bodies = new Bodies(4);
    addTagged(bodies, 0);
    bodies.clear();
    expect(bodies.n).toBe(0);
    expect(bodies.capacity).toBe(4);
    expect(addTagged(bodies, 5)).toBe(0);
    expect(row(bodies, 0)).toEqual(tagged(5));
  });

  it('wraps an existing buffer without copying, shared or not', () => {
    const source = new Bodies(4);
    addTagged(source, 0);
    addTagged(source, 1);

    const alias = new Bodies(4, source.buffer, source.n);
    expect(alias.n).toBe(2);
    expect(row(alias, 1)).toEqual(tagged(1));
    alias.x[1] = -7;
    expect(source.x[1]).toBe(-7);

    const shared = new Bodies(2, new SharedArrayBuffer(Bodies.byteLength(2)));
    for (let i = 0; i < 3; i++) addTagged(shared, i);
    expect(shared.capacity).toBe(4);
    expect(shared.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(row(shared, 2)).toEqual(tagged(2));
  });

  it('copyFrom() replaces the contents, growing if needed, and stays independent', () => {
    const source = new Bodies(8);
    for (let i = 0; i < 6; i++) addTagged(source, i);
    source.ax[3] = 0.25;

    const target = new Bodies(2);
    addTagged(target, 9);
    target.copyFrom(source);
    expect(target.n).toBe(6);
    expect(target.capacity).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < 6; i++) expect(row(target, i)).toEqual(row(source, i));

    target.x[0] = -1;
    expect(source.x[0]).toBe(0);

    // Copying a smaller scene into a larger store keeps the store and drops the rest.
    const buffer = target.buffer;
    target.copyFrom(new Bodies(1));
    expect(target.n).toBe(0);
    expect(target.buffer).toBe(buffer);
  });

  it('rejects a buffer that is too small or a count that does not fit', () => {
    expect(() => new Bodies(4, new ArrayBuffer(Bodies.byteLength(4) - 8))).toThrow(RangeError);
    expect(() => new Bodies(4, undefined, 5)).toThrow(RangeError);
    expect(() => new Bodies(0)).toThrow(RangeError);
  });
});
