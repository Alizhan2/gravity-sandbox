import { Bodies } from '../physics/bodies';
import { DEFAULT_PARAMS } from '../physics/simulation';
import type { Scene } from './scene';

/** Empty space: every star is placed by hand, with the default parameters. */
export function emptySpace(): Scene {
  return {
    bodies: new Bodies(1),
    dt: DEFAULT_PARAMS.dt,
    eps: DEFAULT_PARAMS.eps,
    mergeEnabled: false,
    speed: 1,
    viewRadius: 2,
  };
}
