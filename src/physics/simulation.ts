import { captureBodies } from './blackHole';
import { Bodies } from './bodies';
import { kineticEnergy } from './energy';
import { computeAccelerations, createForcePass } from './forces';
import { leapfrogStep } from './integrator';
import { EnergyLedger } from './ledger';
import { maxRelativeDrift, mergeCloseBodies } from './merge';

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
 *
 * How each one is kept out of the error is the ledger's business: see
 * EnergyLedger for why some move E₀ by the jump and others restart it.
 */
export const SimEvent = {
  /** New scene: the energy reference and the history start again. */
  Reset: 1,
  /** A body was added: E₀ moves by its energy. */
  BodyAdded: 2,
  /** A body was removed: E₀ restarts at the energy of what is left. */
  BodyRemoved: 4,
  /** Bodies merged: E₀ restarts at the energy of the merged system. */
  Merge: 8,
  /** Softening length changed: a different potential; E₀ moves by the change of U. */
  Softening: 16,
  /** Time step changed: E is continuous, but the integrator is a new one; E₀ restarts. */
  TimeStep: 32,
} as const;

/** One point of the energy-error history. Plain data: it can cross a worker boundary. */
export interface EnergySample {
  /** Simulation time of the sample. */
  time: number;
  /** Total energy E = T + U. */
  energy: number;
  /** Current relative energy error, measured since the last event that restarted E₀. */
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

  /** Schwarzschild radius of body 0 if the scene has a black hole, otherwise 0. */
  holeRadius = 0;
  /** Bodies the black hole has swallowed since the scene was loaded. */
  capturedCount = 0;

  private readonly params: SimulationParams;
  private readonly pass = createForcePass();
  private pendingEvents = 0;

  constructor(params: Partial<SimulationParams> = {}, bodies: Bodies = new Bodies()) {
    this.bodies = bodies;
    this.params = { ...DEFAULT_PARAMS, ...validated(params) };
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
    const captured = leapfrogStep(bodies, this.params.dt, this.params.eps, pass, this.holeRadius);
    this.time += this.params.dt;
    this.stepCount++;
    // U came out of the force pass for free; T is one O(n) sweep.
    if (captured > 0) {
      // The energy of what fell in is gone: an inelastic merger like any other.
      this.capturedCount += captured;
      this.ledger.rereference(kineticEnergy(bodies), pass.potential);
      this.pendingEvents |= SimEvent.Merge;
    } else {
      this.ledger.observe(kineticEnergy(bodies), pass.potential);
    }
    // Positions and velocities are synchronised here, so merging is well defined.
    // It acts on every pair that touched during the step, not only at its end.
    this.resolveMerges(this.params.dt);
  }

  /** Adds a body. With merging on it may be absorbed at once by a body it lands on. */
  addBody(x: number, y: number, vx: number, vy: number, m: number): void {
    this.edit(SimEvent.BodyAdded, (bodies) => {
      bodies.add(x, y, vx, vy, m);
      if (this.holeRadius > 0) this.capturedCount += captureBodies(bodies, this.holeRadius, 0);
    });
  }

  /** Removes body `i`; the last body takes its index. */
  removeBody(i: number): void {
    this.bodies.remove(i);
    this.recompute();
    this.ledger.rereference(kineticEnergy(this.bodies), this.pass.potential);
    this.pendingEvents |= SimEvent.BodyRemoved;
  }

  /**
   * Applies an arbitrary change to the bodies as a non-Hamiltonian event that
   * the system carries on through: accelerations are recomputed and the energy
   * jump is moved into E₀.
   */
  edit(event: number, change: (bodies: Bodies) => void): void {
    change(this.bodies);
    this.recompute();
    this.ledger.rebase(kineticEnergy(this.bodies), this.pass.potential);
    this.pendingEvents |= event;
    this.resolveMerges();
  }

  /**
   * Replaces the scene: clears the bodies, lets `fill` write new ones, applies
   * the parameters the scene comes with (the others keep their values), and
   * restarts time and the energy reference. With a `holeRadius` the first body
   * is a black hole.
   */
  load(fill: (bodies: Bodies) => void, params: Partial<SimulationParams> = {}, holeRadius = 0): void {
    Object.assign(this.params, validated(params));
    this.holeRadius = checkNonNegative('holeRadius', holeRadius);
    this.bodies.clear();
    fill(this.bodies);
    this.restart();
  }

  /**
   * Changes the time step. State is synchronised between steps, so E does not
   * jump, but from here on a different integrator is at work: the error is
   * measured from this moment, so that it shows the error of the new step.
   */
  setDt(dt: number): void {
    checkPositive('dt', dt);
    if (dt === this.params.dt) return;
    this.params.dt = dt;
    this.ledger.rereference(this.ledger.kinetic, this.ledger.potential);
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
    this.capturedCount = 0;
    this.recompute();
    this.ledger.reset(kineticEnergy(this.bodies), this.pass.potential);
    this.pendingEvents = SimEvent.Reset;
    this.resolveMerges();
  }

  /** Accelerations and potential for the current positions, masses and ε. */
  private recompute(): void {
    computeAccelerations(this.bodies, this.params.eps, this.pass, this.holeRadius);
  }

  /**
   * Merges every pair closer than the merge radius, if merging is on.
   *
   * After a step (`sweepDt` = its length) "closer" means the closest approach
   * during that step; after any other change it means the separation now.
   *
   * The force pass already knows the smallest separation, so the common case
   * (nothing to merge) costs one O(n) sweep and a comparison. A merged body
   * may land within the radius of a third one, hence the loop; it ends because
   * every pass removes at least one body.
   */
  private resolveMerges(sweepDt = 0): void {
    const { bodies, pass, params } = this;
    if (!params.mergeEnabled) return;
    const radius = params.mergeRadius;
    const radius2 = radius * radius;
    // No pair can have touched during the step unless it ends it this close.
    const reach = radius + (sweepDt > 0 ? maxRelativeDrift(bodies, sweepDt) : 0);
    if (pass.minDist2 >= reach * reach) return;

    let removed = 0;
    let absorbed = mergeCloseBodies(bodies, radius, sweepDt);
    while (absorbed > 0) {
      removed += absorbed;
      this.recompute();
      // The merged bodies have not moved since they were made: no sweep.
      absorbed = pass.minDist2 < radius2 ? mergeCloseBodies(bodies, radius) : 0;
    }
    if (removed === 0) return;
    this.mergedCount += removed;
    this.ledger.rereference(kineticEnergy(bodies), pass.potential);
    this.pendingEvents |= SimEvent.Merge;
  }
}

/** The given parameters, checked; throws before anything has been changed. */
function validated(params: Partial<SimulationParams>): Partial<SimulationParams> {
  const checked: Partial<SimulationParams> = {};
  if (params.dt !== undefined) checked.dt = checkPositive('dt', params.dt);
  if (params.eps !== undefined) checked.eps = checkNonNegative('eps', params.eps);
  if (params.mergeRadius !== undefined) checked.mergeRadius = checkNonNegative('mergeRadius', params.mergeRadius);
  if (params.mergeEnabled !== undefined) checked.mergeEnabled = params.mergeEnabled;
  return checked;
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
