import { Bodies } from '../physics/bodies';
import { PRESETS, type PresetOptions, type Scene } from './index';

/** Main thread → scene worker. */
export interface BuildRequest {
  id: string;
  options: PresetOptions;
}

/** Scene worker → main thread: the scene, its bodies as a transferred buffer. */
export interface BuiltScene {
  scene: Omit<Scene, 'bodies'>;
  buffer: ArrayBuffer;
  capacity: number;
  n: number;
}

export function buildScene({ id, options }: BuildRequest): BuiltScene {
  const preset = PRESETS.find((candidate) => candidate.id === id);
  if (!preset) throw new RangeError(`No preset with id "${id}"`);
  const { bodies, ...scene } = preset.build(options);
  return { scene, buffer: bodies.buffer as ArrayBuffer, capacity: bodies.capacity, n: bodies.n };
}

export function receiveScene({ scene, buffer, capacity, n }: BuiltScene): Scene {
  return { ...scene, bodies: new Bodies(capacity, buffer, n) };
}
