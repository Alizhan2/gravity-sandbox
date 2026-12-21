import { binaryStar } from './binary';
import { emptySpace } from './empty';
import { figureEight } from './figureEight';
import { galaxyCollision } from './galaxyCollision';
import { plummerCluster } from './plummer';
import type { Preset } from './scene';
import { solarSystem } from './solarSystem';

export type { Preset, PresetOptions, Scene } from './scene';

/** Range of the body-count setting, used by the presets that take one. */
export const BODY_COUNT = { min: 100, max: 3000, step: 50, initial: 1000 } as const;

/** The scenes offered in the panel, in the order of their buttons. */
export const PRESETS: readonly Preset[] = [
  {
    id: 'plummer',
    name: 'Plummer cluster',
    hint: 'A star cluster in virial equilibrium: a Plummer sphere projected onto the plane.',
    usesBodyCount: true,
    build: plummerCluster,
  },
  {
    id: 'binary',
    name: 'Binary star',
    hint: 'Two unequal stars on a circular orbit about their centre of mass.',
    usesBodyCount: false,
    build: binaryStar,
  },
  {
    id: 'solar',
    name: 'Solar system',
    hint: 'A heavy star with eight light planets on circular orbits.',
    usesBodyCount: false,
    build: solarSystem,
  },
  {
    id: 'galaxies',
    name: 'Galaxy collision',
    hint: 'Two rotating disc galaxies on an off-centre collision course: bridges and tidal tails.',
    usesBodyCount: true,
    build: (options) => galaxyCollision(options),
  },
  {
    id: 'figure-eight',
    name: 'Figure-eight',
    hint: 'Three equal masses chasing each other along one figure-eight curve (Chenciner–Montgomery).',
    usesBodyCount: false,
    build: figureEight,
  },
  {
    id: 'empty',
    name: 'Empty space',
    hint: 'Clear everything and place the stars by hand.',
    usesBodyCount: false,
    build: emptySpace,
  },
];

/** The scene shown when the page opens. */
export const INITIAL_PRESET: Preset = PRESETS[0];
