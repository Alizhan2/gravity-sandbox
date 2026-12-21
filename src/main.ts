import type { Backend } from './backend';
import { Benchmark, benchmarkPlan, type BenchmarkCase } from './benchmark';
import { Cinema } from './cinema/cinema';
import { GpuBodies } from './gpu/bodies';
import { Gpu } from './gpu/device';
import { GpuPhysics } from './gpu/physics';
import { GpuRenderer } from './gpu/renderer';
import { WorkerPhysics, createPhysicsWorker, type Physics } from './physics/client';
import { BASE_STEPS_PER_SECOND } from './physics/clock';
import type { EnergySample } from './physics/simulation';
import { BODY_COUNT, GPU_BODY_COUNT, PRESETS } from './presets';
import { Backdrop, type Lens } from './render/backdrop';
import { Canvas2DRenderer, type LaunchPreview } from './render/canvas2d';
import { DisplayClock } from './render/displayClock';
import type { FrameInfo } from './render/view';
import { hasFastWebGl } from './render/webgl';
import { Session, STAR_MASS } from './session';
import { BenchmarkDialog } from './ui/benchmarkDialog';
import { CameraControls } from './ui/cameraControls';
import type { ControlGroup, ControlSpec } from './ui/controls';
import { EnergyGraph } from './ui/energyGraph';
import { FpsMeter, StepMeter } from './ui/meters';
import { installHotkeys } from './ui/hotkeys';
import { Panel } from './ui/panel';
import { StarPlacer } from './ui/placement';

/** Range of the speed slider, in multiples of the base 60 steps per second. */
const SPEED = { min: 0.125, max: 16 } as const;

/** The scene of the benchmark, with a fixed seed: the same bodies every time and on every machine. */
const BENCHMARK_PRESET = 'plummer';
const BENCHMARK_SEED = 1;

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

/** Browser and major version, as far as it can be told. */
function browserName(): string {
  const { userAgent } = navigator;
  const match = /(Edg|Firefox|Chrome|Version)\/(\d+)/.exec(userAgent.replace(/Chrome(?=.*Edg)/, ''));
  if (!match) return 'unknown';
  const names: Record<string, string> = { Edg: 'Edge', Version: 'Safari' };
  return `${names[match[1]] ?? match[1]} ${match[2]}`;
}

/** What the browser gives away about the GPU, which is little: "apple metal-3". */
function gpuName({ device }: Gpu): string {
  const { vendor, architecture, description } = device.adapterInfo;
  return description || [vendor, architecture].filter(Boolean).join(' ') || 'unknown';
}

/** The sky is an extra: without WebGL 2 the simulation runs on black. */
function createBackdrop(canvas: HTMLCanvasElement, renderer: Canvas2DRenderer): Backdrop | null {
  try {
    const backdrop = new Backdrop(canvas, renderer.camera);
    // Without graphics hardware the sky costs most of the frame rate: only on request.
    backdrop.visible = hasFastWebGl();
    return backdrop;
  } catch (error) {
    console.warn('No sky:', error);
    return null;
  }
}

