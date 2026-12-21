import type { Backend } from './backend';
import { GpuBodies } from './gpu/bodies';
import { Gpu } from './gpu/device';
import { GpuPhysics } from './gpu/physics';
import { GpuRenderer } from './gpu/renderer';
import { WorkerPhysics, createPhysicsWorker, type Physics } from './physics/client';
import { BASE_STEPS_PER_SECOND } from './physics/clock';
import type { EnergySample } from './physics/simulation';
import { BODY_COUNT, GPU_BODY_COUNT, PRESETS } from './presets';
import { Canvas2DRenderer, type LaunchPreview } from './render/canvas2d';
import { DisplayClock } from './render/displayClock';
import type { FrameInfo } from './render/view';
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

/** A backend together with how it is drawn and measured. */
interface Engine extends Backend {
  /** What the energy is computed with, for the graph. */
  readonly precision: string;
  /** Draws a frame. False if it had to be skipped. */
  draw(frame: FrameInfo, launch: LaunchPreview | null): boolean;
  readonly displayClock: DisplayClock;
  readonly stepMeter: StepMeter;
}

interface GpuEngine extends Engine {
  readonly id: 'gpu';
  readonly gpu: Gpu;
  reset(): void;
}

declare global {
  interface Window {
    /** Development-only handle for poking at the simulation from the console. */
    __sandbox?: {
      readonly physics: Physics;
      renderer: Canvas2DRenderer;
      gpu: Gpu | null;
      session: Session;
      /** Loads the preset with this id; a given seed makes the scene reproducible. */
      loadPreset: (id: string, seed?: number) => void;
    };
  }
}

/** Physics and renderer on the GPU. Rejects with the reason if this browser or machine cannot do it. */
async function createGpuEngine(
  canvas: HTMLCanvasElement,
  overlay: Canvas2DRenderer,
  onSample: (sample: EnergySample) => void,
): Promise<GpuEngine> {
  const gpu = await Gpu.request();
  const [physics, renderer] = await Promise.all([
    GpuPhysics.create(gpu, { onSample }),
    GpuRenderer.create(gpu, canvas, overlay),
  ]);
  return {
    id: 'gpu',
    gpu,
    physics,
    bodyCount: { ...GPU_BODY_COUNT, max: Math.min(GPU_BODY_COUNT.max, GpuBodies.maxBodies(gpu.device)) },
    precision: 'GPU f32',
    displayClock: new DisplayClock(),
    stepMeter: new StepMeter(),
    draw: (frame, launch) => {
      overlay.renderOverlay(launch);
      return renderer.render(physics, frame, overlay.deviceSize);
    },
    reset: () => renderer.reset(),
  };
}

