import { buildScene, type BuildRequest } from './build';

/** Entry point of the scene worker, see SceneBuilder in builder.ts. */
self.addEventListener('message', ({ data }: MessageEvent<BuildRequest>) => {
  const built = buildScene(data);
  self.postMessage(built, { transfer: [built.buffer] });
});
