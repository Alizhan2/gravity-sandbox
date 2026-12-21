/**
 * Body storage as a structure of arrays.
 *
 * Seven Float64Array views — x, y, vx, vy, ax, ay, m — are laid out back to
 * back in ONE buffer:
 *
 *   [ x: capacity | y: capacity | vx | vy | ax | ay | m: capacity ]
 *
 * Keeping everything in a single buffer means the whole state can be moved or
 * shared in one piece: pass an existing (Shared)ArrayBuffer to the constructor
 * to wrap it instead of allocating a new one. The renderer does not look at
 * this store while the physics is writing to it; it gets snapshots (snapshot.ts).
 *
 * Units are dimensionless N-body units (G = 1); only indices [0, n) are live.
 */

/** Scalar fields stored per body: x, y, vx, vy, ax, ay, m. */
export const FIELDS_PER_BODY = 7;

const DEFAULT_CAPACITY = 1024;

/** Read access to what drawing needs of the bodies: the store itself, or a snapshot of it. */
export interface BodyView {
  readonly n: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly m: Float64Array;
}

export class Bodies {
  /** Number of live bodies; they occupy indices [0, n). */
  n: number;

  /*
   * The buffer and its views are replaced whenever the store grows, so read
   * them through the store (`bodies.x`) after any add(); never keep a view
   * across one.
   */
  capacity!: number;
  buffer!: ArrayBufferLike;
  x!: Float64Array;
  y!: Float64Array;
  vx!: Float64Array;
  vy!: Float64Array;
  ax!: Float64Array;
  ay!: Float64Array;
  m!: Float64Array;

  /**
   * @param capacity number of bodies the buffer has room for
   * @param buffer   existing (Shared)ArrayBuffer to wrap; allocated if omitted
   * @param n        number of live bodies already present in `buffer`
   */
  constructor(capacity: number = DEFAULT_CAPACITY, buffer?: ArrayBufferLike, n = 0) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`Bodies capacity must be a positive integer, got ${capacity}`);
    }
    if (!Number.isInteger(n) || n < 0 || n > capacity) {
      throw new RangeError(`Bodies count ${n} does not fit capacity ${capacity}`);
    }
    this.attach(capacity, buffer ?? new ArrayBuffer(Bodies.byteLength(capacity)));
    this.n = n;
  }

  /** Bytes needed to store `capacity` bodies. */
  static byteLength(capacity: number): number {
    return capacity * FIELDS_PER_BODY * Float64Array.BYTES_PER_ELEMENT;
  }

  /** Appends a body with zero acceleration and returns its index. */
  add(x: number, y: number, vx: number, vy: number, m: number): number {
    if (this.n === this.capacity) this.reserve(this.capacity * 2);
    const i = this.n++;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.ax[i] = 0;
    this.ay[i] = 0;
    this.m[i] = m;
    return i;
  }

  /**
   * Removes body `i` in O(1) by moving the last body into its slot.
   * Order is not preserved: the body that was last now has index `i`.
   */
  remove(i: number): void {
    if (!Number.isInteger(i) || i < 0 || i >= this.n) {
      throw new RangeError(`Cannot remove body ${i}: store holds ${this.n}`);
    }
    const last = --this.n;
    if (i === last) return;
    this.x[i] = this.x[last];
    this.y[i] = this.y[last];
    this.vx[i] = this.vx[last];
    this.vy[i] = this.vy[last];
    this.ax[i] = this.ax[last];
    this.ay[i] = this.ay[last];
    this.m[i] = this.m[last];
  }

  /** Removes every body; capacity is kept. */
  clear(): void {
    this.n = 0;
  }

  /** Replaces the contents with a copy of `source`; the two stores stay independent. */
  copyFrom(source: Bodies): void {
    // Nothing of the old contents survives, so there is nothing to carry over when growing.
    this.n = 0;
    this.reserve(source.n);
    const from = source.fields();
    this.fields().forEach((field, k) => field.set(from[k].subarray(0, source.n)));
    this.n = source.n;
  }

  /**
   * Ensures room for at least `minCapacity` bodies. Growing allocates a new
   * buffer of the same kind (shared stays shared) and copies the live bodies.
   */
  reserve(minCapacity: number): void {
    if (minCapacity <= this.capacity) return;
    const fields = this.fields();
    const bytes = Bodies.byteLength(minCapacity);
    const shared = typeof SharedArrayBuffer !== 'undefined' && this.buffer instanceof SharedArrayBuffer;
    this.attach(minCapacity, shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes));
    this.fields().forEach((field, k) => field.set(fields[k].subarray(0, this.n)));
  }

  /** Points the seven views at `buffer`, laid out for `capacity` bodies. */
  private attach(capacity: number, buffer: ArrayBufferLike): void {
    if (buffer.byteLength < Bodies.byteLength(capacity)) {
      throw new RangeError(
        `Buffer of ${buffer.byteLength} bytes cannot hold ${capacity} bodies ` +
          `(${Bodies.byteLength(capacity)} bytes needed)`,
      );
    }
    const stride = capacity * Float64Array.BYTES_PER_ELEMENT;
    const view = (field: number): Float64Array => new Float64Array(buffer, field * stride, capacity);
    this.capacity = capacity;
    this.buffer = buffer;
    this.x = view(0);
    this.y = view(1);
    this.vx = view(2);
    this.vy = view(3);
    this.ax = view(4);
    this.ay = view(5);
    this.m = view(6);
  }

  private fields(): Float64Array[] {
    return [this.x, this.y, this.vx, this.vy, this.ax, this.ay, this.m];
  }
}
