import { Bodies } from './physics/bodies';
import { leapfrogStep } from './physics/integrator';
import { emptyPreset, type Preset } from './presets';
import { Canvas2DRenderer } from './render/canvas2d';
import { FpsMeter } from './ui/fps';
import { Panel } from './ui/panel';
import { StarPlacer } from './ui/placement';

/**
 * Fixed physics step, in N-body time units. The step is constant, never the
 * frame time: leapfrog only keeps its energy error bounded with a constant dt,
 * and a fixed step makes a run reproducible regardless of the display rate.
 */
const SIM_DT = 1 / 120;

/** Simulation time units advanced per second of wall-clock time. */
const TIME_SCALE = 1;

/**
 * Longest wall-clock interval a single frame may account for, in seconds. After
 * a stall (tab in the background, debugger pause) the simulation resumes where
 * it was instead of trying to catch up — which also caps the steps per frame.
 */
const MAX_FRAME_SECONDS = 0.1;

declare global {
  interface Window {
    /** Development-only handle for poking at the simulation from the console. */
    __sandbox?: { bodies: Bodies; renderer: Canvas2DRenderer };
  }
}

function start(): void {
  const canvas = document.getElementById('sim');
  const uiRoot = document.getElementById('ui');
  if (!(canvas instanceof HTMLCanvasElement) || !uiRoot) {
    throw new Error('index.html must contain <canvas id="sim"> and <div id="ui">');
  }

  const bodies = new Bodies();
  const renderer = new Canvas2DRenderer(canvas);
  const panel = new Panel(uiRoot);
  const fpsMeter = new FpsMeter();
  const placer = new StarPlacer(canvas, renderer.camera, (x, y, vx, vy, m) => {
    bodies.add(x, y, vx, vy, m);
  });

  const loadPreset = (preset: Preset): void => {
    bodies.clear();
    preset.apply(bodies);
  };
  loadPreset(emptyPreset);

  if (import.meta.env.DEV) window.__sandbox = { bodies, renderer };

  let lastFrame = performance.now();
  /** Simulation time owed to the integrator: always in [0, SIM_DT) after stepping. */
  let pending = 0;

  const frame = (now: number): void => {
    requestAnimationFrame(frame);

    const elapsed = Math.min(Math.max(now - lastFrame, 0) / 1000, MAX_FRAME_SECONDS);
    lastFrame = now;

    pending += elapsed * TIME_SCALE;
    while (pending >= SIM_DT) {
      leapfrogStep(bodies, SIM_DT);
      pending -= SIM_DT;
    }

    renderer.render(bodies, pending, placer.preview());

    fpsMeter.tick(now);
    panel.update(now, fpsMeter.fps, bodies.n);
  };
  requestAnimationFrame(frame);
}

start();
