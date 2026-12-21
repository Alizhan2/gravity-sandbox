import { Bodies } from '../physics/bodies';
import type { Physics, PhysicsListeners } from '../physics/client';
import { StepClock } from '../physics/clock';
import { kineticEnergy, virialFromAccelerations } from '../physics/energy';
import { EnergyLedger } from '../physics/ledger';
import type { PhysicsParams } from '../physics/protocol';
import { DEFAULT_PARAMS, SimEvent } from '../physics/simulation';
import { Snapshot } from '../physics/snapshot';
import { SceneBuilder } from '../presets/builder';
import { scaleToVirial } from '../presets/scene';
import { GpuBodies } from './bodies';
import { Kernels } from './compute';
import type { Gpu } from './device';
import { Readback, type StateData } from './readback';
import { StepTimer } from './timer';

/** Shortest wall-clock interval between two readbacks for the energy graph, in milliseconds. */
const SAMPLE_MS = 100;

/**
 * GPU time that the steps of one frame may take, in milliseconds: with the
 * drawing on top it leaves room for 60 frames per second. When not even one
 * step fits, one is taken anyway, and the frame rate goes down with it.
 */
const FRAME_BUDGET_MS = 10;
/** No frame takes more steps than this: four times what the highest speed needs at 60 frames per second. */
const MAX_STEPS_PER_FRAME = 64;

/** Something the user asked for that is still to be carried out. */
type Request =
  | { kind: 'params'; params: Partial<PhysicsParams> }
  | { kind: 'add'; x: number; y: number; vx: number; vy: number; m: number }
  | { kind: 'step' };

/** How an energy measurement enters the books, see EnergyLedger. */
type Entry = 'observe' | 'rebase' | 'rereference';

const wallClock = (): number => performance.timeOrigin + performance.now();

/**
 * The physics on the GPU: the same direct summation and the same KDK leapfrog
 * as in the worker, but in float32, and with the state in GPU memory all the
 * time. The renderer draws it from there.
 *
 * Every frame, receive() submits the steps that are due and returns. How many
 * that can be follows from the measured time per step; frames are skipped
 * while the GPU is behind, so work never piles up.
 *
 * What is known on the CPU, the snapshot, is a copy that comes back a few
 * times per second. Counters and time in it are up to date, the bodies are a
 * little behind. It serves the energy graph, the colour scale and the framing.
 *
 * Merging is not offered: it would need the bodies on the CPU at every step.
 */
export class GpuPhysics implements Physics {
  readonly mode: string;
  readonly params: PhysicsParams = { ...DEFAULT_PARAMS, speed: 1 };
  snapshot = new Snapshot(1);
  /** The bodies of the scene being shown; null before the first one. */
  bodies: GpuBodies | null = null;
  /** Counts the copies that have arrived, for whoever derives something from the snapshot. */
  readings = 0;

  private readonly clock = new StepClock(wallClock);
  private readonly ledger = new EnergyLedger();
  private readonly timer: StepTimer;
  private readonly readback: Readback;
  private readonly builder = new SceneBuilder();

  /** Parameters in force; `params` is what the controls show, which can be ahead. */
  private readonly actual: PhysicsParams = { ...this.params };
  private requests: Request[] = [];
  /** Number of the last scene asked for, and of the one there is. */
  private wanted = 0;
  private loaded = 0;

  private running = true;
  private suspended = false;
  /** Whether time was passing in the last frame. */
  private active = false;

  /** Steps have been taken since the last copy of the state. */
  private moved = false;
  private sampledAt = Number.NEGATIVE_INFINITY;
  /** SimEvent flags since the last point of the graph. */
  private events = 0;

  private constructor(
    private readonly gpu: Gpu,
    private readonly kernels: Kernels,
    private readonly listeners: PhysicsListeners,
  ) {
    this.mode = gpu.isSoftware ? 'GPU · software' : 'GPU · WebGPU';
    this.timer = new StepTimer(gpu);
    this.readback = new Readback(gpu.device);
  }

  static async create(gpu: Gpu, listeners: PhysicsListeners): Promise<GpuPhysics> {
    return new GpuPhysics(gpu, await Kernels.create(gpu.device), listeners);
  }

  get settled(): boolean {
    return this.wanted === this.loaded && this.requests.length === 0;
  }

  loadPreset(preset: string, n: number, seed: number): void {
    // Whatever was still to be done to the old scene has become pointless.
    this.requests = [];
    this.load(++this.wanted, preset, n, seed).catch(this.gpu.failWith);
  }

  addBody(x: number, y: number, vx: number, vy: number, m: number): void {
    this.requests.push({ kind: 'add', x, y, vx, vy, m });
  }

  setParams(params: Partial<PhysicsParams>): void {
    Object.assign(this.params, params);
    this.requests.push({ kind: 'params', params });
  }

  setRunning(running: boolean): void {
    this.running = running;
  }

