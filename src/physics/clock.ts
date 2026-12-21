/** Integrator steps per second of wall-clock time at speed 1. */
export const BASE_STEPS_PER_SECOND = 60;

/**
 * Longest wall-clock interval accounted for at once: 100 ms, but at least two
 * steps (in slow motion they are further apart). A longer gap is a stall
 * (debugger, machine asleep), not time the simulation should try to make up.
 */
const MAX_GAP_SECONDS = 0.1;
const MIN_GAP_STEPS = 2;

/**
 * Time one slice may spend integrating, in milliseconds. Between slices the
 * worker looks at its messages, so this (or one step, if that takes longer)
 * bounds how long a command waits.
 */
const SLICE_MS = 8;

/** Debt that may be carried from slice to slice before the clock gives up on it: 50 ms, but at least two steps. */
const MAX_DEBT_SECONDS = 0.05;
const MIN_DEBT_STEPS = 2;
/** While behind, at most this much of the debt is left to the display to extrapolate over, in steps. */
const MAX_SHOWN_DEBT = 3;

/** Weight of the newest slice in the smoothed pace. */
const PACE_SMOOTHING = 0.25;

/**
 * Turns wall-clock time into a whole number of fixed integrator steps.
 *
 * The integrator always advances by the same dt, so the physics cannot depend
 * on timers or on the display. An accumulator collects the steps owed,
 *
 *   owed += elapsed · 60 · speed,
 *
 * whole steps are run in slices of bounded length, and the rest is carried
 * over. A short hitch is caught up with; when the machine cannot keep up at
 * all, the debt stops growing at MAX_DEBT and the excess is forgotten: the
 * simulation runs slower than asked instead of ever further behind.
 *
 * `dueAt` and `rate` tell the display how simulation and wall-clock time are
 * related, so that it can show a position for any moment: at time t the
 * simulation should be rate · (t − dueAt) steps past the current state. While
 * the machine keeps up this is one straight line in t, whenever the steps were
 * actually computed, and motion is smooth at any refresh rate.
 */
export class StepClock {
  /** Wall-clock time spent inside step() so far, in milliseconds. */
  busyMs = 0;

  private speed = 1;
  /** Steps owed to the simulation at time `accountedAt`. */
  private owed = 0;
  /** Wall-clock time up to which steps have been accounted for. */
  private accountedAt = 0;
  /** The machine cannot keep up: steps are being dropped. */
  private behind = false;
  /** Steps per second achieved while behind. */
  private pace = 0;

  /** @param now millisecond timer */
  constructor(private readonly now: () => number) {}

  /** Starts time at the present state: nothing is owed for the past. */
  start(): void {
    this.accountedAt = this.now();
    this.owed = 0;
    this.behind = false;
  }

  /** Changes the speed multiplier; time until now still counts at the old one. */
  setSpeed(speed: number): void {
    this.accrue(this.now());
    this.speed = speed;
  }

  /** Steps per second the simulation is advancing at: 60 · speed, or what the machine manages. */
  get rate(): number {
    return this.behind ? this.pace : this.nominalRate;
  }

  /** Wall-clock time the current state belongs to. */
  get dueAt(): number {
    // Behind schedule the debt hovers at its limit, and the display stays that far
    // ahead: a constant distance, so that falling behind and recovering are smooth.
    const shown = this.behind ? Math.min(this.owed, MAX_SHOWN_DEBT) : this.owed;
    return this.accountedAt - (1000 * shown) / this.rate;
  }

  /** Milliseconds until the next step is due; 0 if one is due already. */
  get delay(): number {
    if (this.owed >= 1) return 0;
    const wait = (1000 * (1 - this.owed)) / this.nominalRate - (this.now() - this.accountedAt);
    return Math.max(1, Math.ceil(wait));
  }

  /** Runs one slice: calls `step` for the steps that are due, as far as they fit. Returns how many ran. */
  run(step: () => void): number {
    const previous = this.accountedAt;
    const begin = this.now();
    this.accrue(begin);
    const due = Math.floor(this.owed);
    if (due === 0) return 0;

    let done = 0;
    let end = begin;
    while (done < due && end - begin < SLICE_MS) {
      step();
      done++;
      end = this.now();
    }
    this.busyMs += end - begin;
    this.owed -= done;
    this.accrue(end);
    this.settle(done, end - begin, end - previous);
    return done;
  }

  /**
   * Hands out the steps that are due, but at most `limit`, to a caller that
   * runs them elsewhere (the GPU) and knows how many it can take on. Counts
   * them as done.
   */
  take(limit: number): number {
    const previous = this.accountedAt;
    this.accrue(this.now());
    const steps = Math.min(Math.floor(this.owed), limit);
    if (steps === 0) return 0;
    this.owed -= steps;
    const elapsed = this.accountedAt - previous;
    this.settle(steps, elapsed, elapsed);
    return steps;
  }

  private get nominalRate(): number {
    return BASE_STEPS_PER_SECOND * this.speed;
  }

  /**
   * After `done` steps: caps the debt and keeps track of the pace while behind.
   * The steps took `busy` ms; `elapsed` ms went by since the ones before them.
   */
  private settle(done: number, busy: number, elapsed: number): void {
    const maxDebt = Math.max(MIN_DEBT_STEPS, MAX_DEBT_SECONDS * this.nominalRate);
    if (this.owed > maxDebt) {
      this.owed = maxDebt;
      if (!this.behind) {
        this.behind = true;
        this.pace = (1000 * done) / busy;
      }
    } else if (this.owed < 1) {
      this.behind = false;
    }
    if (this.behind) this.pace += PACE_SMOOTHING * ((1000 * done) / elapsed - this.pace);
  }

  private accrue(now: number): void {
    const elapsed = Math.max(now - this.accountedAt, 0) / 1000;
    const maxSteps = Math.max(MIN_GAP_STEPS, MAX_GAP_SECONDS * this.nominalRate);
    this.owed += Math.min(elapsed * this.nominalRate, maxSteps);
    this.accountedAt = now;
  }
}