async function start(): Promise<void> {
  const canvas = document.getElementById('sim');
  const gpuCanvas = document.getElementById('gpu');
  const uiRoot = document.getElementById('ui');
  if (!(canvas instanceof HTMLCanvasElement) || !(gpuCanvas instanceof HTMLCanvasElement) || !uiRoot) {
    throw new Error('index.html must contain <canvas id="sim">, <canvas id="gpu"> and <div id="ui">');
  }

  const renderer = new Canvas2DRenderer(canvas);
  const energyGraph = new EnergyGraph();
  // A late sample of the backend that was just switched off is of no interest.
  const showSample = (engine: Engine | null, sample: EnergySample): void => {
    if (engine && session.backend === engine) energyGraph.push(sample, engine.precision);
  };

  const physics = new WorkerPhysics(createPhysicsWorker(), { onSample: (sample) => showSample(cpu, sample) });
  const cpu: Engine = {
    id: 'cpu',
    physics,
    bodyCount: BODY_COUNT,
    precision: 'CPU f64',
    displayClock: new DisplayClock(),
    stepMeter: new StepMeter(),
    draw: (frame, launch) => {
      renderer.render(physics.snapshot, frame, launch);
      return true;
    },
  };

  /** Why the GPU cannot be used; empty if it can. */
  let gpuProblem = '';
  const gpu = await createGpuEngine(gpuCanvas, renderer, (sample) => showSample(gpu, sample)).catch((error: unknown) => {
    gpuProblem = error instanceof Error ? error.message : String(error);
    return null;
  });
  if (gpu) {
    gpu.gpu.onFailure = (reason) => {
      gpuProblem = reason;
      session.use(cpu);
      panel.sync();
    };
    if (gpu.gpu.failure) gpuProblem = gpu.gpu.failure;
  }
  // A software adapter works, but is slower than the CPU physics: only on request.
  const initial = gpu && !gpuProblem && !gpu.gpu.isSoftware ? gpu : cpu;
  let shown: Engine = initial;

  const session = new Session(initial, renderer.camera, () => {
    shown = gpu && session.shown === gpu ? gpu : cpu;
    gpuCanvas.hidden = shown === cpu;
    renderer.reset();
    gpu?.reset();
  });

  const simulationControls: ControlGroup = {
    title: 'Simulation',
    columns: 3,
    controls: [
      {
        kind: 'choice',
        id: 'ctl-backend',
        label: 'Compute and draw on',
        options: [
          {
            value: 'cpu',
            label: 'CPU',
            hint: () => 'Physics in a web worker in double precision, drawing on a 2D canvas. Switching restarts the scene.',
          },
          {
            value: 'gpu',
            label: 'GPU',
            hint: () =>
              gpuProblem
                ? `Not available: ${gpuProblem}.`
                : 'Physics and drawing with WebGPU in single precision, for tens of thousands of bodies. Switching restarts the scene.',
            enabled: () => gpuProblem === '',
          },
        ],
        get: () => session.backend.id,
        set: (id) => session.use(id === 'gpu' && gpu ? gpu : cpu),
        note: () => {
          if (gpuProblem) return `Using the CPU: ${gpuProblem}.`;
          return session.backend === gpu && gpu.gpu.isSoftware
            ? 'No graphics hardware: the browser emulates WebGPU in software, which is slow.'
            : '';
        },
      },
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
        get: () => session.physics.params.speed,
        set: (speed) => session.physics.setParams({ speed }),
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
      ...[cpu, ...(gpu ? [gpu] : [])].map(
        (engine): ControlSpec => ({
          kind: 'slider',
          id: engine === cpu ? 'ctl-bodies' : 'ctl-bodies-gpu',
          label: 'Bodies N',
          hint: 'Number of bodies in the Plummer cluster and the galaxy collision; applied at once to those scenes.',
          min: engine.bodyCount.min,
          max: engine.bodyCount.max,
          step: engine.bodyCount.step,
          scale: 'linear',
          get: () => (session.backend === engine ? session.bodyCount : engine.bodyCount.initial),
          set: (n) => session.setBodyCount(n),
          visible: () => session.backend === engine,
        }),
      ),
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
        get: () => session.physics.params.dt,
        set: (dt) => session.physics.setParams({ dt }),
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
        get: () => session.physics.params.eps,
        set: (eps) => session.physics.setParams({ eps }),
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
        hint: () =>
          session.backend === cpu
            ? 'Bodies closer than the merge radius fuse, conserving mass and momentum.'
            : 'Only on the CPU: there the bodies are at hand after every step to look for pairs that touch.',
        enabled: () => session.backend === cpu,
        get: () => session.physics.params.mergeEnabled,
        set: (mergeEnabled) => session.physics.setParams({ mergeEnabled }),
      },
      {
        kind: 'slider',
        id: 'ctl-merge-radius',
        label: 'Merge radius',
        hint: 'Separation below which two bodies merge.',
        min: 1e-3,
        max: 1,
        scale: 'log',
        get: () => session.physics.params.mergeRadius,
        set: (mergeRadius) => session.physics.setParams({ mergeRadius }),
        visible: () => session.physics.params.mergeEnabled,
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
    (x, y, vx, vy, m) => session.physics.addBody(x, y, vx, vy, m),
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
      get physics() {
        return session.physics;
      },
      renderer,
      gpu: gpu?.gpu ?? null,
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
  document.addEventListener('visibilitychange', () => session.setSuspended(document.hidden));
  if (document.hidden) session.setSuspended(true);

  const fpsMeter = new FpsMeter();

  // The frame loop takes the newest state the worker has published, or submits
  // the steps that are due to the GPU, and draws. It never waits for either.
  const frame = (now: number): void => {
    requestAnimationFrame(frame);

    if (session.update()) panel.sync();
    const { physics, stepMeter } = shown;
    const { info } = physics.snapshot;

    const lead = shown.displayClock.lead(info, performance.timeOrigin + now);
    // Only pictures that were really drawn count as frames.
    if (shown.draw({ now, time: info.time + lead, lead }, placer.preview())) fpsMeter.tick(now);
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

void start();
