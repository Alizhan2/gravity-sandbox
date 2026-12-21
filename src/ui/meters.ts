/** Smoothing time constant of the frame-time average, in milliseconds. */
const SMOOTHING_MS = 500;
/** A gap this long means the tab was hidden, not that a frame was slow. */
const PAUSE_GAP_MS = 1000;

/**
 * Frames-per-second meter. It keeps an exponential moving average of the frame
 * time (not of its reciprocal, so the result is the true mean frame rate) with
 * a time constant that does not depend on the refresh rate.
 */
export class FpsMeter {
  private last = Number.NaN;
  private frameMs = 0;

  /** Call once per rendered frame with the requestAnimationFrame timestamp. */
  tick(now: number): void {
    const dt = now - this.last;
    this.last = now;
    if (!(dt > 0) || dt > PAUSE_GAP_MS) return;
    if (this.frameMs === 0) {
      this.frameMs = dt;
    } else {
      this.frameMs += (1 - Math.exp(-dt / SMOOTHING_MS)) * (dt - this.frameMs);
    }
  }

  /** Smoothed frame rate; 0 until two frames have been seen. */
  get fps(): number {
    return this.frameMs > 0 ? 1000 / this.frameMs : 0;
  }
}

/** Window over which StepMeter averages, in milliseconds. */
const STEP_WINDOW_MS = 500;

/**
 * Integrator steps per wall-clock second and the time one of them takes, from
 * the running totals the physics reports, averaged over fixed windows. The
 * rate falls below the nominal one when the machine cannot keep up.
 */
export class StepMeter {
  /** Rate over the last complete window; 0 until one has passed. */
  stepsPerSecond = 0;
  /** Mean time per step over the last window that had any; 0 before the first step. */
  msPerStep = 0;

  private lastCall = Number.NaN;
  private windowStart = 0;
  private startSteps = 0;
  private startMs = 0;

  /** Call once per frame with the totals so far and the frame's timestamp. */
  update(totalSteps: number, totalStepMs: number, now: number): void {
    // First call, or back from a hidden tab: the gap says nothing about the rate.
    const restart = !(now - this.lastCall <= PAUSE_GAP_MS);
    this.lastCall = now;
    const elapsed = now - this.windowStart;
    if (!restart && elapsed < STEP_WINDOW_MS) return;

    const steps = totalSteps - this.startSteps;
    if (!restart) {
      this.stepsPerSecond = (steps * 1000) / elapsed;
      if (steps > 0) this.msPerStep = (totalStepMs - this.startMs) / steps;
    }
    this.windowStart = now;
    this.startSteps = totalSteps;
    this.startMs = totalStepMs;
  }
}
