import { PhysicsEngine } from './engine';
import type { ToWorker } from './protocol';
import { SharedPublisher, TransferPublisher, type Post } from './publisher';

/**
 * Entry point of the physics worker: connects the engine to messages and timers.
 */

const post: Post = (message, transfer = []) => self.postMessage(message, { transfer });

let timer: ReturnType<typeof setTimeout> | undefined;
let posted = false;
/**
 * A message to ourselves: the way to yield to incoming commands and carry on
 * at once. Nested timeouts would cost at least 4 ms each time.
 */
const immediate = new MessageChannel();
immediate.port1.onmessage = () => {
  posted = false;
  engine.tick();
};

const engine = new PhysicsEngine({
  // performance.now() counts from a different origin on every thread; the sum is common to all.
  now: () => performance.timeOrigin + performance.now(),
  wake: (delayMs) => {
    clearTimeout(timer);
    if (delayMs > 0) {
      timer = setTimeout(() => engine.tick(), delayMs);
    } else if (!posted) {
      posted = true;
      immediate.port2.postMessage(null);
    }
  },
  post,
  // Shared memory only exists on cross-origin isolated pages (COOP + COEP headers).
  publisher: self.crossOriginIsolated ? new SharedPublisher(post) : new TransferPublisher(post),
});

self.addEventListener('message', ({ data }: MessageEvent<ToWorker>) => {
  if (data.kind === 'recycle') engine.recycle(data.buffer);
  else engine.enqueue(data);
});
