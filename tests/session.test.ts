import { describe, expect, it, vi } from 'vitest';
import { StepClock } from '../src/physics/clock';
import { Simulation } from '../src/physics/simulation';
import { PRESETS } from '../src/presets';
import { Camera } from '../src/render/camera';
import { Session } from '../src/session';

function setup() {
  const sim = new Simulation();
  const clock = new StepClock();
  const camera = new Camera();
  camera.setViewport(1000, 800);
  const onLoaded = vi.fn();
  const session = new Session(sim, clock, camera, onLoaded);
  const preset = (id: string) => PRESETS.find((p) => p.id === id)!;
  return { sim, clock, camera, session, onLoaded, preset };
}

describe('Session', () => {
  it('loading a preset applies its parameters, speed and view, and notifies', () => {
    const { sim, clock, camera, session, preset, onLoaded } = setup();
    session.loadPreset(preset('figure-eight'), 1);
    expect(sim.bodies.n).toBe(3);
    expect(sim.eps).toBe(0);
    expect(clock.speed).toBe(16);
    expect(camera.zoom).toBeGreaterThan(100);
    expect(session.preset.id).toBe('figure-eight');
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it('reset rebuilds the same scene: same preset, seed and N', () => {
    const { sim, session, preset } = setup();
    session.bodyCount = 200;
    session.loadPreset(preset('plummer'), 42);
    const initial = Array.from(sim.bodies.x.slice(0, 200));
    session.paused = true;
    for (let i = 0; i < 5; i++) session.stepOnce();
    expect(Array.from(sim.bodies.x.slice(0, 200))).not.toEqual(initial);
    session.reset();
    expect(sim.time).toBe(0);
    expect(sim.bodies.n).toBe(200);
    expect(Array.from(sim.bodies.x.slice(0, 200))).toEqual(initial);
  });

  it('stepOnce advances exactly one dt, and only while paused', () => {
    const { sim, session, preset } = setup();
    session.loadPreset(preset('binary'), 1);
    session.stepOnce();
    expect(sim.stepCount).toBe(0);
    session.togglePause();
    session.stepOnce();
    expect(sim.stepCount).toBe(1);
    expect(sim.time).toBeCloseTo(sim.dt, 15);
  });

  it('a new body count rebuilds only the presets that use it', () => {
    const { sim, session, preset, onLoaded } = setup();
    session.loadPreset(preset('plummer'), 7);
    session.setBodyCount(300);
    expect(sim.bodies.n).toBe(300);
    session.loadPreset(preset('binary'), 7);
    onLoaded.mockClear();
    session.setBodyCount(500);
    expect(sim.bodies.n).toBe(2);
    expect(onLoaded).not.toHaveBeenCalled();
    session.loadPreset(preset('plummer'), 7);
    expect(sim.bodies.n).toBe(500);
  });

  it('is idle when paused or empty', () => {
    const { session, preset } = setup();
    session.loadPreset(preset('empty'), 1);
    expect(session.idle).toBe(true);
    session.loadPreset(preset('binary'), 1);
    expect(session.idle).toBe(false);
    session.togglePause();
    expect(session.idle).toBe(true);
  });

  it('center frames the bodies, and the empty scene', () => {
    const { sim, camera, session, preset } = setup();
    session.loadPreset(preset('binary'), 1);
    camera.cx = 50;
    camera.zoom = 1;
    session.center();
    expect(Math.abs(camera.cx)).toBeLessThan(1e-9);
    expect(camera.zoom).toBeGreaterThan(50);
    sim.bodies.clear();
    camera.zoom = 1;
    session.center();
    expect(camera.zoom).toBeGreaterThan(50);
  });
});
