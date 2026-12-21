import type { SnapshotInfo } from '../physics/snapshot';

/**
 * Longest wall-clock time a state is extrapolated over, in milliseconds, but
 * always up to four steps: the debt a struggling clock may carry, and one. If nothing newer has come by then, the
 * picture waits for the physics.
 */
const MAX_EXTRAPOLATION_MS = 100;
const MAX_EXTRAPOLATION_STEPS = 4;

/**
 * Decides which moment of the simulation a frame shows.
 *
 * Snapshots arrive when the worker has them, which has no fixed relation to
 * the frames. Each says which wall-clock moment it belongs to and how fast
 * simulation time runs (see StepClock), so the moment to show at time t is
 *
 *   steps(t) = stepCount + rate · (t − dueAt),
 *
 * the same straight line whichever snapshot it is computed from. Frames that
 * are evenly spaced in time are then evenly spaced in the simulation, at any
 * refresh rate. The distance from the snapshot is bridged by extrapolation.
 */
export class DisplayClock {
  private scene = -1;
  private speed = 0;
  /** Steps shown by the last frame. */
  private shown = 0;

  /**
   * Simulation time by which the frame at wall-clock time `now` (epoch
   * milliseconds) is ahead of the snapshot; negative if the snapshot is newer.
   */
  lead(info: SnapshotInfo, now: number): number {
    const { stepCount, rate } = info;
    if (info.scene !== this.scene || info.speed !== this.speed) {
      this.scene = info.scene;
      this.speed = info.speed;
      this.shown = 0;
    }
    if (rate === 0) {
      // While time stands still the bodies are drawn where they are.
      this.shown = stepCount;
      return 0;
    }
    const limit = Math.max(MAX_EXTRAPOLATION_MS, (1000 * MAX_EXTRAPOLATION_STEPS) / rate);
    const wall = Math.min(limit, Math.max(-limit, now - info.dueAt));
    // Never backwards: when the machine falls behind, an extrapolation can turn
    // out to have been too optimistic. The picture then waits.
    this.shown = Math.max(this.shown, stepCount + (wall / 1000) * rate);
    return (this.shown - stepCount) * info.dt;
  }
}
