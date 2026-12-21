import { describe, expect, it } from 'vitest';
import { DisplayClock } from '../src/render/displayClock';
import { PhysicsRig } from './physicsRig';

describe('DisplayClock', () => {
  it.each([60, 90, 120])('shows evenly spaced moments at %i Hz, whenever the steps were computed', (hz) => {
    for (const preset of ['plummer', 'figure-eight']) {
      const rig = new PhysicsRig('shared');
      const display = new DisplayClock();
      rig.physics.loadPreset(preset, 100, 1);
      rig.pass(200);
      const times: number[] = [];
      for (let frame = 0; frame < 2 * hz; frame++) {
        rig.pass(1000 / hz);
        rig.physics.receive();
        const { info } = rig.physics.snapshot;
        // The frame is stamped a little before the snapshot is picked up.
        times.push(info.time + display.lead(info, rig.time - 2));
      }
      const { dt, speed } = rig.physics.snapshot.info;
      const expected = (60 * speed * dt) / hz;
      for (let k = 1; k < times.length; k++) expect((times[k] - times[k - 1]) / expected).toBeCloseTo(1, 6);
    }
  });

  it('draws the state itself while time stands still, and never goes back on resuming', () => {
    const rig = new PhysicsRig('shared');
    const display = new DisplayClock();
    rig.physics.loadPreset('plummer', 100, 1);
    rig.pass(200);
    rig.physics.setRunning(false);
    rig.settle();
    const { info } = rig.physics.snapshot;
    expect(display.lead(info, rig.time)).toBe(0);
    rig.physics.setRunning(true);
    rig.settle();
    expect(display.lead(rig.physics.snapshot.info, rig.time - 5)).toBeGreaterThanOrEqual(0);
  });

  it('waits instead of running away when no new state comes', () => {
    const rig = new PhysicsRig('shared');
    const display = new DisplayClock();
    rig.physics.loadPreset('plummer', 100, 1);
    rig.settle();
    const { info } = rig.physics.snapshot;
    expect(display.lead(info, rig.time + 10_000)).toBeCloseTo(6 * info.dt, 6); // 100 ms at 60 steps per second
    // An older estimate that was too optimistic is held, not taken back.
    expect(display.lead(info, rig.time + 10)).toBeCloseTo(6 * info.dt, 6);
  });
});
