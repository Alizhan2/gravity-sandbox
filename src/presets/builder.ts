import { receiveScene, type BuildRequest, type BuiltScene } from './build';
import type { Scene } from './index';

/**
 * Builds scenes in a worker, so that sampling tens of thousands of stars does
 * not cost the page any frames. The CPU physics does not need it: its worker
 * builds its scenes itself.
 */
export class SceneBuilder {
  private readonly worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private busy = false;
  /** The newest request that has come in while the worker was busy. */
  private waiting: { request: BuildRequest; settle: (scene: Scene | null | Promise<Scene | null>) => void } | null = null;

  /** Resolves with the scene, or with null if a newer request made it pointless before it was begun. */
  async build(request: BuildRequest): Promise<Scene | null> {
    if (this.busy) {
      this.waiting?.settle(null);
      return new Promise((settle) => {
        this.waiting = { request, settle };
      });
    }
    this.busy = true;
    try {
      return await this.run(request);
    } finally {
      this.busy = false;
      const next = this.waiting;
      this.waiting = null;
      if (next) next.settle(this.build(next.request));
    }
  }

  private run(request: BuildRequest): Promise<Scene> {
    return new Promise((resolve, reject) => {
      this.worker.onmessage = ({ data }: MessageEvent<BuiltScene>) => resolve(receiveScene(data));
      this.worker.onerror = ({ message }) => reject(new Error(message || 'the scene worker failed'));
      this.worker.postMessage(request);
    });
  }
}
