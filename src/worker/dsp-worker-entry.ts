// Bundled by scripts/bazel/build-dist.mjs into one self-contained dist/worker/dsp.worker.js
// (fft.js and the core inlined): useWorker calls `new Worker(config.url)`, which Vite cannot
// trace, so an unbundled worker would lose its imports in `vite build`.
import { createState, handle } from './handle.js';
import type { DspMessage } from './protocol.js';

const state = createState();
self.onmessage = (event: MessageEvent<DspMessage>) => self.postMessage(handle(event.data, state));
