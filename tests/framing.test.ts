import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { framingOf } from '../src/render/framing';

describe('framingOf', () => {
  it('is null for no bodies', () => {
    expect(framingOf(new Bodies(4))).toBeNull();
  });

  it('centres on the centre of mass', () => {
    const bodies = new Bodies(4);
    bodies.add(0, 0, 0, 0, 3);
    bodies.add(4, 0, 0, 0, 1);
    const framing = framingOf(bodies);
    expect(framing?.x).toBeCloseTo(1, 12);
    expect(framing?.y).toBeCloseTo(0, 12);
  });

  it('shows every body of a small system', () => {
    // Nine bodies: the outermost one is still inside the radius.
    const bodies = new Bodies(16);
    bodies.add(0, 0, 0, 0, 1000);
    for (let i = 1; i < 9; i++) bodies.add(i, 0, 0, 0, 1e-6);
    const framing = framingOf(bodies);
    expect(framing && framing.radius).toBeGreaterThanOrEqual(8 - 0.01);
  });

  it('is not thrown off by a few far escapers', () => {
    const bodies = new Bodies(256);
    for (let i = 0; i < 200; i++) {
      const angle = i * 2.399963;
      const r = Math.sqrt(i / 200);
      bodies.add(r * Math.cos(angle), r * Math.sin(angle), 0, 0, 1);
    }
    bodies.add(1e4, 1e4, 0, 0, 1);
    bodies.add(-1e4, 3e3, 0, 0, 1);
    const framing = framingOf(bodies);
    expect(Math.hypot(framing?.x ?? 99, framing?.y ?? 99)).toBeLessThan(0.1);
    expect(framing?.radius).toBeGreaterThan(0.8);
    expect(framing?.radius).toBeLessThan(1.3);
  });

  it('never asks for a radius below the minimum', () => {
    const bodies = new Bodies(2);
    bodies.add(5, 5, 0, 0, 1);
    expect(framingOf(bodies)?.radius).toBe(0.5);
  });
});
