import type { EnergySample, SimulationParams } from './simulation';

/** What the main thread can change while the simulation runs. */
export interface PhysicsParams extends SimulationParams {
  /** Speed multiplier: 60 · speed steps per second. */
  speed: number;
}

/** What the user can ask of the simulation. Applied strictly in the order sent. */
export type Command =
  /** Replace the scene by a preset, with its recommended parameters. */
  | { kind: 'load'; preset: string; n: number; seed: number }
  | { kind: 'params'; params: Partial<PhysicsParams> }
  | { kind: 'add'; x: number; y: number; vx: number; vy: number; m: number }
  /** Resume or pause. */
  | { kind: 'run'; running: boolean }
  /** One time step, while paused. */
  | { kind: 'step' }
  /** Nobody is looking (hidden tab): stand still without touching the pause. */
  | { kind: 'suspend'; suspended: boolean };

/** A command with its running number, which comes back as `ack` in the snapshots. */
export type NumberedCommand = Command & { seq: number };

/** Main thread → worker. */
export type ToWorker =
  | NumberedCommand
  /** Transfer mode: a snapshot buffer the main thread is done with. */
  | { kind: 'recycle'; buffer: ArrayBuffer };

/** Worker → main thread. */
export type FromWorker =
  /** Shared mode: snapshots now arrive through this triple buffer. */
  | { kind: 'shared'; buffer: SharedArrayBuffer; capacity: number }
  /** Transfer mode: one snapshot. */
  | { kind: 'snapshot'; buffer: ArrayBuffer; capacity: number }
  | { kind: 'sample'; sample: EnergySample };
