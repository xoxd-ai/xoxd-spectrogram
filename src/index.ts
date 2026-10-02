/**
 * @xoxd/spectrogram: Svelte 5 components and a DSP core for the XORuby signal and ML
 * demos. Ruby (LiveLab::Signal, /api/signal/*) is the measured reference; everything
 * computed here is labelled "browser".
 */
export * from './core/index.js';
export * from './worker/index.js';
export { createDspClient, dspWorkerUrl, type DspClientOptions } from './worker/client.svelte.js';
