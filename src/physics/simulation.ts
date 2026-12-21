import { Bodies } from './bodies';
import { kineticEnergy } from './energy';
import { computeAccelerations, createForcePass } from './forces';
import { leapfrogStep } from './integrator';
import { EnergyLedger } from './ledger';
import { mergeCloseBodies } from './merge';

export interface SimulationParams {
  /** Fixed integrator time step, in N-body time units. */
  dt: number;
  /** Plummer softening length ε, in length units. */
  eps: number;
  /** Whether bodies closer than `mergeRadius` merge. */
  mergeEnabled: boolean;
  /** Separation below which two bodies merge, in length units. */
  mergeRadius: number;
}

export const DEFAULT_PARAMS: Readonly<SimulationParams> = {
  dt: 0.005,
  eps: 0.1,
  mergeEnabled: false,
  mergeRadius: 0.03,
};

/**
 * Things that change the energy (or the error level) without being integrator
 * error. They are reported with the energy samples so the graph can mark them.
 * Bit flags: several can happen between two samples.
 */
export const SimEvent = {
  /** New scene: the energy reference was reset. */
  Reset: 1,
  BodyAdded: 2,
  BodyRemoved: 4,
  Merge: 8,
  /** Softening length changed: a different potential, hence a different E. */
  Softening: 16,
  /** Time step changed: E is continuous, but the error level is not. */
  TimeStep: 32,
} as const;

/** One point of the energy-error history. Plain data: it can cross a worker boundary. */
export interface EnergySample {
  /** Simulation time of the sample. */
  time: number;
  /** Total energy E = T + U. */
  energy: number;
  /** Current relative energy error. */
  error: number;
  /** Largest relative error since the previous sample. */
  peak: number;
  /** False when E₀ ≈ 0 and the error is normalised by T + |U| instead of |E₀|. */
  relativeToReference: boolean;
  /** SimEvent flags raised since the previous sample. */
  events: number;
}

/**
 * The simulation: bodies, parameters, clock and energy bookkeeping.
 *
 * Free of DOM and timers, so it runs unchanged on the main thread, in a
 * worker, or under a test runner.
 *
 * Invariant between calls: ax, ay and the ledger always describe the current
 * positions, masses and ε. Every mutation goes through a method that restores
 * it, which is what lets step() get by with a single force evaluation. Code
 * that writes to `bodies` directly must do so inside edit() or load().
 */
export class Simulation {
  readonly bodies: Bodies;
  readonly ledger = new EnergyLedger();

  /** Simulation time: the sum of the steps taken since the scene was loaded. */
  time = 0;
  /** Integrator steps taken since the scene was loaded. */
  stepCount = 0;
  /** Bodies absorbed by merging since the scene was loaded. */
  mergedCount = 0;

  private readonly params: SimulationParams;
  private readonly pass = createForcePass();
  private pendingEvents = 0;

  constructor(params: Partial<SimulationParams> = {}, bodies: Bodies = new Bodies()) {
    this.bodies = bodies;
    this.params = { ...DEFAULT_PARAMS };
    if (params.dt !== undefined) this.params.dt = checkPositive('dt', params.dt);
    if (params.eps !== undefined) this.params.eps = checkNonNegative('eps', params.eps);
    if (params.mergeRadius !== undefined) {
      this.params.mergeRadius = checkNonNegative('mergeRadius', params.mergeRadius);
    }
    if (params.mergeEnabled !== undefined) this.params.mergeEnabled = params.mergeEnabled;
    this.restart();
  }

  get dt(): number {
    return this.params.dt;
  }

  get eps(): number {
    return this.params.eps;
  }

  get mergeEnabled(): boolean {
    return this.params.mergeEnabled;
  }

  get mergeRadius(): number {
    return this.params.mergeRadius;
  }

  /** SimEvent flags raised since the last takeSample(). */
  get events(): number {
    return this.pendingEvents;
  }

  /** Advances the system by one leapfrog step of length dt. */
  step(): void {
    const { bodies, pass } = this;
    leapfrogStep(bodies, this.params.dt, this.params.eps, pass);
    this.time += this.params.dt;
    this.stepCount++;
    // U came out of the force pass for free; T is one O(n) sweep.
    this.ledger.observe(kineticEnergy(bodies), pass.potential);
    // Positions and velocities are synchronised here, so merging is well defined.
    this.resolveMerges();
  }

