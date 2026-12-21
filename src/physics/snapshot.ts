import type { BodyView } from './bodies';

/** Everything besides the bodies that belongs to one published state. */
export interface SnapshotInfo {
  /** Number of the last command that is reflected in this state. */
  ack: number;
  /** Number of the load command that made this scene. */
  scene: number;
  /** Radius of the circle about the origin the scene should be shown with. */
  viewRadius: number;
  /** Bodies in the snapshot. */
  n: number;
  /** Simulation time. */
  time: number;
  /** Integrator steps since the scene was loaded. */
  stepCount: number;
  /** Wall-clock time (epoch milliseconds) this state belongs to, see StepClock. */
  dueAt: number;
  /** Steps per second the simulation is advancing at; 0 while time stands still. */
  rate: number;
  /** Simulation parameters in force. */
  dt: number;
  eps: number;
  mergeEnabled: number; // 0 or 1
  mergeRadius: number;
  speed: number;
  /** Schwarzschild radius of body 0 if it is a black hole, otherwise 0. */
  holeRadius: number;
  /** Bodies it has swallowed. */
  captured: number;
  /** Steps taken since start-up, over all scenes, and the milliseconds they took. */
  totalSteps: number;
  totalStepMs: number;
}

export function emptyInfo(): SnapshotInfo {
  return {
    ack: 0,
    scene: 0,
    viewRadius: 1,
    n: 0,
    time: 0,
    stepCount: 0,
    dueAt: 0,
    rate: 0,
    dt: 0,
    eps: 0,
    mergeEnabled: 0,
    mergeRadius: 0,
    speed: 1,
    holeRadius: 0,
    captured: 0,
    totalSteps: 0,
    totalStepMs: 0,
  };
}

/** Order of the info fields in the buffer; one float64 each. */
const INFO_FIELDS = Object.keys(emptyInfo()) as readonly (keyof SnapshotInfo)[];

const HEADER_BYTES = INFO_FIELDS.length * Float64Array.BYTES_PER_ELEMENT;
/** x, y, vx, vy, m: what drawing needs. Accelerations stay in the worker. */
const BODY_FIELDS = 5;

/**
 * One published state of the simulation: the info header and the bodies, in
 * one stretch of memory
 *
 *   [ info | x: capacity | y | vx | vy | m ]
 *
 * so that the body count can never be out of step with the arrays.
 *
 * Doubles rather than floats: 3000 bodies take only 120 kB, the renderer works
 * on the same arrays as the physics, and what is shown is bit for bit what was
 * computed.
 */
export class Snapshot implements BodyView {
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly m: Float64Array;
  /** The header as last written or read. */
  readonly info = emptyInfo();
  private readonly header: Float64Array;

  constructor(
    readonly capacity: number,
    readonly buffer: ArrayBufferLike = new ArrayBuffer(Snapshot.byteLength(capacity)),
    offset = 0,
  ) {
    const field = (k: number): Float64Array =>
      new Float64Array(buffer, offset + HEADER_BYTES + k * capacity * Float64Array.BYTES_PER_ELEMENT, capacity);
    this.header = new Float64Array(buffer, offset, INFO_FIELDS.length);
    this.x = field(0);
    this.y = field(1);
    this.vx = field(2);
    this.vy = field(3);
    this.m = field(4);
  }

  static byteLength(capacity: number): number {
    return HEADER_BYTES + BODY_FIELDS * capacity * Float64Array.BYTES_PER_ELEMENT;
  }

  get n(): number {
    return this.info.n;
  }

  /** Writes a state into the buffer. */
  write(info: SnapshotInfo, bodies: BodyView): void {
    const { n } = bodies;
    if (n > this.capacity) throw new RangeError(`${n} bodies do not fit a snapshot of ${this.capacity}`);
    Object.assign(this.info, info, { n });
    INFO_FIELDS.forEach((key, k) => {
      this.header[k] = this.info[key];
    });
    this.x.set(bodies.x.subarray(0, n));
    this.y.set(bodies.y.subarray(0, n));
    this.vx.set(bodies.vx.subarray(0, n));
    this.vy.set(bodies.vy.subarray(0, n));
    this.m.set(bodies.m.subarray(0, n));
  }

  /** Reads the header out of the buffer after another thread wrote it. */
  refresh(): this {
    INFO_FIELDS.forEach((key, k) => {
      this.info[key] = this.header[k];
    });
    return this;
  }
}

/** Bytes before the first slot: the exchange word, on a cache line of its own. */
const CONTROL_BYTES = 64;
const SLOT_MASK = 0b011;
/** Set in the exchange word when the slot in it has not been read yet. */
const FRESH = 0b100;

/**
 * Lock-free triple buffer in shared memory, between ONE writer and ONE reader.
 *
 * There are three slots. The writer owns one, the reader owns one, and the
 * number of the third is kept in an atomic word. To publish, the writer fills
 * its own slot and swaps its number with the one in the word; to receive, the
 * reader swaps in the number of the slot it is done with. A swap is a single
 * atomic read-modify-write, so at every moment each slot belongs to exactly
 * one side:
 *
 *  - a snapshot being read can never be written to, so there are no torn reads
 *    by construction, and the renderer can use the slot in place, without a copy;
 *  - neither side ever waits or retries;
 *  - a slow reader simply misses intermediate states and always gets the newest.
 *
 * A seqlock would need one slot less, but its reader has to verify that the
 * plain reads it just did were not overtaken by a write, which takes a memory
 * barrier JavaScript does not have (Atomics.load does not keep earlier plain
 * reads from being reordered after it on ARM, Apple silicon included).
 */
class TripleBufferSide {
  /** Slot owned by this side. */
  protected own: number;
  protected readonly word: Int32Array;
  protected readonly slots: readonly Snapshot[];

  constructor(
    readonly buffer: SharedArrayBuffer,
    readonly capacity: number,
    own: number,
  ) {
    this.own = own;
    this.word = new Int32Array(buffer, 0, 1);
    const stride = Snapshot.byteLength(capacity);
    this.slots = [0, 1, 2].map((k) => new Snapshot(capacity, buffer, CONTROL_BYTES + k * stride));
  }
}

// A zeroed buffer has slot 0 in the exchange word, not fresh.
const WRITER_SLOT = 1;
const READER_SLOT = 2;

export class TripleBufferWriter extends TripleBufferSide {
  constructor(capacity: number) {
    super(new SharedArrayBuffer(CONTROL_BYTES + 3 * Snapshot.byteLength(capacity)), capacity, WRITER_SLOT);
  }

  publish(info: SnapshotInfo, bodies: BodyView): void {
    this.slots[this.own].write(info, bodies);
    this.own = Atomics.exchange(this.word, 0, this.own | FRESH) & SLOT_MASK;
  }
}

export class TripleBufferReader extends TripleBufferSide {
  constructor(buffer: SharedArrayBuffer, capacity: number) {
    super(buffer, capacity, READER_SLOT);
  }

  /** The newest state published since the last call, or null. It stays valid until the next non-null result. */
  receive(): Snapshot | null {
    if ((Atomics.load(this.word, 0) & FRESH) === 0) return null;
    this.own = Atomics.exchange(this.word, 0, this.own) & SLOT_MASK;
    return this.slots[this.own].refresh();
  }
}
