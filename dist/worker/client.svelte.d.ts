import { DspEngine, type DspTransport, type Engine } from './engine.js';
export interface DspClientOptions {
    /** Defaults to the bundled worker shipped beside this file. */
    url?: string | URL;
    compute?: Engine;
    onError?: (error: Error) => void;
    /** A reply slower than this marks the worker failed, so the engine falls back to main. */
    timeoutMs?: number;
}
/** A 512-point frame batch takes a few ms; a worker silent this long is wedged, not busy. */
export declare const DSP_TIMEOUT_MS = 4000;
/** The bundled, self-contained worker (dist/worker/dsp.worker.js). */
export declare const dspWorkerUrl: () => URL;
/**
 * A plain Worker transport speaking useWorker's envelope ({id, type, payload} in,
 * {id, success, data, error} out), with no runes. tinyland-composables 0.2.4's
 * useWorker cannot be used here: its $effect assigns the `worker` $state and then
 * reads it (`worker.onmessage = …`), so under svelte 5.57 the effect depends on what
 * it writes and re-runs until effect_update_depth_exceeded (found by the /slot-lab
 * Playwright run, TIN-5108). Same protocol, so the swap back is one line once fixed.
 */
export declare function createWorkerTransport(url: string | URL, onError?: (error: Error) => void, timeoutMs?: number): DspTransport & {
    terminate(): void;
};
/**
 * Must be called while a component initialises: the worker is terminated with the
 * component. With no Worker (print, tests, old browsers) or compute 'main', every
 * request runs the same pure handler on the main thread.
 */
export declare function createDspClient({ url, compute, onError, timeoutMs }?: DspClientOptions): DspEngine;
