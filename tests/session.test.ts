import { describe, expect, it, vi } from 'vitest';
import type { Backend } from '../src/backend';
import { BODY_COUNT, PRESETS } from '../src/presets';
import { Camera } from '../src/render/camera';
import { Session } from '../src/session';
import { PhysicsRig } from './physicsRig';

function setup() {
  const rig = new PhysicsRig('shared');
  const { physics } = rig;
  const camera = new Camera();
  camera.setViewport(1000, 800);
  const onShown = vi.fn();
  const session = new Session({ id: 'cpu', physics, bodyCount: BODY_COUNT }, camera, onShown);
  const preset = (id: string) => PRESETS.find((p) => p.id === id)!;
  /** The worker does its work, then a frame begins. */
  const frame = (): boolean => {
    rig.pass(0);
    return session.update();
  };
  const xs = (): number[] => Array.from(physics.snapshot.x.subarray(0, physics.snapshot.n));
  return { rig, physics, camera, session, onShown, preset, frame, xs };
}

describe('Session', () => {
  it('moves the camera in the frame the new scene arrives in, not before', () => {
    const { physics, camera, session, preset, onShown, frame } = setup();
    const zoom = camera.zoom;
    session.loadPreset(preset('figure-eight'), 1);
    expect(session.preset.id).toBe('figure-eight');
    session.update(); // nothing has arrived yet
    expect(camera.zoom).toBe(zoom);
    expect(onShown).not.toHaveBeenCalled();

    expect(frame()).toBe(true); // the parameters came with it
    expect(physics.snapshot.n).toBe(3);
    expect(physics.params.eps).toBe(0);
    expect(physics.params.speed).toBe(16);
    expect(camera.zoom).toBeGreaterThan(100);
    expect(camera.zoom).not.toBe(zoom);
    expect(onShown).toHaveBeenCalledTimes(1);
    frame();
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it('reset rebuilds the same scene: same preset, seed and N', () => {
    const { physics, session, preset, frame, xs } = setup();
    session.bodyCount = 200;
    session.loadPreset(preset('plummer'), 42);
    session.togglePause();
    frame();
    const initial = xs();
    for (let i = 0; i < 5; i++) session.stepOnce();
    frame();
    expect(xs()).not.toEqual(initial);
    session.reset();
    frame();
    expect(physics.snapshot.info.time).toBe(0);
    expect(xs()).toHaveLength(200);
    expect(xs()).toEqual(initial);
  });

  it('stepOnce advances exactly one dt, and only while paused', () => {
    const { physics, session, preset, frame } = setup();
    session.loadPreset(preset('binary'), 1);
    session.stepOnce();
    frame();
    expect(physics.snapshot.info.stepCount).toBe(0);
    session.togglePause();
    session.stepOnce();
    frame();
    expect(physics.snapshot.info.stepCount).toBe(1);
    expect(physics.snapshot.info.time).toBeCloseTo(physics.params.dt, 15);
  });

  it('a new body count rebuilds only the presets that use it', () => {
    const { physics, session, preset, onShown, frame } = setup();
    session.loadPreset(preset('plummer'), 7);
    session.setBodyCount(300);
    frame();
    expect(physics.snapshot.n).toBe(300);
    session.loadPreset(preset('binary'), 7);
    frame();
    onShown.mockClear();
    session.setBodyCount(500);
    frame();
    expect(physics.snapshot.n).toBe(2);
    expect(onShown).not.toHaveBeenCalled();
    session.loadPreset(preset('plummer'), 7);
    frame();
    expect(physics.snapshot.n).toBe(500);
  });

  it('center frames the bodies, and the empty scene', () => {
    const { camera, session, preset, frame } = setup();
    session.loadPreset(preset('binary'), 1);
    frame();
    camera.cx = 50;
    camera.zoom = 1;
    session.center();
    expect(Math.abs(camera.cx)).toBeLessThan(1e-9);
    expect(camera.zoom).toBeGreaterThan(50);
    session.loadPreset(preset('empty'), 1);
    frame();
    camera.zoom = 1;
    session.center();
    expect(camera.zoom).toBeGreaterThan(50);
  });

  it('switching backends keeps the old picture until the new one has the scene', () => {
    const { rig, physics, camera, session, preset, onShown, frame } = setup();
    session.bodyCount = 400;
    session.loadPreset(preset('plummer'), 7);
    frame();
    const other = new PhysicsRig('shared');
    const cpu = session.backend;
    const gpu: Backend = { id: 'gpu', physics: other.physics, bodyCount: { min: 500, max: 900, step: 100, initial: 600 } };
    onShown.mockClear();
    session.use(gpu);
    expect(session.backend).toBe(gpu);
    expect(session.physics).toBe(other.physics);
    camera.zoom = 1;
    session.update();
    expect(session.shown).toBe(cpu);
    expect(onShown).not.toHaveBeenCalled();
    other.pass(0);
    session.update();
    expect(session.shown).toBe(gpu);
    expect(onShown).toHaveBeenCalledTimes(1);
    expect(camera.zoom).toBeGreaterThan(50);
    // A body count of its own, and the same preset and seed.
    expect(other.physics.snapshot.n).toBe(600);
    expect(session.bodyCount).toBe(600);

    // The old one stands still meanwhile.
    rig.pass(100);
    physics.receive();
    const { stepCount } = physics.snapshot.info;
    rig.pass(1000);
    physics.receive();
    expect(physics.snapshot.info.stepCount).toBe(stepCount);

    session.use(cpu);
    frame();
    expect(session.shown).toBe(cpu);
    expect(physics.snapshot.n).toBe(400);
  });

  it('carries pause and suspension over to the other backend', () => {
    const { session, preset, frame } = setup();
    session.loadPreset(preset('binary'), 1);
    frame();
    session.togglePause();
    const other = new PhysicsRig('shared');
    session.use({ id: 'gpu', physics: other.physics, bodyCount: BODY_COUNT });
    other.pass(500);
    other.physics.receive();
    expect(other.physics.snapshot.info.stepCount).toBe(0);
    session.togglePause();
    session.setSuspended(true);
    other.pass(500);
    other.physics.receive();
    expect(other.physics.snapshot.info.stepCount).toBe(0);
    session.setSuspended(false);
    other.pass(500);
    other.physics.receive();
    expect(other.physics.snapshot.info.stepCount).toBeGreaterThan(100);
  });
});
