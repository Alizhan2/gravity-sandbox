import type { Physics } from './physics/client';
import type { BodyCountRange } from './presets';

/** One of the two ways to run the simulation, as far as the session is concerned. */
export interface Backend {
  readonly id: 'cpu' | 'gpu';
  readonly physics: Physics;
  /** Scene sizes it can handle. */
  readonly bodyCount: BodyCountRange;
}
