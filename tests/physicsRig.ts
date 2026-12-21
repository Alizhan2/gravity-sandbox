import { WorkerPhysics, type WorkerPort } from '../src/physics/client';
import { PhysicsEngine } from '../src/physics/engine';
import type { FromWorker, ToWorker } from '../src/physics/protocol';
import { SharedPublisher, TransferPublisher, type Post } from '../src/physics/publisher';
import type { EnergySample } from '../src/physics/simulation';

/**
 * The client and the engine wired together without a Worker, on a simulated
 * wall clock. Messages are cloned (and buffers detached) as between threads.
 */
export class PhysicsRig {
  time = 1_000_000;
  /** When the engine asked to be woken; +∞ = it sleeps. */
  wakeAt = Number.POSITIVE_INFINITY;
  ticks = 0;
  readonly samples: EnergySample[] = [];
  /** Snapshot messages sent and buffers recycled (transfer mode). */
  snapshotsSent = 0;
  readonly physics: WorkerPhysics;

  constructor(mode: 'shared' | 'transfer', capacity?: number) {
    const port: WorkerPort = {
      onmessage: null,
      onerror: null,
      postMessage: (message: ToWorker, transfer?: unknown) => {
        const data = structuredClone(message, { transfer: transfer as Transferable[] });
        if (data.kind === 'recycle') engine.recycle(data.buffer);
        else engine.enqueue(data);
        deliver();
      },
    };
    const post: Post = (message, transfer = []) => {
      if (message.kind === 'snapshot') this.snapshotsSent++;
      inbox.push(structuredClone(message, { transfer }));
    };
    // Messages are delivered one after the other, never inside the handling of another.
    const inbox: FromWorker[] = [];
    let delivering = false;
    const deliver = (): void => {
      if (delivering) return;
      delivering = true;
      for (let data = inbox.shift(); data; data = inbox.shift()) {
        port.onmessage?.call(port as Worker, { data } as MessageEvent);
      }
      delivering = false;
    };
    const engine = new PhysicsEngine({
      now: () => this.time,
      wake: (delay) => {
        this.wakeAt = this.time + delay;
      },
      post,
      publisher: mode === 'shared' ? new SharedPublisher(post, capacity) : new TransferPublisher(post, capacity),
    });
    this.physics = new WorkerPhysics(port, { onSample: (sample) => this.samples.push(sample) });
    this.tick = () => {
      this.wakeAt = Number.POSITIVE_INFINITY;
      this.ticks++;
      engine.tick();
      deliver();
    };
  }

  readonly tick: () => void;

  /** Lets wall-clock time pass; the engine runs whenever it asked to. */
  pass(ms: number): void {
    const end = this.time + ms;
    while (this.wakeAt <= end) {
      this.time = Math.max(this.time, this.wakeAt);
      this.tick();
    }
    this.time = end;
  }

  /** Everything that is due now, then a frame's worth of receive(). */
  settle(): void {
    this.pass(0);
    this.physics.receive();
  }
}
