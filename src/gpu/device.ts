/** Time after which a browser that does not answer the request for a GPU is taken to have none. */
const REQUEST_TIMEOUT_MS = 5000;

/**
 * Frames that may be submitted and not finished. One would leave the GPU idle
 * between the frames; more only add delay between the mouse and the picture.
 */
const MAX_PENDING_FRAMES = 3;

/**
 * The GPU, with what the physics and the renderer share: one device, so that
 * the bodies are drawn straight from the buffers they are computed in.
 */
export class Gpu {
  /** Why the device can no longer be used; null while it works. */
  failure: string | null = null;
  /** Called once, when `failure` is set. */
  onFailure: (reason: string) => void = () => {};
  /** performance.now() when the GPU last reported a frame finished. */
  finishedAt = 0;

  private pendingFrames = 0;

  private constructor(
    readonly device: GPUDevice,
    /** No graphics hardware: the browser emulates WebGPU on the CPU, far slower than the worker is. */
    readonly isSoftware: boolean,
  ) {
    void device.lost.then(({ message }) => {
      const detail = message.replace(/\.$/, '');
      this.fail(`the GPU device was lost${detail ? ` (${detail})` : ''}`);
    });
    // Validation or memory errors mean the results cannot be trusted any more.
    // The browser logs them to the console as well.
    device.onuncapturederror = ({ error }) => this.fail(error.message);
  }

  /** Asks the browser for a GPU. Rejects with an explanation fit for the user if there is none. */
  static async request(): Promise<Gpu> {
    // Undefined in browsers without WebGPU and on pages without HTTPS, whatever the type says.
    const api = navigator.gpu as GPU | undefined;
    if (!api) throw new Error('this browser has no WebGPU');
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('the browser did not answer the request for a GPU')), REQUEST_TIMEOUT_MS);
    });
    const open = async (): Promise<Gpu> => {
      const adapter = await api.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) throw new Error('the browser offers no WebGPU adapter');
      // The default limits are enough by far (see GpuBodies.maxBodies); timestamps are optional.
      const requiredFeatures: GPUFeatureName[] = adapter.features.has('timestamp-query') ? ['timestamp-query'] : [];
      return new Gpu(await adapter.requestDevice({ requiredFeatures }), adapter.info.isFallbackAdapter);
    };
    return Promise.race([open(), timeout]);
  }

  /** The GPU is too far behind to be given another frame: skip this one. */
  get saturated(): boolean {
    return this.pendingFrames >= MAX_PENDING_FRAMES;
  }

  /** Call after the last submission of a frame. */
  frameSubmitted(): void {
    this.pendingFrames++;
    const done = (): void => {
      this.pendingFrames--;
      this.finishedAt = performance.now();
    };
    this.device.queue.onSubmittedWorkDone().then(done, done);
  }

  /** For errors out of asynchronous work on the device. */
  readonly failWith = (error: unknown): void => {
    // Losing the device aborts all pending reads. The loss itself, which has the better explanation, is on its way.
    if (error instanceof DOMException && error.name === 'AbortError') return;
    this.fail(error instanceof Error ? error.message : String(error));
  };

  fail(reason: string): void {
    if (this.failure !== null) return;
    this.failure = reason;
    this.onFailure(reason);
  }
}
