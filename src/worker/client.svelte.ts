import { useWorker } from '@tummycrypt/tinyland-composables';
import { DspEngine, type Engine } from './engine.js';

export interface DspClientOptions {
	/** Defaults to the bundled worker shipped beside this file. */
	url?: string | URL;
	compute?: Engine;
	onError?: (error: Error) => void;
}

/** The bundled, self-contained worker (dist/worker/dsp.worker.js). */
export const dspWorkerUrl = () => new URL('./dsp.worker.js', import.meta.url);

/**
 * Must be called while a component initialises: useWorker registers an $effect.
 * With no Worker (print, tests, old browsers) or compute 'main', every request
 * runs the same pure handler on the main thread.
 */
export function createDspClient({ url, compute = 'worker', onError }: DspClientOptions = {}) {
	const enabled = compute === 'worker' && typeof Worker !== 'undefined';
	const worker = useWorker({ url: url ?? dspWorkerUrl(), enabled, errorHandler: onError });
	return new DspEngine(enabled ? worker : null, compute);
}
