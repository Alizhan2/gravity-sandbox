import type { Bodies } from '../physics/bodies';

/** A preset writes a set of initial conditions into an empty store. */
export interface Preset {
  readonly id: string;
  readonly name: string;
  apply(bodies: Bodies): void;
}

/** Empty space: every star is placed by hand. */
export const emptyPreset: Preset = {
  id: 'empty',
  name: 'Empty space',
  apply: () => {},
};
