import { WorkerPhysics, createPhysicsWorker } from './physics/client';
import { BASE_STEPS_PER_SECOND } from './physics/clock';
import { BODY_COUNT, PRESETS } from './presets';
import { Canvas2DRenderer } from './render/canvas2d';
import { DisplayClock } from './render/displayClock';
import { Session, STAR_MASS } from './session';
import { CameraControls } from './ui/cameraControls';
import type { ControlGroup, ControlSpec } from './ui/controls';
import { EnergyGraph } from './ui/energyGraph';
import { FpsMeter, StepMeter } from './ui/meters';
import { installHotkeys } from './ui/hotkeys';
import { Panel } from './ui/panel';
import { StarPlacer } from './ui/placement';

/** Range of the speed slider, in multiples of the base 60 steps per second. */
const SPEED = { min: 0.125, max: 16 } as const;

declare global {
  interface Window {
    /** Development-only handle for poking at the simulation from the console. */
    __sandbox?: {
      physics: WorkerPhysics;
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

  const renderer = new Canvas2DRenderer(canvas);
  const energyGraph = new EnergyGraph();
  const physics = new WorkerPhysics(createPhysicsWorker(), {
    onSample: (sample) => energyGraph.push(sample),
  });
  const session = new Session(physics, renderer.camera, () => renderer.reset());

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
        get: () => physics.params.speed,
        set: (speed) => physics.setParams({ speed }),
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
        get: () => physics.params.dt,
        set: (dt) => physics.setParams({ dt }),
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
        get: () => physics.params.eps,
        set: (eps) => physics.setParams({ eps }),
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
        get: () => physics.params.mergeEnabled,
        set: (mergeEnabled) => physics.setParams({ mergeEnabled }),
      },
      {
        kind: 'slider',
        id: 'ctl-merge-radius',
        label: 'Merge radius',
        hint: 'Separation below which two bodies merge.',
        min: 1e-3,
        max: 1,
        scale: 'log',
        get: () => physics.params.mergeRadius,
        set: (mergeRadius) => physics.setParams({ mergeRadius }),
        visible: () => physics.params.mergeEnabled,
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
    (x, y, vx, vy, m) => physics.addBody(x, y, vx, vy, m),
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
      physics,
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

  // requestAnimationFrame does not fire in a hidden tab, and nobody watches:
  // the physics stops too, and resumes exactly where it was.
  document.addEventListener('visibilitychange', () => physics.setSuspended(document.hidden));
  if (document.hidden) physics.setSuspended(true);

  const displayClock = new DisplayClock();
  const fpsMeter = new FpsMeter();
  const stepMeter = new StepMeter();

  // The frame loop only draws: it takes the newest state the worker has
  // published and never waits for one.
  const frame = (now: number): void => {
    requestAnimationFrame(frame);

    if (session.update()) panel.sync();
    const { snapshot } = physics;
    const { info } = snapshot;

    const lead = displayClock.lead(info, performance.timeOrigin + now);
    renderer.render(snapshot, { now, time: info.time + lead, lead }, placer.preview());

    fpsMeter.tick(now);
    stepMeter.update(info.totalSteps, info.totalStepMs, now);
    panel.update(now, {
      fps: fpsMeter.fps,
      bodies: info.n,
      time: info.time,
      stepsPerSecond: stepMeter.stepsPerSecond,
      targetStepsPerSecond: BASE_STEPS_PER_SECOND * info.speed,
      msPerStep: stepMeter.msPerStep,
      mode: physics.mode,
      running: info.rate > 0,
    });
  };
  requestAnimationFrame(frame);
}

start();
