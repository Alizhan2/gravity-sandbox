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

/** Window over which RateMeter averages, in milliseconds. */
const RATE_WINDOW_MS = 500;

/**
 * Events per second, averaged over fixed windows: used for the integrator
 * steps actually taken per wall-clock second, which falls below the nominal
 * rate when the machine cannot keep up.
 */
export class RateMeter {
  /** Rate over the last complete window; 0 until one has passed. */
  rate = 0;

  private windowStart = Number.NaN;
  private count = 0;

  /** Records `count` events that happened by time `now` (milliseconds). */
  add(count: number, now: number): void {
    if (Number.isNaN(this.windowStart)) this.windowStart = now;
    this.count += count;
    const elapsed = now - this.windowStart;
    if (elapsed < RATE_WINDOW_MS) return;
    this.rate = (this.count * 1000) / elapsed;
    this.count = 0;
    this.windowStart = now;
  }
}
