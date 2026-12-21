import { binaryStar } from './binary';
import { blackHole } from './blackHole';
import { emptySpace } from './empty';
import { figureEight } from './figureEight';
import { galaxyCollision } from './galaxyCollision';
import { plummerCluster } from './plummer';
import type { Preset } from './scene';
import { solarSystem } from './solarSystem';

export type { Preset, PresetOptions, Scene } from './scene';

/** Range of the body-count setting, used by the presets that take one. */
export interface BodyCountRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly initial: number;
}

/** One CPU core: the work grows as N², which limits it to a few thousand bodies in real time. */
export const BODY_COUNT: BodyCountRange = { min: 100, max: 3000, step: 50, initial: 1000 };
/** The GPU, which computes the forces on thousands of bodies at once. */
export const GPU_BODY_COUNT: BodyCountRange = { min: 1000, max: 50_000, step: 1000, initial: 30_000 };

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
    id: 'black-hole',
    name: 'Black hole',
    hint: 'A star cluster is torn apart by a black hole that bends the light of the galaxies behind it.',
    usesBodyCount: true,
    starMass: 0.01,
    build: blackHole,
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
export const INITIAL_PRESET: Preset = PRESETS[5];
