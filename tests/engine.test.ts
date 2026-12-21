import { describe, expect, it } from 'vitest';
import type { BodyView } from '../src/physics/bodies';
import { SimEvent, Simulation } from '../src/physics/simulation';
import { PRESETS } from '../src/presets';
import { PhysicsRig } from './physicsRig';

/** The same scene, stepped synchronously. */
function synchronous(id: string, n: number, seed: number, steps: number): Simulation {
  const scene = PRESETS.find((preset) => preset.id === id)!.build({ n, seed });
  const sim = new Simulation({ dt: scene.dt, eps: scene.eps, mergeEnabled: scene.mergeEnabled }, scene.bodies);
  for (let s = 0; s < steps; s++) sim.step();
  return sim;
}

const contents = ({ n, x, y, vx, vy, m }: BodyView): number[][] =>
  [x, y, vx, vy, m].map((field) => Array.from(field.subarray(0, n)));

describe.each(['shared', 'transfer'] as const)('physics engine and client, %s mode', (mode) => {
  it('follows exactly the synchronous trajectory', () => {
    for (const id of ['plummer', 'solar', 'galaxies', 'figure-eight']) {
      const rig = new PhysicsRig(mode);
      rig.physics.loadPreset(id, 100, 42);
      rig.pass(500);
      rig.physics.receive();
      const { snapshot } = rig.physics;
      expect(snapshot.info.stepCount).toBeGreaterThan(25);
      const sim = synchronous(id, 100, 42, snapshot.info.stepCount);
      expect(snapshot.info.time).toBe(sim.time);
      expect(contents(snapshot)).toEqual(contents(sim.bodies));
    }
    expect.hasAssertions();
  });

  it('takes 60 steps per second and reports the scene’s parameters', () => {
    const rig = new PhysicsRig(mode);
    rig.physics.loadPreset('figure-eight', 100, 1);
    expect(rig.physics.settled).toBe(false);
    rig.pass(1);
    expect(rig.physics.receive()).toBe(true); // the parameters changed
    expect(rig.physics.settled).toBe(true);
    expect(rig.physics.params).toMatchObject({ eps: 0, speed: 16, mergeEnabled: false });
    rig.pass(1000);
    rig.physics.receive();
    expect(Math.abs(rig.physics.snapshot.info.stepCount - 960)).toBeLessThanOrEqual(3);
  });

  it('applies pause and step in order, exactly one dt per step', () => {
    const rig = new PhysicsRig(mode);
    rig.physics.loadPreset('binary', 100, 1);
    rig.pass(100);
    rig.physics.setRunning(false);
    rig.physics.step();
    rig.physics.step();
    rig.settle();
    const { stepCount } = rig.physics.snapshot.info;
    expect(rig.physics.snapshot.info.rate).toBe(0);
    rig.pass(5000);
    rig.physics.step();
    rig.settle();
    expect(rig.physics.snapshot.info.stepCount).toBe(stepCount + 1);
    // No burst on resuming: the pause is not owed.
    rig.physics.setRunning(true);
    rig.pass(10);
    rig.physics.receive();
    expect(rig.physics.snapshot.info.stepCount).toBeLessThanOrEqual(stepCount + 1 + 10);
    // Steps are for the pause only.
    const before = rig.physics.snapshot.info.stepCount;
    rig.physics.step();
    rig.settle();
    expect(rig.physics.snapshot.info.stepCount).toBe(before);
  });

  it('sleeps while paused, suspended or empty', () => {
    const rig = new PhysicsRig(mode);
    rig.physics.loadPreset('plummer', 100, 1);
    rig.pass(100);
    rig.physics.setRunning(false);
    rig.pass(100); // the last energy sample goes out
    const ticks = rig.ticks;
    rig.pass(60_000);
    expect(rig.ticks).toBe(ticks);

    rig.physics.setRunning(true);
    rig.physics.setSuspended(true);
    rig.pass(100);
    rig.physics.receive();
    const { stepCount } = rig.physics.snapshot.info;
    expect(rig.wakeAt).toBe(Number.POSITIVE_INFINITY);
    rig.pass(60_000);
    rig.physics.setSuspended(false);
    rig.pass(100);
    rig.physics.receive();
    expect(rig.physics.snapshot.info.stepCount - stepCount).toBeLessThanOrEqual(6);

    rig.physics.loadPreset('empty', 100, 1);
    rig.pass(100);
    expect(rig.wakeAt).toBe(Number.POSITIVE_INFINITY);
    rig.physics.addBody(0, 0, 0, 0, 1);
    rig.pass(100);
    rig.physics.receive();
    expect(rig.physics.snapshot.info.stepCount).toBeGreaterThan(3);
  });

  it('keeps every star when the store outgrows its buffers', () => {
    const rig = new PhysicsRig(mode, 8);
    rig.physics.loadPreset('empty', 100, 1);
    rig.physics.setRunning(false);
    for (let i = 0; i < 100; i++) {
      rig.physics.addBody(i, -i, 0, 0, 1 + i);
      rig.settle();
      const { snapshot } = rig.physics;
      expect(snapshot.n).toBe(i + 1);
      expect(Array.from(snapshot.m.subarray(0, i + 1))).toEqual(Array.from({ length: i + 1 }, (_, k) => 1 + k));
    }
  });

  it('sends every event and every peak to the energy graph exactly once', () => {
    const rig = new PhysicsRig(mode);
    rig.physics.loadPreset('empty', 100, 1);
    rig.physics.setParams({ mergeEnabled: true });
    rig.physics.addBody(-0.5, 0, 0, 0, 1);
    rig.physics.addBody(0.5, 0, 0, 0, 1);
    rig.pass(200);
    rig.physics.setParams({ eps: 0.2 });
    rig.pass(3); // too early for another sample
    rig.physics.setParams({ dt: 0.004 });
    rig.pass(200);
    rig.physics.setParams({ dt: 0.005 });
    rig.physics.setRunning(false);
    rig.pass(200); // arrives although time stands still
    rig.physics.setRunning(true);
    rig.pass(8000);
    const count = (flag: number): number => rig.samples.filter((sample) => sample.events & flag).length;
    expect(count(SimEvent.Reset)).toBe(1);
    expect(count(SimEvent.BodyAdded)).toBe(1); // both came within one interval
    expect(count(SimEvent.Softening)).toBe(1);
    expect(count(SimEvent.TimeStep)).toBe(2);
    expect(count(SimEvent.Merge)).toBe(1);
    rig.physics.receive();
    expect(rig.physics.snapshot.n).toBe(1);
    const times = rig.samples.map((sample) => sample.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('the peaks sent add up to the largest error of the run', () => {
    const rig = new PhysicsRig(mode);
    rig.physics.loadPreset('plummer', 100, 5);
    rig.physics.setParams({ dt: 0.02 });
    rig.pass(4000);
    rig.physics.setRunning(false);
    rig.pass(100);
    rig.physics.receive();
    const { stepCount } = rig.physics.snapshot.info;
    const sim = synchronous('plummer', 100, 5, 0);
    sim.setDt(0.02);
    let worst = 0;
    for (let s = 0; s < stepCount; s++) {
      sim.step();
      worst = Math.max(worst, sim.ledger.error);
    }
    expect(Math.max(...rig.samples.map((sample) => sample.peak))).toBe(worst);
    expect(rig.samples.at(-1)).toMatchObject({ time: sim.time, energy: sim.ledger.total, error: sim.ledger.error });
  });

  it('skips work that a later command makes pointless, and nothing else', () => {
    const rig = new PhysicsRig(mode);
    rig.physics.loadPreset('plummer', 100, 1);
    rig.physics.addBody(0, 0, 0, 0, 1);
    rig.physics.setParams({ mergeRadius: 0.07 });
    rig.physics.setParams({ dt: 0.05 });
    rig.physics.setRunning(false);
    rig.physics.loadPreset('galaxies', 200, 1);
    rig.physics.setParams({ eps: 0.3 });
    rig.physics.setParams({ eps: 0.2 });
    rig.physics.setParams({ dt: 0.001 });
    rig.physics.step();
    rig.settle();
    expect(rig.physics.settled).toBe(true);
    expect(rig.physics.snapshot.n).toBe(200);
    expect(rig.physics.snapshot.info.stepCount).toBe(1);
    expect(rig.physics.params).toEqual({ dt: 0.001, eps: 0.2, mergeEnabled: false, mergeRadius: 0.07, speed: 1 });
  });

  it('keeps showing what was asked for until the simulation has caught up', () => {
    const rig = new PhysicsRig(mode);
    rig.physics.loadPreset('solar', 100, 1);
    rig.settle();
    rig.physics.setParams({ dt: 0.004 });
    expect(rig.physics.receive()).toBe(false);
    expect(rig.physics.params.dt).toBe(0.004);
    rig.settle();
    expect(rig.physics.params.dt).toBe(0.004);
  });
});

describe('transfer mode', () => {
  it('does not queue snapshots without bound, and delivers the last one', () => {
    const rig = new PhysicsRig('transfer');
    rig.physics.loadPreset('binary', 100, 1);
    rig.pass(10_000); // nobody draws
    rig.physics.setRunning(false);
    rig.pass(100);
    rig.physics.receive();
    expect(rig.physics.settled).toBe(true);
    expect(rig.physics.snapshot.info.stepCount).toBeGreaterThan(9000);
  });
});