async function start(): Promise<void> {
  const canvas = document.getElementById('sim');
  const gpuCanvas = document.getElementById('gpu');
  const skyCanvas = document.getElementById('sky');
  const uiRoot = document.getElementById('ui');
  if (
    !(canvas instanceof HTMLCanvasElement) ||
    !(gpuCanvas instanceof HTMLCanvasElement) ||
    !(skyCanvas instanceof HTMLCanvasElement) ||
    !uiRoot
  ) {
    throw new Error('index.html must contain the canvases #sky, #gpu and #sim, and <div id="ui">');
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
  // After the request for the GPU: painting the sky could keep a slow machine from answering it in time.
  const backdrop = createBackdrop(skyCanvas, renderer);
  // A software adapter works, but is slower than the CPU physics: only on request.
  const initial = gpu && !gpuProblem && !gpu.gpu.isSoftware ? gpu : cpu;
  let shown: Engine = initial;

  const session = new Session(initial, renderer.camera, () => {
    shown = gpu && session.shown === gpu ? gpu : cpu;
    gpuCanvas.hidden = shown === cpu;
    renderer.reset();
    gpu?.reset();
    backdrop?.newScene();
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
        id: 'ctl-sky',
        label: 'Deep sky',
        hint: () =>
          backdrop
            ? 'Show distant stars and galaxies behind the simulation. A black hole bends their light.'
            : 'Not available: this browser has no WebGL 2.',
        enabled: () => backdrop !== null,
        get: () => backdrop?.visible ?? false,
        set: (on) => {
          if (backdrop) backdrop.visible = on;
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

  const toolControls: ControlGroup = {
    title: 'Tools',
    columns: 2,
    controls: [
      {
        kind: 'button',
        id: 'ctl-center',
        key: 'C',
        hint: 'Frame all the bodies: their centre of mass and the circle that holds most of them (C)',
        label: () => 'Center',
        onClick: () => session.center(),
      },
      {
        kind: 'button',
        id: 'ctl-benchmark',
        hint: 'Measure how many bodies this machine can simulate at 60 frames per second',
        label: () => 'Benchmark',
        onClick: () => benchmarkDialog.open(),
      },
      {
        kind: 'button',
        id: 'ctl-cinema',
        hint: 'Fly around a black hole, and into it: ray tracing in curved spacetime',
        label: () => 'Black hole 3D',
        onClick: () => cinema.open(),
      },
    ],
  };

  const panel = new Panel(
    uiRoot,
    [simulationControls, presetControls, parameterControls, optionControls, toolControls],
    energyGraph,
  );

  /** GPU scenes the benchmark can run; none on an emulated GPU, which would take minutes and say nothing. */
  const maxGpuBodies = (): number => (gpu && !gpuProblem && !gpu.gpu.isSoftware ? gpu.bodyCount.max : 0);
  let endBenchmark = (): void => {};
  const startBenchmark = (plan: readonly BenchmarkCase[]): Benchmark => {
    const preset = PRESETS.find(({ id }) => id === BENCHMARK_PRESET);
    if (!preset) throw new Error(`No preset with id "${BENCHMARK_PRESET}"`);
    const goBack = session.checkpoint();
    const previous = { backend: session.backend, trails: renderer.trails, colorBySpeed: renderer.colorBySpeed, sky: backdrop?.visible ?? false };
    // Drawing costs time too, so it is the same for everyone: everything on, as when the page opens.
    renderer.trails = true;
    renderer.colorBySpeed = true;
    if (backdrop) backdrop.visible = hasFastWebGl();
    endBenchmark = () => {
      renderer.trails = previous.trails;
      renderer.colorBySpeed = previous.colorBySpeed;
      if (backdrop) backdrop.visible = previous.sky;
      goBack(previous.backend === gpu && gpuProblem ? cpu : undefined);
      panel.sync();
    };
    const engineOf = ({ backend }: BenchmarkCase): Engine => (backend === 'gpu' && gpu ? gpu : cpu);
    return new Benchmark(plan, {
      load: (target) => {
        session.run(engineOf(target), preset, target.n, BENCHMARK_SEED);
        panel.sync();
      },
      isReady: (target) => {
        const engine = engineOf(target);
        return shown === engine && engine.physics.settled && engine.physics.snapshot.info.n === target.n;
      },
      isAvailable: (backend) => backend === 'cpu' || (gpu !== null && gpuProblem === ''),
    });
  };
  const benchmarkDialog = new BenchmarkDialog(document.body, {
    begin: () => startBenchmark(benchmarkPlan(maxGpuBodies())),
    end: () => endBenchmark(),
    caseCount: () => benchmarkPlan(maxGpuBodies()).length,
    gpuNote: () => {
      if (maxGpuBodies() > 0) return '';
      return `CPU only: ${gpuProblem || 'WebGPU is emulated in software here, so its speed would say nothing'}.`;
    },
    conditions: () => {
      const { width, height } = renderer.deviceSize;
      return [
        `Scene: Plummer cluster at 1× speed (${BASE_STEPS_PER_SECOND} steps/s asked for), trails and colours on, sky ${backdrop?.visible ? 'on' : 'off'}`,
        `Browser: ${browserName()}, ${navigator.hardwareConcurrency} logical CPU cores, physics on ${cpu.physics.mode}`,
        ...(gpu && maxGpuBodies() > 0 ? [`GPU: ${gpuName(gpu.gpu)}`] : []),
        `Picture: ${width} × ${height} pixels; FPS cannot exceed the refresh rate of the display`,
      ];
    },
  });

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
      isBlocked: () => benchmarkDialog.isOpen || cinema.isOpen,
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
  const updateSuspended = (): void => session.setSuspended(document.hidden || cinema.isOpen);
  document.addEventListener('visibilitychange', updateSuspended);
  const cinema = new Cinema(document.body, updateSuspended);
  // The way to be welcomed, where the hardware is up to it. Links to #sandbox skip it.
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (location.hash === '#black-hole' || (location.hash !== '#sandbox' && !calm && hasFastWebGl())) cinema.open();
  updateSuspended();

  const fpsMeter = new FpsMeter();
  const lens: Lens = { x: 0, y: 0, radius: 0 };

  // The frame loop takes the newest state the worker has published, or submits
  // the steps that are due to the GPU, and draws. It never waits for either.
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    // Nothing of the sandbox can be seen: leave the GPU to the black hole.
    if (cinema.isOpen) return;

    if (session.update()) panel.sync();
    const { physics, stepMeter } = shown;
    const { info } = physics.snapshot;

    const lead = shown.displayClock.lead(info, performance.timeOrigin + now);
    // Only pictures that were really drawn count as frames.
    const hasHole = info.holeRadius > 0;
    if (backdrop) {
      const { x, y, vx, vy } = physics.snapshot;
      if (hasHole) {
        lens.x = x[0] + vx[0] * lead;
        lens.y = y[0] + vy[0] * lead;
        lens.radius = info.holeRadius;
      }
      backdrop.render(hasHole ? lens : null, info.time + lead, renderer.deviceSize);
    }
    const drawn = shown.draw({ now, time: info.time + lead, lead, hasHole }, placer.preview());
    if (drawn) fpsMeter.tick(now);
    benchmarkDialog.frame({ now, drawn, totalSteps: info.totalSteps, totalStepMs: info.totalStepMs });
    stepMeter.update(info.totalSteps, info.totalStepMs, now);
    panel.update(now, {
      fps: fpsMeter.fps,
      // On the GPU swallowed bodies stay in the count of the snapshot.
      bodies: shown === cpu ? info.n : info.n - info.captured,
      captured: hasHole ? info.captured : null,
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
