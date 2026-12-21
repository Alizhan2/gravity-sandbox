import { StepClock } from './physics/clock';
import { Simulation } from './physics/simulation';
import { BODY_COUNT, PRESETS } from './presets';
import { Canvas2DRenderer } from './render/canvas2d';
import { Session, STAR_MASS } from './session';
import { CameraControls } from './ui/cameraControls';
import type { ControlGroup, ControlSpec } from './ui/controls';
import { EnergyGraph } from './ui/energyGraph';
import { FpsMeter, RateMeter } from './ui/fps';
import { installHotkeys } from './ui/hotkeys';
import { Panel } from './ui/panel';
import { StarPlacer } from './ui/placement';

/**
 * Shortest wall-clock interval between points of the energy-error graph, in
 * milliseconds. Just under two 60 Hz frames (or four 120 Hz ones), so both
 * displays give 30 points per second.
 */
const ENERGY_SAMPLE_MS = 30;

/** Range of the speed slider, in multiples of the base 60 steps per second. */
const SPEED = { min: 0.125, max: 16 } as const;

declare global {
  interface Window {
    /** Development-only handle for poking at the simulation from the console. */
    __sandbox?: {
      sim: Simulation;
      clock: StepClock;
      renderer: Canvas2DRenderer;
      session: Session;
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
  const energyGraph = new EnergyGraph();
  const session = new Session(sim, clock, renderer.camera, () => renderer.reset());

  const simulationControls: ControlGroup = {
    title: 'Simulation',
    columns: 3,
    controls: [
      {
        kind: 'button',
        id: 'ctl-pause',
        hint: 'Pause or resume time (Space)',
        label: () => (session.paused ? 'Resume' : 'Pause'),
        pressed: () => session.paused,
        onClick: () => session.togglePause(),
      },
      {
        kind: 'button',
        id: 'ctl-step',
        hint: 'Advance exactly one time step dt (while paused)',
        label: () => 'Step',
        onClick: () => session.stepOnce(),
        enabled: () => session.paused,
      },
      {
        kind: 'button',
        id: 'ctl-reset',
        key: 'R',
        hint: 'Start the current scene over from the same initial conditions (R)',
        label: () => 'Reset',
        onClick: () => session.reset(),
      },
      {
        kind: 'slider',
        id: 'ctl-speed',
        label: 'Speed',
        hint: 'Simulation speed: a multiple of 60 integrator steps per second.',
        min: SPEED.min,
        max: SPEED.max,
        scale: 'log',
        // Ten positions per doubling, so that 1× is one of them.
        positions: 70,
        suffix: '×',
        get: () => clock.speed,
        set: (speed) => {
          clock.speed = speed;
        },
      },
    ],
  };

  const presetControls: ControlGroup = {
    title: 'Presets',
    columns: 2,
    controls: [
      ...PRESETS.map(
        (preset, index): ControlSpec => ({
          kind: 'button',
          id: `preset-${preset.id}`,
          key: String(index + 1),
          hint: `${preset.hint} Press again for a new random draw.`,
          label: () => preset.name,
          pressed: () => session.preset === preset,
          onClick: () => session.loadPreset(preset),
        }),
      ),
      {
        kind: 'slider',
        id: 'ctl-bodies',
        label: 'Bodies N',
        hint: 'Number of bodies in the Plummer cluster and the galaxy collision; applied at once to those scenes.',
        min: BODY_COUNT.min,
        max: BODY_COUNT.max,
        step: BODY_COUNT.step,
        scale: 'linear',
        get: () => session.bodyCount,
        set: (n) => session.setBodyCount(n),
      },
    ],
  };

  const parameterControls: ControlGroup = {
    title: 'Parameters',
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
        kind: 'slider',
        id: 'ctl-mass',
        label: 'New star mass',
        hint: 'Mass of the stars you place with the mouse.',
        min: STAR_MASS.min,
        max: STAR_MASS.max,
        scale: 'log',
        get: () => session.starMass,
        set: (mass) => {
          session.starMass = mass;
        },
      },
    ],
  };

  const optionControls: ControlGroup = {
    title: 'Options',
    controls: [
      {
        kind: 'toggle',
        id: 'ctl-trails',
        label: 'Trails',
        hint: 'Leave a fading trail behind every star.',
        get: () => renderer.trails,
        set: (on) => {
          renderer.trails = on;
        },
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
        visible: () => sim.mergeEnabled,
      },
      {
        kind: 'toggle',
        id: 'ctl-color',
        label: 'Color by speed',
        hint: 'Colour every star by its speed, like stellar temperature: red for the slowest, through white, to blue for the fastest.',
        get: () => renderer.colorBySpeed,
        set: (on) => {
          renderer.colorBySpeed = on;
        },
      },
      {
        kind: 'toggle',
        id: 'ctl-energy-graph',
        label: 'Energy graph',
        hint: 'Show the relative energy error over time.',
        get: () => energyGraph.visible,
        set: (on) => {
          energyGraph.visible = on;
        },
      },
    ],
  };

  const cameraControlsGroup: ControlGroup = {
    title: 'Camera',
    controls: [
      {
        kind: 'button',
        id: 'ctl-center',
        key: 'C',
        hint: 'Frame all the bodies: their centre of mass and the circle that holds most of them (C)',
        label: () => 'Center',
        onClick: () => session.center(),
      },
    ],
  };

  const panel = new Panel(
    uiRoot,
    [simulationControls, presetControls, parameterControls, optionControls, cameraControlsGroup],
    energyGraph,
  );

  const cameraControls = new CameraControls(canvas, renderer.camera);
  const placer = new StarPlacer(
    canvas,
    renderer.camera,
    (x, y, vx, vy, m) => sim.addBody(x, y, vx, vy, m),
    () => session.starMass,
    (event) => cameraControls.claims(event),
  );
  installHotkeys(
    {
      togglePause: () => {
        session.togglePause();
        panel.sync();
      },
      reset: () => {
        session.reset();
        panel.sync();
      },
      center: () => session.center(),
      loadPreset: (index) => {
        const preset = PRESETS[index];
        if (!preset) return;
        session.loadPreset(preset);
        panel.sync();
      },
    },
    cameraControls,
  );

  session.loadPreset(session.preset);
  panel.sync();

  if (import.meta.env.DEV) {
    window.__sandbox = {
      sim,
      clock,
      renderer,
      session,
      loadPreset: (id, seed) => {
        const preset = PRESETS.find((candidate) => candidate.id === id);
        if (!preset) throw new RangeError(`No preset with id "${id}"`);
        session.loadPreset(preset, seed);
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
    const steps = session.idle ? 0 : clock.tick(elapsed, () => sim.step());
    stepRate.add(steps, now);

    // While time stands still the bodies are drawn where they are, not extrapolated.
    const lead = session.idle ? 0 : clock.lead * sim.dt;
    renderer.render(sim.bodies, { now, time: sim.time + lead, lead }, placer.preview());

    // One graph point per sampling interval, and only when something happened.
    const changed = sim.stepCount !== energySampledStep || sim.events !== 0;
    if (changed && now - energySampledAt >= ENERGY_SAMPLE_MS) {
      energySampledAt = now;
      energySampledStep = sim.stepCount;
      energyGraph.push(sim.takeSample());
    }

    fpsMeter.tick(now);
    panel.update(now, {
      fps: fpsMeter.fps,
      bodies: sim.bodies.n,
      time: sim.time,
      stepsPerSecond: stepRate.rate,
      targetStepsPerSecond: clock.stepsPerSecond,
      running: !session.idle,
    });
  };

  const fpsMeter = new FpsMeter();
  const stepRate = new RateMeter();
  requestAnimationFrame(frame);
}

start();
