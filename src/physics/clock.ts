/** Integrator steps per second of wall-clock time at speed 1. */
export const BASE_STEPS_PER_SECOND = 60;

/**
 * Longest wall-clock interval one frame may account for, in seconds. A longer
 * gap is a stall (tab in the background, debugger, a hitch), not time the
 * simulation should try to make up.
 */
const MAX_FRAME_SECONDS = 0.1;

/**
 * Time one frame may spend integrating, in milliseconds. About one 120 Hz
 * frame: when the steps owed do not fit, the rest is dropped and the
 * simulation runs slower than real time instead of the frame rate collapsing.
 */
const STEP_BUDGET_MS = 8;

/** Hard cap on steps per frame, independent of the timer. */
const MAX_STEPS_PER_FRAME = 240;

/**
 * Turns wall-clock time into a whole number of fixed integrator steps.
 *
 * The integrator always advances by the same dt, so the physics cannot depend
 * on the frame rate; what the display rate changes is only how the steps are
 * spread over frames. An accumulator collects the steps owed,
 *
 *   owed += elapsed · 60 · speed,
 *
 * the whole part is run and the fraction is carried to the next frame: a
 * 120 Hz display runs a step every other frame, a 30 Hz one two per frame, and
 * both integrate 60·speed steps per second.
 *
 * Per-frame work is capped by a time budget and a step count. Steps that do
 * not fit are forgotten rather than queued — queuing them would make the next
 * frame even later (the "spiral of death").
 */
export class StepClock {
  /** Simulation speed multiplier: steps per second = 60 · speed. */
  speed = 1;

  /** Steps owed to the simulation; in [0, 1) between frames. */
  private owed = 0;

  /** @param now millisecond timer, injectable for tests */
  constructor(private readonly now: () => number = () => performance.now()) {}

  get stepsPerSecond(): number {
    return BASE_STEPS_PER_SECOND * this.speed;
  }

  /**
   * Fraction of a step that wall-clock time is ahead of the simulation state,
   * in [0, 1). The renderer extrapolates by it so motion stays smooth when
   * frames and steps do not line up.
   */
  get lead(): number {
    return this.owed;
  }

  /**
   * Accounts for `elapsedSeconds` of wall-clock time, calls `step` for every
   * step that is due and fits the budget, and returns how many steps ran.
   */
  tick(elapsedSeconds: number, step: () => void): number {
    const elapsed = Math.min(Math.max(elapsedSeconds, 0), MAX_FRAME_SECONDS);
    this.owed += elapsed * this.stepsPerSecond;
    const due = Math.floor(this.owed);
    // Keep only the fraction: steps that are due but do not get run below are dropped.
    this.owed -= due;

    const limit = Math.min(due, MAX_STEPS_PER_FRAME);
    const deadline = this.now() + STEP_BUDGET_MS;
    let done = 0;
    while (done < limit) {
      step();
      done++;
      if (this.now() >= deadline) break;
    }
    return done;
  }

  /** Forgets the carried fraction (after a pause or when the tab comes back). */
  reset(): void {
    this.owed = 0;
  }
}