  /** Adds a body. With merging on it may be absorbed at once by a body it lands on. */
  addBody(x: number, y: number, vx: number, vy: number, m: number): void {
    this.edit(SimEvent.BodyAdded, (bodies) => {
      bodies.add(x, y, vx, vy, m);
    });
  }

  /** Removes body `i`; the last body takes its index. */
  removeBody(i: number): void {
    this.edit(SimEvent.BodyRemoved, (bodies) => bodies.remove(i));
  }

  /**
   * Applies an arbitrary change to the bodies as a non-Hamiltonian event:
   * accelerations are recomputed and the energy jump is moved into E₀.
   */
  edit(event: number, change: (bodies: Bodies) => void): void {
    change(this.bodies);
    this.recompute();
    this.ledger.rebase(kineticEnergy(this.bodies), this.pass.potential);
    this.pendingEvents |= event;
    this.resolveMerges();
  }

  /**
   * Replaces the scene: clears the bodies, lets `fill` write new ones, and
   * restarts time and the energy reference.
   */
  load(fill: (bodies: Bodies) => void): void {
    this.bodies.clear();
    fill(this.bodies);
    this.restart();
  }

  /**
   * Changes the time step. State is synchronised between steps, so E does not
   * jump; only the size of the error the integrator makes from here on does.
   */
  setDt(dt: number): void {
    checkPositive('dt', dt);
    if (dt === this.params.dt) return;
    this.params.dt = dt;
    this.pendingEvents |= SimEvent.TimeStep;
  }

  /** Changes the softening length: a different potential, so U and the forces change. */
  setEps(eps: number): void {
    checkNonNegative('eps', eps);
    if (eps === this.params.eps) return;
    this.edit(SimEvent.Softening, () => {
      this.params.eps = eps;
    });
  }

  setMergeEnabled(enabled: boolean): void {
    this.params.mergeEnabled = enabled;
    this.resolveMerges();
  }

  setMergeRadius(radius: number): void {
    this.params.mergeRadius = checkNonNegative('mergeRadius', radius);
    this.resolveMerges();
  }

  /** Reads the energy bookkeeping and clears the pending events and the peak. */
  takeSample(): EnergySample {
    const { ledger } = this;
    const sample: EnergySample = {
      time: this.time,
      energy: ledger.total,
      error: ledger.error,
      peak: ledger.takePeak(),
      relativeToReference: ledger.relativeToReference,
      events: this.pendingEvents,
    };
    this.pendingEvents = 0;
    return sample;
  }

  /** Takes the bodies as they are as a new scene at t = 0 with E₀ = E. */
  private restart(): void {
    this.time = 0;
    this.stepCount = 0;
    this.mergedCount = 0;
    this.recompute();
    this.ledger.reset(kineticEnergy(this.bodies), this.pass.potential);
    this.pendingEvents = SimEvent.Reset;
    this.resolveMerges();
  }

  /** Accelerations and potential for the current positions, masses and ε. */
  private recompute(): void {
    computeAccelerations(this.bodies, this.params.eps, this.pass);
  }

  /**
   * Merges every pair closer than the merge radius, if merging is on.
   *
   * The force pass already knows the smallest separation, so the common case
   * (nothing to merge) costs one comparison. A merged body may land within the
   * radius of a third one, hence the loop; it ends because every pass removes
   * at least one body.
   */
  private resolveMerges(): void {
    const { bodies, pass, params } = this;
    if (!params.mergeEnabled) return;
    const radius2 = params.mergeRadius * params.mergeRadius;
    let removed = 0;
    while (pass.minDist2 < radius2) {
      const absorbed = mergeCloseBodies(bodies, params.mergeRadius);
      if (absorbed === 0) break; // only massless pairs are that close
      removed += absorbed;
      this.recompute();
    }
    if (removed === 0) return;
    this.mergedCount += removed;
    this.ledger.rebase(kineticEnergy(bodies), pass.potential);
    this.pendingEvents |= SimEvent.Merge;
  }
}

function checkPositive(name: string, value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a positive finite number, got ${value}`);
  }
  return value;
}

function checkNonNegative(name: string, value: number): number {
  if (!(value >= 0) || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a non-negative finite number, got ${value}`);
  }
  return value;
}
