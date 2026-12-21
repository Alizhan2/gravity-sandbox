import type { Gpu } from './device';

/** Weight of the newest batch in the smoothed step time. */
const SMOOTHING = 0.2;
/** Timestamps that show nothing for a batch that took this long to come back are broken, not merely coarse. */
const IMPLAUSIBLE_MS = 50;

/**
 * Measures the time the GPU spends on a step.
 *
 * With the timestamp-query feature the GPU notes the time at the beginning and
 * at the end of the compute pass. Without it all there is to go by is when the
 * browser reports a batch finished: its time then runs from the moment it was
 * submitted, or the moment the GPU finished the frame before if that is later,
 * and includes the delay of the report.
 */
export class StepTimer {
  /**
   * Smoothed time per step in milliseconds; null until a batch has been
   * measured. A few bodies can take less than the clock resolves: that is 0.
   */
  msPerStep: number | null = null;

  private readonly queries: GPUQuerySet | null;
  private readonly resolved: GPUBuffer;
  private readonly staging: GPUBuffer;
  /** One batch is measured at a time. */
  private busy = false;
  /** Counts resets: a measurement from before one is dropped. */
  private epoch = 0;

  constructor(private readonly gpu: Gpu) {
    const { device } = gpu;
    this.queries = device.features.has('timestamp-query') ? device.createQuerySet({ type: 'timestamp', count: 2 }) : null;
    this.resolved = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.staging = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  }

  /** A new scene: nothing is known about its cost. */
  reset(): void {
    this.epoch++;
    this.msPerStep = null;
  }

  /** Whether the time is that of the GPU alone, without the delay of the report. */
  get isExact(): boolean {
    return this.queries !== null;
  }

  /** Submits a compute pass of `steps` steps, written by `encode`. */
  submit(steps: number, encode: (pass: GPUComputePassEncoder) => void): void {
    const { device } = this.gpu;
    const { queries } = this;
    const measure = !this.busy;
    const encoder = device.createCommandEncoder({ label: 'steps' });
    const pass = encoder.beginComputePass(
      measure && queries
        ? { timestampWrites: { querySet: queries, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } }
        : {},
    );
    encode(pass);
    pass.end();
    if (measure && queries) {
      encoder.resolveQuerySet(queries, 0, 2, this.resolved, 0);
      encoder.copyBufferToBuffer(this.resolved, 0, this.staging, 0, 16);
    }
    device.queue.submit([encoder.finish()]);
    if (!measure) return;

    this.busy = true;
    const { epoch } = this;
    Promise.all([this.waitForQueue(), queries ? this.readTimestamps() : null]).then(
      ([wall, stamped]) => {
        this.busy = false;
        const ms = stamped === null || (stamped === 0 && wall > IMPLAUSIBLE_MS) ? wall : stamped;
        if (epoch === this.epoch) this.record(ms / steps);
      },
      this.gpu.failWith,
    );
  }

  private record(ms: number): void {
    // Browsers coarsen the timestamps (Chrome to 0.1 ms), so a short batch can come out as 0: still right on average.
    this.msPerStep = this.msPerStep === null ? ms : this.msPerStep + SMOOTHING * (ms - this.msPerStep);
  }

  private async readTimestamps(): Promise<number> {
    await this.staging.mapAsync(GPUMapMode.READ);
    const [begin, end] = new BigUint64Array(this.staging.getMappedRange());
    this.staging.unmap();
    // Nanoseconds. A GPU clock that restarts in between would give a negative time.
    return Math.max(0, Number(end - begin) / 1e6);
  }

  private async waitForQueue(): Promise<number> {
    const submitted = performance.now();
    await this.gpu.device.queue.onSubmittedWorkDone();
    return performance.now() - Math.max(submitted, this.gpu.finishedAt);
  }
}
