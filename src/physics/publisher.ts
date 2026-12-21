import type { BodyView } from './bodies';
import type { FromWorker } from './protocol';
import { Snapshot, TripleBufferWriter, type SnapshotInfo } from './snapshot';

export type Post = (message: FromWorker, transfer?: Transferable[]) => void;

/** The worker's end of the snapshot channel. */
export interface Publisher {
  /** Hands the state to the main thread. False if it has to wait for a buffer to come back. */
  publish(info: SnapshotInfo, bodies: BodyView): boolean;
  /** Takes back a buffer the main thread is done with. */
  recycle(buffer: ArrayBuffer): void;
}

/** Room for the largest preset and a thousand stars placed by hand; grows when that is not enough. */
export const INITIAL_CAPACITY = 4096;

function grownCapacity(capacity: number, n: number): number {
  return n <= capacity ? capacity : Math.max(n, 2 * capacity);
}

/** Snapshots through shared memory. */
export class SharedPublisher implements Publisher {
  private writer: TripleBufferWriter | null = null;

  constructor(
    private readonly post: Post,
    private readonly initialCapacity = INITIAL_CAPACITY,
  ) {}

  publish(info: SnapshotInfo, bodies: BodyView): boolean {
    const capacity = this.writer?.capacity ?? this.initialCapacity;
    if (!this.writer || bodies.n > capacity) {
      // A shared buffer cannot grow under the reader: start a new one. Until the
      // message arrives the reader keeps the last state of the old one, complete.
      this.writer = new TripleBufferWriter(grownCapacity(capacity, bodies.n));
      this.post({ kind: 'shared', buffer: this.writer.buffer, capacity: this.writer.capacity });
    }
    this.writer.publish(info, bodies);
    return true;
  }

  recycle(): void {
    // Nothing is handed over in shared mode, so nothing comes back.
  }
}

/** Buffers in circulation: one on screen, one newer on its way, one being filled. */
const TRANSFER_BUFFERS = 3;

/**
 * Snapshots as transferred ArrayBuffers, for pages that are not cross-origin
 * isolated. A fixed set of buffers goes back and forth, which also throttles
 * the worker: when the main thread is busy no buffer returns, and nothing
 * queues up.
 */
export class TransferPublisher implements Publisher {
  private capacity: number;
  private readonly free: Snapshot[];

  constructor(
    private readonly post: Post,
    initialCapacity = INITIAL_CAPACITY,
  ) {
    this.capacity = initialCapacity;
    this.free = Array.from({ length: TRANSFER_BUFFERS }, () => new Snapshot(initialCapacity));
  }

  publish(info: SnapshotInfo, bodies: BodyView): boolean {
    let snapshot = this.free.pop();
    if (!snapshot) return false;
    this.capacity = grownCapacity(this.capacity, bodies.n);
    if (snapshot.capacity < this.capacity) snapshot = new Snapshot(this.capacity);
    snapshot.write(info, bodies);
    const buffer = snapshot.buffer as ArrayBuffer;
    this.post({ kind: 'snapshot', buffer, capacity: snapshot.capacity }, [buffer]);
    return true;
  }

  recycle(buffer: ArrayBuffer): void {
    // A buffer from before the store grew is too small: replace it.
    const fits = buffer.byteLength === Snapshot.byteLength(this.capacity);
    this.free.push(new Snapshot(this.capacity, fits ? buffer : undefined));
  }
}