  step(): void {
    if (!this.running) this.requests.push({ kind: 'step' });
  }

  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
  }

  receive(): boolean {
    const { bodies, clock, gpu } = this;
    // While the next scene is being prepared, the old one stands still.
    const present = bodies !== null && this.wanted === this.loaded && gpu.failure === null;
    if (present && !gpu.saturated) this.carryOut(bodies);

    const active = present && this.running && !this.suspended && bodies.n > 0;
    if (active && !this.active) clock.start();
    this.active = active;
    if (active && !gpu.saturated) {
      const steps = clock.take(this.stepLimit);
      if (steps > 0) this.advance(bodies, steps);
    }
    if (present && this.moved && this.readback.pending === 0 && performance.now() - this.sampledAt >= SAMPLE_MS) {
      this.capture(bodies, 'observe');
    }

    const { info } = this.snapshot;
    info.dueAt = clock.dueAt;
    info.rate = active ? clock.rate : 0;
    return this.settled && this.adoptParams();
  }

  /** Steps the GPU can do within the frame's budget. */
  private get stepLimit(): number {
    const { msPerStep } = this.timer;
    // Not measured yet: one step can do no harm, and the next frames will catch up.
    if (msPerStep === null) return 1;
    // An inexact time contains a delay that is the same for one step as for many.
    // Twice the budget leaves room to find out that a larger batch costs hardly more.
    const budget = this.timer.isExact ? FRAME_BUDGET_MS : 2 * FRAME_BUDGET_MS;
    const affordable = msPerStep > 0 ? Math.floor(budget / msPerStep) : MAX_STEPS_PER_FRAME;
    return Math.min(MAX_STEPS_PER_FRAME, Math.max(1, affordable));
  }

  /**
   * Prepares a scene while the old one stays on screen, and then replaces it:
   * the worker draws the bodies, the GPU evaluates the forces, and these come
   * back once for the reference energy and, if the scene asks for it, for the
   * virial its velocities are scaled to.
   */
  private async load(number: number, id: string, n: number, seed: number): Promise<void> {
    const scene = await this.builder.build({ id, options: { n, seed, deferVirial: true } });
    if (!scene || number !== this.wanted) return;

    const { device } = this.gpu;
    const { bodies: store, dt, eps, speed, viewRadius } = scene;
    const bodies = new GpuBodies(device, store, scene.holeRadius);
    bodies.setParams(eps, dt);
    let potential = 0;
    await this.computeForces(bodies, ({ n: count, field }) => {
      for (let i = 0; i < count; i++) {
        store.ax[i] = field[4 * i];
        store.ay[i] = field[4 * i + 1];
      }
      potential = potentialOf(store.m, field, count);
    });
    if (number !== this.wanted) {
      bodies.destroy();
      return;
    }
    if (scene.needsVirial) {
      scaleToVirial(store, virialFromAccelerations(store));
      bodies.setVelocities(store);
    }

    this.bodies?.destroy();
    this.bodies = bodies;
    this.loaded = number;
    this.moved = false;
    this.timer.reset();
    this.clock.setSpeed(speed);
    this.clock.start();
    // Merging is the CPU's; its radius is left alone.
    Object.assign(this.actual, { dt, eps, speed, mergeEnabled: false });

    const { totalSteps, totalStepMs } = this.snapshot.info;
    this.snapshot = new Snapshot(Math.max(1, store.n));
    this.snapshot.write(
      {
        ...this.snapshot.info,
        scene: number,
        viewRadius,
        dt,
        eps,
        speed,
        holeRadius: bodies.holeRadius,
        captured: 0,
        totalSteps,
        totalStepMs,
      },
      store,
    );
    this.readings++;
    this.ledger.reset(kineticEnergy(store), potential);
    this.events = SimEvent.Reset;
    this.sendSample(0);
  }

  /** Does what was asked for since the last frame, in order. Changes that come together cost one force pass. */
  private carryOut(bodies: GpuBodies): void {
    if (this.requests.length === 0) return;
    const requests = this.requests;
    this.requests = [];
    const added = new Bodies(requests.length);
    const next = { ...this.actual };
    const apply = (): void => {
      this.change(bodies, added, next);
      added.clear();
    };
    for (const request of requests) {
      switch (request.kind) {
        case 'add':
          added.add(request.x, request.y, request.vx, request.vy, request.m);
          break;
        case 'params':
          Object.assign(next, request.params);
          break;
        case 'step':
          apply();
          if (bodies.n > 0) this.advance(bodies, 1);
          break;
      }
    }
    apply();
  }

  /** Adds bodies and changes parameters, and keeps the energy they bring out of the integrator's error. */
  private change(bodies: GpuBodies, added: Bodies, next: PhysicsParams): void {
    const { actual } = this;
    const events =
      (added.n > 0 ? SimEvent.BodyAdded : 0) |
      (next.eps !== actual.eps ? SimEvent.Softening : 0) |
      (next.dt !== actual.dt ? SimEvent.TimeStep : 0);
    if (next.speed !== actual.speed) this.clock.setSpeed(next.speed);
    Object.assign(actual, next);
    const { info } = this.snapshot;
    info.speed = actual.speed;
    info.mergeRadius = actual.mergeRadius;
    if (events === 0) return;

    // The jump is the difference between the energies right before and right after.
    if (this.moved) this.capture(bodies, 'observe');
    if (added.n > 0) {
      bodies.append(added);
      this.appendToSnapshot(added);
    }
    bodies.setParams(actual.eps, actual.dt);
    info.dt = actual.dt;
    info.eps = actual.eps;
    // As in Simulation: a new step restarts the measurement, anything else moves its reference.
    const entry = events & SimEvent.TimeStep ? 'rereference' : 'rebase';
    const { time } = info;
    this.computeForces(bodies, (data) => this.enter(bodies, data, time, entry, events)).catch(this.gpu.failWith);
  }

  /** Submits `steps` leapfrog steps. */
  private advance(bodies: GpuBodies, steps: number): void {
    this.timer.submit(steps, (pass) => {
      for (let k = 0; k < steps; k++) this.kernels.encodeStep(pass, bodies);
    });
    this.moved = true;
    const { info } = this.snapshot;
    for (let k = 0; k < steps; k++) info.time += info.dt;
    info.stepCount += steps;
    info.totalSteps += steps;
    info.totalStepMs += steps * (this.timer.msPerStep ?? 0);
  }

  /** A force pass for the bodies as they are, whose results `use` gets to see. */
  private computeForces(bodies: GpuBodies, use: (data: StateData) => void): Promise<void> {
    const encoder = this.gpu.device.createCommandEncoder({ label: 'forces' });
    const pass = encoder.beginComputePass();
    this.kernels.encodeForces(pass, bodies);
    pass.end();
    const read = this.readback.copy(encoder, bodies);
    this.gpu.device.queue.submit([encoder.finish()]);
    return this.readback.read(read, use);
  }

  /** Copies the state as it is now and enters its energy into the books when it arrives. */
  private capture(bodies: GpuBodies, entry: Entry): void {
    this.moved = false;
    this.sampledAt = performance.now();
    const encoder = this.gpu.device.createCommandEncoder({ label: 'capture' });
    const read = this.readback.copy(encoder, bodies);
    this.gpu.device.queue.submit([encoder.finish()]);
    const { time } = this.snapshot.info;
    this.readback.read(read, (data) => this.enter(bodies, data, time, entry, 0)).catch(this.gpu.failWith);
  }

  /** The state at `time` has arrived: update the snapshot, the energy and the graph. */
  private enter(bodies: GpuBodies, data: StateData, time: number, entry: Entry, events: number): void {
    // The scene it belongs to is gone.
    if (bodies !== this.bodies) return;
    const { snapshot } = this;
    const { n, position, velocity, field } = data;
    let twiceKinetic = 0;
    let swallowed = 0;
    for (let i = 0; i < n; i++) {
      const vx = velocity[2 * i];
      const vy = velocity[2 * i + 1];
      snapshot.x[i] = position[4 * i];
      snapshot.y[i] = position[4 * i + 1];
      if (position[4 * i + 3] > 0) swallowed++;
      snapshot.vx[i] = vx;
      snapshot.vy[i] = vy;
      twiceKinetic += snapshot.m[i] * (vx * vx + vy * vy);
    }
    this.readings++;
    // The hole itself carries the mark, too.
    const captured = Math.max(0, swallowed - 1);
    if (captured > snapshot.info.captured) {
      // The energy of what fell in is gone, as after a merger on the CPU.
      snapshot.info.captured = captured;
      entry = 'rereference';
      events |= SimEvent.Merge;
    }
    this.ledger[entry](0.5 * twiceKinetic, potentialOf(snapshot.m, field, n));
    this.events |= events;
    this.sendSample(time);
  }

  private sendSample(time: number): void {
    const { ledger, events } = this;
    this.events = 0;
    this.listeners.onSample({
      time,
      energy: ledger.total,
      error: ledger.error,
      peak: ledger.takePeak(),
      relativeToReference: ledger.relativeToReference,
      events,
    });
  }

  /** New bodies are known at once; no need to wait for the copy. */
  private appendToSnapshot(added: Bodies): void {
    const old = this.snapshot;
    const all = new Bodies(old.n + added.n);
    for (const { n, x, y, vx, vy, m } of [old, added]) {
      for (let i = 0; i < n; i++) all.add(x[i], y[i], vx[i], vy[i], m[i]);
    }
    const snapshot = all.n > old.capacity ? new Snapshot(2 * all.n) : old;
    snapshot.write(old.info, all);
    this.snapshot = snapshot;
  }

  private adoptParams(): boolean {
    const { params, actual } = this;
    const changed = (Object.keys(actual) as (keyof PhysicsParams)[]).some((key) => actual[key] !== params[key]);
    Object.assign(params, actual);
    return changed;
  }
}

/**
 * U = ½ Σ m_i φ_i, with φ the potential at each body due to all others: every
 * pair is counted twice in the sum. Added up in float64.
 */
function potentialOf(m: Float64Array, field: Float32Array, n: number): number {
  let twiceU = 0;
  for (let i = 0; i < n; i++) twiceU += m[i] * field[4 * i + 2];
  return 0.5 * twiceU;
}
