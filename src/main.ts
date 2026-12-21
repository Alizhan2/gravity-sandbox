import { StepClock } from './physics/clock';
import { Simulation } from './physics/simulation';
import { BODY_COUNT, INITIAL_PRESET, PRESETS, type Preset } from './presets';
import { Canvas2DRenderer } from './render/canvas2d';
import type { ControlGroup, ControlSpec } from './ui/controls';
import { FpsMeter, RateMeter } from './ui/fps';
import { Panel } from './ui/panel';
import { StarPlacer } from './ui/placement';

/**
 * Shortest wall-clock interval between points of the energy-error graph, in
 * milliseconds. Just under two 60 Hz frames (or four 120 Hz ones), so both
 * displays give 30 points per second.
 */
const ENERGY_SAMPLE_MS = 30;

/** The camera shows a preset's view radius plus this much: nothing touches the edge of the window. */
const VIEW_MARGIN = 1.1;

/** A fresh 32-bit seed, for scenes that should differ from one click to the next. */
function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 32);
}

declare global {
  interface Window {
    /** Development-only handle for poking at the simulation from the console. */
    __sandbox?: {
      sim: Simulation;
      clock: StepClock;
      renderer: Canvas2DRenderer;
      /** Loads the preset with this id; a given seed makes the scene reproducible. */
      loadPreset: (id: string, seed?: number) => void;
    };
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

  // The scene on screen: which preset built it, from which seed, for how many bodies.
  let currentPreset = INITIAL_PRESET;
  let currentSeed = 0;
  let bodyCount: number = BODY_COUNT.initial;

  /** Builds the preset's scene and makes it the simulation: bodies, parameters, clock speed and view. */
  const loadPreset = (preset: Preset, seed: number): void => {
    const scene = preset.build({ n: bodyCount, seed });
    sim.load((bodies) => bodies.copyFrom(scene.bodies), {
      dt: scene.dt,
      eps: scene.eps,
      mergeEnabled: scene.mergeEnabled,
    });
    clock.speed = scene.speed;
    renderer.camera.fit(scene.viewRadius * VIEW_MARGIN);
    currentPreset = preset;
    currentSeed = seed;
  };

  const presetControls: ControlGroup = {
    title: 'Presets',
    columns: 2,
    controls: [
      ...PRESETS.map(
        (preset): ControlSpec => ({
          kind: 'button',
          id: `preset-${preset.id}`,
          hint: preset.hint,
          label: () => preset.name,
          pressed: () => currentPreset === preset,
          // A fresh seed per click: pressing the button again deals a new cluster.
          onClick: () => loadPreset(preset, randomSeed()),
        }),
      ),
      {
        kind: 'slider',
        id: 'ctl-bodies',
        label: 'Bodies N',
        hint: 'Number of bodies in the Plummer cluster and the galaxy collision.',
        min: BODY_COUNT.min,
        max: BODY_COUNT.max,
        step: BODY_COUNT.step,
        scale: 'linear',
        get: () => bodyCount,
        set: (n) => {
          bodyCount = n;
          // Same seed: the scene is redrawn at the new size, not reshuffled, while the slider moves.
          if (currentPreset.usesBodyCount) loadPreset(currentPreset, currentSeed);
        },
      },
    ],
  };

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
        hint: 'Plummer softening length: gravity is weakened at separations below ε. Far left is ε = 0: point masses.',
        min: 1e-3,
        max: 1,
        scale: 'log',
        zeroAtMin: true,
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

  const panel = new Panel(uiRoot, [presetControls, physicsControls]);
  const fpsMeter = new FpsMeter();
  const stepRate = new RateMeter();
  const placer = new StarPlacer(canvas, renderer.camera, (x, y, vx, vy, m) => {
    sim.addBody(x, y, vx, vy, m);
  });

  loadPreset(INITIAL_PRESET, randomSeed());
  panel.sync();

  if (import.meta.env.DEV) {
    window.__sandbox = {
      sim,
      clock,
      renderer,
      loadPreset: (id, seed = randomSeed()) => {
        const preset = PRESETS.find((candidate) => candidate.id === id);
        if (!preset) throw new RangeError(`No preset with id "${id}"`);
        loadPreset(preset, seed);
        panel.sync();
      },
    };
  }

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
