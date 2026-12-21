import type { GpuBodies } from './bodies';

/** The state of the bodies as float32, on its way through a mapped buffer. */
export interface StateData {
  n: number;
  /** x, y, m, hole */
  position: Float32Array;
  /** vx, vy */
  velocity: Float32Array;
  /** ax, ay, φ, – */
  field: Float32Array;
}

/** Bytes per body: position 16, field 16, velocity 8. */
const BYTES = 40;
/** Staging buffers kept for reuse. */
const POOL = 4;

/** A copy of the state that has been, or is about to be, submitted. */
export interface PendingRead {
  buffer: GPUBuffer;
  n: number;
}

/**
 * Brings the state of the bodies back to the CPU without ever waiting for the
 * GPU: a copy into a mappable staging buffer goes along with the other work,
 * and the callback runs when the GPU has got there, some frames later.
 */
export class Readback {
  private readonly free: GPUBuffer[] = [];
  private last: Promise<void> = Promise.resolve();
  /** Reads that have not been delivered. */
  pending = 0;

  constructor(private readonly device: GPUDevice) {}

  /** Records the copy. The encoder has to be submitted before read(). */
  copy(encoder: GPUCommandEncoder, bodies: GpuBodies): PendingRead {
    const { n } = bodies;
    let buffer = this.free.pop();
    // Never empty: mapping a range of zero bytes is fine, a buffer of zero bytes is not worth the special case.
    if (!buffer || buffer.size < BYTES * n) {
      buffer?.destroy();
      buffer = this.device.createBuffer({
        label: 'readback',
        size: BYTES * Math.max(1, n),
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
    }
    encoder.copyBufferToBuffer(bodies.position, 0, buffer, 0, 16 * n);
    encoder.copyBufferToBuffer(bodies.field, 0, buffer, 16 * n, 16 * n);
    encoder.copyBufferToBuffer(bodies.velocity, 0, buffer, 32 * n, 8 * n);
    return { buffer, n };
  }

  /** Delivers the copy to `use`, in the order of the calls. The data are only valid during the callback. */
  read({ buffer, n }: PendingRead, use: (data: StateData) => void): Promise<void> {
    this.pending++;
    const mapped = buffer.mapAsync(GPUMapMode.READ, 0, BYTES * n);
    this.last = Promise.all([mapped, this.last]).then(() => {
      this.pending--;
      const bytes = buffer.getMappedRange(0, BYTES * n);
      use({
        n,
        position: new Float32Array(bytes, 0, 4 * n),
        field: new Float32Array(bytes, 16 * n, 4 * n),
        velocity: new Float32Array(bytes, 32 * n, 2 * n),
      });
      buffer.unmap();
      if (this.free.length < POOL) this.free.push(buffer);
      else buffer.destroy();
    });
    return this.last;
  }
}
