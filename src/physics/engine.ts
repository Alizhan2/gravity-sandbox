import { PRESETS } from '../presets';
import { StepClock } from './clock';
import type { NumberedCommand, PhysicsParams } from './protocol';
import type { Post, Publisher } from './publisher';
import { Simulation } from './simulation';
import { emptyInfo } from './snapshot';

/**
 * Shortest wall-clock interval between points of the energy-error graph, in
 * milliseconds: just under two steps at speed 1, so 30 points per second.
 */
const ENERGY_SAMPLE_MS = 30;

export interface EngineHost {
  /** Wall-clock time in epoch milliseconds, the same clock on both threads. */
  now(): number;
  /** Asks for a tick() after `delayMs`, in place of the one asked for before; 0 = as soon as pending messages are in. */
  wake(delayMs: number): void;
  post: Post;
  publisher: Publisher;
}

/**
 * The worker's half of the physics: owns the simulation, runs it against the
 * wall clock and publishes what comes out. It knows neither timers nor
 * postMessage, only its host, so it runs in tests too.
 *
 * Everything happens in tick(): apply the commands that came in, run one
 * slice of steps, publish, and ask to be woken when there is something to do
 * next. While time stands still that is never, and the worker sleeps.
 */
export class PhysicsEngine {
  private readonly sim = new Simulation();
  private readonly clock: StepClock;
  private readonly queue: NumberedCommand[] = [];

  private running = true;
  private suspended = false;
  /** Whether time was passing at the end of the last tick. */
  private active = false;
  private readonly info = emptyInfo();
  /** There is a state the main thread has not been given yet. */
  private unpublished = false;

  private sampledAt = Number.NEGATIVE_INFINITY;
  private sampledStep = 0;

  constructor(private readonly host: EngineHost) {
    this.clock = new StepClock(() => host.now());
  }

  /** Accepts a command; it is applied, in order, at the next tick. */
  enqueue(command: NumberedCommand): void {
    this.queue.push(command);
    this.host.wake(0);
  }

  /** Transfer mode: a buffer came back; use it at once if a state is waiting for one. */
  recycle(buffer: ArrayBuffer): void {
    this.host.publisher.recycle(buffer);
    if (this.unpublished) this.publish();
  }

  tick(): void {
    const { sim, clock, host } = this;
    this.applyCommands();

    // Empty space has nothing to integrate: time starts with the first star.
    const active = this.running && !this.suspended && sim.bodies.n > 0;
    if (active && !this.active) clock.start();
    if (active !== this.active) this.unpublished = true;
    this.active = active;
    if (active) {
      const steps = clock.run(() => sim.step());
      if (steps > 0) {
        this.info.totalSteps += steps;
        this.info.totalStepMs = clock.busyMs;
        this.unpublished = true;
      }
    }

    if (this.unpublished) this.publish();
    const sampleDelay = this.sampleEnergy();
    const delay = Math.min(sampleDelay, active ? clock.delay : Number.POSITIVE_INFINITY);
    if (delay < Number.POSITIVE_INFINITY) host.wake(delay);
  }

  /**
   * Applies all waiting commands. Dragging a slider can send them faster than
   * they can be carried out (a new cluster of 3000 or a new ε costs a pass over
   * all pairs), so work whose result would be replaced at once is skipped:
   * whatever was done to a scene before a later load, and all but the last of
   * consecutive changes to the same parameter.
   */
  private applyCommands(): void {
    const commands = this.queue.splice(0);
    const lastLoad = commands.map((command) => command.kind).lastIndexOf('load');
    commands.forEach((command, k) => {
      const doomed = k < lastLoad;
      switch (command.kind) {
        case 'load':
          if (!doomed) this.load(command.preset, command.n, command.seed, command.seq);
          break;
        case 'params': {
          const next = commands.at(k + 1);
          const replaced =
            next?.kind === 'params' && Object.keys(command.params).every((key) => key in next.params);
          if (doomed) {
            // Scenes come with their own parameters, except for the merge radius.
            if (command.params.mergeRadius !== undefined) this.sim.setMergeRadius(command.params.mergeRadius);
          } else if (!replaced) {
            this.setParams(command.params);
          }
          break;
        }
        case 'add':
          if (!doomed) this.sim.addBody(command.x, command.y, command.vx, command.vy, command.m);
          break;
        case 'step':
          if (!doomed && !this.running && this.sim.bodies.n > 0) this.stepOnce();
          break;
        case 'run':
          this.running = command.running;
          break;
        case 'suspend':
          this.suspended = command.suspended;
          break;
      }
      this.info.ack = command.seq;
      this.unpublished = true;
    });
  }

  /** Builds the scene here, so that the main thread does not hitch. */
  private load(id: string, n: number, seed: number, seq: number): void {
    const preset = PRESETS.find((candidate) => candidate.id === id);
    if (!preset) throw new RangeError(`No preset with id "${id}"`);
    const scene = preset.build({ n, seed });
    this.sim.load((bodies) => bodies.copyFrom(scene.bodies), {
      dt: scene.dt,
      eps: scene.eps,
      mergeEnabled: scene.mergeEnabled,
    }, scene.holeRadius);
    this.setSpeed(scene.speed);
    this.info.scene = seq;
    this.info.viewRadius = scene.viewRadius;
    // The time it took to build the scene is not owed to it.
    this.clock.start();
  }

  private setParams({ dt, eps, mergeRadius, mergeEnabled, speed }: Partial<PhysicsParams>): void {
    if (dt !== undefined) this.sim.setDt(dt);
    if (eps !== undefined) this.sim.setEps(eps);
    if (mergeRadius !== undefined) this.sim.setMergeRadius(mergeRadius);
    if (mergeEnabled !== undefined) this.sim.setMergeEnabled(mergeEnabled);
    if (speed !== undefined) this.setSpeed(speed);
  }

  private setSpeed(speed: number): void {
    this.clock.setSpeed(speed);
    this.info.speed = speed;
  }

  private stepOnce(): void {
    const begin = this.host.now();
    this.sim.step();
    this.clock.busyMs += this.host.now() - begin;
    this.info.totalSteps++;
    this.info.totalStepMs = this.clock.busyMs;
  }

  private publish(): void {
    const { sim, clock, info } = this;
    info.time = sim.time;
    info.stepCount = sim.stepCount;
    info.dueAt = clock.dueAt;
    info.rate = this.active ? clock.rate : 0;
    info.dt = sim.dt;
    info.eps = sim.eps;
    info.mergeEnabled = sim.mergeEnabled ? 1 : 0;
    info.mergeRadius = sim.mergeRadius;
    info.holeRadius = sim.holeRadius;
    info.captured = sim.capturedCount;
    this.unpublished = !this.host.publisher.publish(info, sim.bodies);
  }

  /**
   * Sends one point of the energy graph per sampling interval, if anything
   * happened. Peak and event flags accumulate in the simulation until they are
   * taken, and messages are not lost, so every one of them reaches the graph
   * exactly once. Returns the delay after which a point is still to be sent.
   */
  private sampleEnergy(): number {
    const { sim, host } = this;
    if (sim.stepCount === this.sampledStep && sim.events === 0) return Number.POSITIVE_INFINITY;
    const now = host.now();
    const wait = this.sampledAt + ENERGY_SAMPLE_MS - now;
    if (wait > 0) return Math.ceil(wait);
    this.sampledAt = now;
    this.sampledStep = sim.stepCount;
    host.post({ kind: 'sample', sample: sim.takeSample() });
    return Number.POSITIVE_INFINITY;
  }
}
