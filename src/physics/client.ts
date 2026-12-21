import type { Command, FromWorker, PhysicsParams, ToWorker } from './protocol';
import { DEFAULT_PARAMS, type EnergySample } from './simulation';
import { Snapshot, TripleBufferReader } from './snapshot';

/**
 * The simulation as the main thread sees it. Commands return at once and are
 * carried out in order; their effect arrives with a later snapshot. The rest
 * of the application knows only this interface, not where the physics runs.
 */
export interface Physics {
  /** Where the physics runs and how it is connected, for the readout. */
  readonly mode: string;
  /** Parameters as last requested, or as the scene brought them along. */
  readonly params: Readonly<PhysicsParams>;
  /** The state to draw. Stays valid until the next receive(). */
  readonly snapshot: Snapshot;
  /** Whether the snapshot reflects every command given so far. */
  readonly settled: boolean;

  /** Call once per frame: takes in the newest state. Returns whether `params` changed with it. */
  receive(): boolean;

  /** Replaces the scene by a preset with its recommended parameters. */
  loadPreset(preset: string, n: number, seed: number): void;
  addBody(x: number, y: number, vx: number, vy: number, m: number): void;
  setParams(params: Partial<PhysicsParams>): void;
  /** Pauses or resumes. */
  setRunning(running: boolean): void;
  /** Advances the paused simulation by exactly one time step. */
  step(): void;
  /** Stops time while the page is hidden, independently of the pause. */
  setSuspended(suspended: boolean): void;
}

export interface PhysicsListeners {
  /** Every point of the energy graph, in order. */
  onSample(sample: EnergySample): void;
}

/** The part of Worker that is used; tests put the engine in its place. */
export type WorkerPort = Pick<Worker, 'postMessage' | 'onmessage' | 'onerror'>;

export function createPhysicsWorker(): Worker {
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
}

/** Physics in a Web Worker: this end of protocol.ts. */
export class WorkerPhysics implements Physics {
  mode = 'CPU · starting';
  readonly params: PhysicsParams = { ...DEFAULT_PARAMS, speed: 1 };
  /** Empty space until the first state arrives. */
  snapshot = new Snapshot(1);

  /** Number of the last command sent. */
  private sent = 0;
  /** Shared mode: where snapshots are picked up. */
  private shared: TripleBufferReader | null = null;
  /** Transfer mode: the newest snapshot that has come in since the last frame. */
  private delivered: Snapshot | null = null;

  constructor(
    private readonly worker: WorkerPort,
    private readonly listeners: PhysicsListeners,
  ) {
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.onMessage(data);
    worker.onerror = () => {
      this.mode = 'CPU · failed';
    };
  }

  get settled(): boolean {
    return this.snapshot.info.ack === this.sent;
  }

  receive(): boolean {
    const next = this.shared ? this.shared.receive() : this.delivered;
    if (!next) return false;
    if (this.delivered) {
      this.recycle(this.snapshot);
      this.delivered = null;
    }
    this.snapshot = next;
    // While commands are on their way the controls show what was asked for;
    // once all are carried out, what the simulation says goes.
    return this.settled && this.adoptParams();
  }

  loadPreset(preset: string, n: number, seed: number): void {
    this.send({ kind: 'load', preset, n, seed });
  }

  addBody(x: number, y: number, vx: number, vy: number, m: number): void {
    this.send({ kind: 'add', x, y, vx, vy, m });
  }

  setParams(params: Partial<PhysicsParams>): void {
    Object.assign(this.params, params);
    this.send({ kind: 'params', params });
  }

  setRunning(running: boolean): void {
    this.send({ kind: 'run', running });
  }

  step(): void {
    this.send({ kind: 'step' });
  }

  setSuspended(suspended: boolean): void {
    this.send({ kind: 'suspend', suspended });
  }

  private send(command: Command): void {
    this.post({ ...command, seq: ++this.sent });
  }

  private post(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  private onMessage(message: FromWorker): void {
    switch (message.kind) {
      case 'shared':
        this.mode = 'CPU · shared';
        this.shared = new TripleBufferReader(message.buffer, message.capacity);
        break;
      case 'snapshot':
        this.mode = 'CPU · transfer';
        // Overtaken before it was drawn: straight back with it.
        if (this.delivered) this.recycle(this.delivered);
        this.delivered = new Snapshot(message.capacity, message.buffer).refresh();
        break;
      case 'sample':
        this.listeners.onSample(message.sample);
        break;
    }
  }

  /** Returns a transferred buffer to the worker. The empty snapshot of the start is not one of its own. */
  private recycle(snapshot: Snapshot): void {
    const { buffer } = snapshot;
    if (snapshot.capacity > 1 && buffer instanceof ArrayBuffer) this.post({ kind: 'recycle', buffer }, [buffer]);
  }

  private adoptParams(): boolean {
    const { dt, eps, mergeEnabled, mergeRadius, speed } = this.snapshot.info;
    const actual: PhysicsParams = { dt, eps, mergeEnabled: mergeEnabled !== 0, mergeRadius, speed };
    const changed = (Object.keys(actual) as (keyof PhysicsParams)[]).some((key) => actual[key] !== this.params[key]);
    Object.assign(this.params, actual);
    return changed;
  }
}
