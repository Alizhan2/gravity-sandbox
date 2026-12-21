import type { BodyView } from '../physics/bodies';
import { coreRadius, flareAlpha } from '../render/stars';

/**
 * Bodies per tile of the force pass, and invocations per workgroup. 64 is
 * within the limits every WebGPU device guarantees (256 invocations, 16 KiB of
 * shared memory; a tile takes 1 KiB).
 */
export const TILE = 64;

/** struct Params { tiles: u32, n: u32, eps2: f32, dt: f32, hole: f32 }, and room to spare. */
const PARAMS_BYTES = 32;
const VEC4 = 16;
const VEC2 = 8;
/** Slots allocated beyond the bodies of a scene, for stars placed by hand. */
const SPARE_SLOTS = 1024;

/** Slots taken up by n bodies: the count padded to whole tiles. */
export function paddedCount(n: number): number {
  return Math.ceil(n / TILE) * TILE;
}

/** Bodies as the shaders read them: (x, y, m, 0), (vx, vy) and (core radius, flare opacity), in float32. */
export function packBodies({ n, x, y, vx, vy, m }: BodyView): Record<'position' | 'velocity' | 'look', Float32Array<ArrayBuffer>> {
  const position = new Float32Array(4 * n);
  const velocity = new Float32Array(2 * n);
  const look = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    position[4 * i] = x[i];
    position[4 * i + 1] = y[i];
    position[4 * i + 2] = m[i];
    velocity[2 * i] = vx[i];
    velocity[2 * i + 1] = vy[i];
    look[2 * i] = coreRadius(m[i]);
    look[2 * i + 1] = flareAlpha(m[i]);
  }
  return { position, velocity, look };
}

/**
 * The state of the simulation in GPU memory, as float32:
 *
 *   position  (x, y, m, hole)   velocity  (vx, vy)
 *   field     (ax, ay, φ, –)    look      (core radius in px, flare opacity)
 *
 * Bodies occupy slots [0, n). The force pass runs over whole tiles, so the
 * slots up to the next multiple of TILE must hold zero mass: WebGPU hands out
 * zeroed buffers, nothing ever writes there before a body does, and bodies are
 * never removed (merging is CPU only).
 *
 * In a scene with a black hole, `hole` is 1 for body 0 and for every body it has
 * swallowed: those keep their slot and travel with it, see capture in kick.wgsl.
 */
export class GpuBodies {
  n: number;
  /** Whether any body is heavy enough for the wide glow. */
  hasFlares = false;
  /** Replaced when the store grows: compare them to notice. */
  position!: GPUBuffer;
  velocity!: GPUBuffer;
  field!: GPUBuffer;
  look!: GPUBuffer;
  readonly params: GPUBuffer;

  private capacity = 0;

  constructor(
    private readonly device: GPUDevice,
    bodies: BodyView,
    /** Schwarzschild radius of body 0, or 0 if it is no black hole. */
    readonly holeRadius = 0,
  ) {
    this.n = bodies.n;
    this.params = device.createBuffer({
      label: 'params',
      size: PARAMS_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.allocate(paddedCount(bodies.n + SPARE_SLOTS));
    this.write(0, bodies);
    if (holeRadius > 0) device.queue.writeBuffer(this.position, 12, new Float32Array([1]));
  }

  /** Most bodies the buffers of this device can hold. */
  static maxBodies({ limits }: GPUDevice): number {
    const bytes = Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize);
    return Math.floor(bytes / VEC4 / TILE) * TILE;
  }

  /** Workgroups per pass, and tiles each of them goes through. */
  get tiles(): number {
    return paddedCount(this.n) / TILE;
  }

  /** Uploads what the shaders need to know: call after a change of n, ε or dt. */
  setParams(eps: number, dt: number): void {
    const data = new ArrayBuffer(PARAMS_BYTES);
    new Uint32Array(data, 0, 2).set([this.tiles, this.n]);
    new Float32Array(data, 8, 3).set([eps * eps, dt, this.holeRadius]);
    this.device.queue.writeBuffer(this.params, 0, data);
  }

  /** Appends bodies in the next free slots. */
  append(bodies: BodyView): void {
    const n = this.n + bodies.n;
    if (paddedCount(n) > this.capacity) this.grow(paddedCount(Math.max(n, 2 * this.capacity)));
    const first = this.n;
    this.n = n;
    this.write(first, bodies);
  }

  /** Replaces all velocities. */
  setVelocities(bodies: BodyView): void {
    this.device.queue.writeBuffer(this.velocity, 0, packBodies(bodies).velocity);
  }

  /** Buffers are released once the work already submitted is done with them. */
  destroy(): void {
    for (const buffer of [this.position, this.velocity, this.field, this.look, this.params]) buffer.destroy();
  }

  private write(first: number, bodies: BodyView): void {
    const { queue } = this.device;
    const { position, velocity, look } = packBodies(bodies);
    queue.writeBuffer(this.position, first * VEC4, position);
    queue.writeBuffer(this.velocity, first * VEC2, velocity);
    queue.writeBuffer(this.look, first * VEC2, look);
    for (let i = 0; i < bodies.n; i++) if (look[2 * i + 1] > 0) this.hasFlares = true;
  }

  private allocate(capacity: number): void {
    const create = (label: string, stride: number): GPUBuffer =>
      this.device.createBuffer({
        label,
        size: capacity * stride,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
      });
    this.capacity = capacity;
    this.position = create('position', VEC4);
    this.velocity = create('velocity', VEC2);
    this.field = create('field', VEC4);
    this.look = create('look', VEC2);
  }

  /** Moves to larger buffers. The field is not carried over: it is due for a new force pass anyway. */
  private grow(capacity: number): void {
    const { position, velocity, field, look, n } = this;
    this.allocate(capacity);
    const encoder = this.device.createCommandEncoder({ label: 'grow' });
    encoder.copyBufferToBuffer(position, 0, this.position, 0, n * VEC4);
    encoder.copyBufferToBuffer(velocity, 0, this.velocity, 0, n * VEC2);
    encoder.copyBufferToBuffer(look, 0, this.look, 0, n * VEC2);
    this.device.queue.submit([encoder.finish()]);
    for (const buffer of [position, velocity, field, look]) buffer.destroy();
  }
}
