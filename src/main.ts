import { StepClock } from './physics/clock';
import { Simulation } from './physics/simulation';
import { emptyPreset, type Preset } from './presets';
import { Canvas2DRenderer } from './render/canvas2d';
import type { ControlGroup } from './ui/controls';
import { FpsMeter, RateMeter } from './ui/fps';
import { Panel } from './ui/panel';
import { StarPlacer } from './ui/placement';

/**
 * Shortest wall-clock interval between points of the energy-error graph, in
 * milliseconds. Just under two 60 Hz frames (or four 120 Hz ones), so both
 * displays give 30 points per second.
 */
const ENERGY_SAMPLE_MS = 30;

declare global {
  interface Window {
    /** Development-only handle for poking at the simulation from the console. */
    __sandbox?: { sim: Simulation; clock: StepClock; renderer: Canvas2DRenderer };
  }
}

function start(): void {
  const canvas = document.getElementById('sim');
  const uiRoot = document.getElementById('ui');
  if (!(canvas instanceof HTMLCanvasElement) || !uiRoot) {
    throw new Error('index.html must contain <canvas id="sim"> and <div id="ui">');
  }

  const sim = new Simulation();
  const clock = new StepClock();
  const renderer = new Canvas2DRenderer(canvas);
  let paused = false;

  const physicsControls: ControlGroup = {
    title: 'Physics',
    controls: [
      {
        kind: 'slider',
        id: 'ctl-dt',
        label: 'Time step dt',
        hint: 'Integrator step. The energy error of leapfrog scales as dt²; changing dt restarts its measurement.',
        min: 1e-4,
        max: 1e-1,
        scale: 'log',
        get: () => sim.dt,
        set: (dt) => sim.setDt(dt),
      },
      {
        kind: 'slider',
        id: 'ctl-eps',
        label: 'Softening ε',
        hint: 'Plummer softening length: gravity is weakened at separations below ε.',
        min: 1e-3,
        max: 1,
        scale: 'log',
        get: () => sim.eps,
        set: (eps) => sim.setEps(eps),
      },
      {
        kind: 'toggle',
        id: 'ctl-merge',
        label: 'Merge on contact',
        hint: 'Bodies closer than the merge radius fuse, conserving mass and momentum.',
        get: () => sim.mergeEnabled,
        set: (enabled) => sim.setMergeEnabled(enabled),
      },
      {
        kind: 'slider',
        id: 'ctl-merge-radius',
        label: 'Merge radius',
        hint: 'Separation below which two bodies merge.',
        min: 1e-3,
        max: 1,
        scale: 'log',
        get: () => sim.mergeRadius,
        set: (radius) => sim.setMergeRadius(radius),
        enabled: () => sim.mergeEnabled,
      },
      {
        kind: 'button',
        id: 'ctl-pause',
        label: () => (paused ? 'Resume' : 'Pause'),
        pressed: () => paused,
        onClick: () => {
          paused = !paused;
        },
      },
    ],
  };

  const panel = new Panel(uiRoot, [physicsControls]);
  const fpsMeter = new FpsMeter();
  const stepRate = new RateMeter();
  const placer = new StarPlacer(canvas, renderer.camera, (x, y, vx, vy, m) => {
    sim.addBody(x, y, vx, vy, m);
  });

  const loadPreset = (preset: Preset): void => {
    sim.load((bodies) => preset.apply(bodies));
    panel.sync();
  };
  loadPreset(emptyPreset);

  if (import.meta.env.DEV) window.__sandbox = { sim, clock, renderer };

  let lastFrame = Number.NaN;
  let energySampledAt = Number.NEGATIVE_INFINITY;
  let energySampledStep = -1;

  // requestAnimationFrame does not fire in a hidden tab, so the first frame
  // after coming back would see one huge interval. Restart the frame timer
  // instead: the simulation resumes exactly where it stopped.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lastFrame = Number.NaN;
  });

  const frame = (now: number): void => {
    requestAnimationFrame(frame);

    const elapsed = Number.isNaN(lastFrame) ? 0 : (now - lastFrame) / 1000;
    lastFrame = now;

    // The clock decides how many fixed steps this frame owes; dt never depends on the frame time.
    // Empty space has nothing to integrate: time starts with the first star.
    const idle = paused || sim.bodies.n === 0;
    const steps = idle ? 0 : clock.tick(elapsed, () => sim.step());
    stepRate.add(steps, now);

    renderer.render(sim.bodies, clock.lead * sim.dt, placer.preview());

    // One graph point per sampling interval, and only when something happened.
    const changed = sim.stepCount !== energySampledStep || sim.events !== 0;
    if (changed && now - energySampledAt >= ENERGY_SAMPLE_MS) {
      energySampledAt = now;
      energySampledStep = sim.stepCount;
      panel.energyGraph.push(sim.takeSample());
    }

    fpsMeter.tick(now);
    panel.update(now, {
      fps: fpsMeter.fps,
      bodies: sim.bodies.n,
      time: sim.time,
      stepsPerSecond: stepRate.rate,
    });
  };
  requestAnimationFrame(frame);
}

start();
