import { DspEngine, type DspTransport, type Engine } from './engine.js';
import type { DspEnvelope } from './protocol.js';

export interface DspClientOptions {
	/** Defaults to the bundled worker shipped beside this file. */
	url?: string | URL;
	compute?: Engine;
	onError?: (error: Error) => void;
	/** A reply slower than this marks the worker failed, so the engine falls back to main. */
	timeoutMs?: number;
}

/** A 512-point frame batch takes a few ms; a worker silent this long is wedged, not busy. */
export const DSP_TIMEOUT_MS = 4000;

/** The bundled, self-contained worker (dist/worker/dsp.worker.js). */
export const dspWorkerUrl = () => new URL('./dsp.worker.js', import.meta.url);

/**
 * A plain Worker transport speaking useWorker's envelope ({id, type, payload} in,
 * {id, success, data, error} out), with no runes. tinyland-composables 0.2.4's
 * useWorker cannot be used here: its $effect assigns the `worker` $state and then
 * reads it (`worker.onmessage = …`), so under svelte 5.57 the effect depends on what
 * it writes and re-runs until effect_update_depth_exceeded (found by the /slot-lab
 * Playwright run, TIN-5108). Same protocol, so the swap back is one line once fixed.
 */
export function createWorkerTransport(
	url: string | URL,
	onError?: (error: Error) => void,
	timeoutMs: number = DSP_TIMEOUT_MS,
) {
	let worker: Worker | null = null;
	let lastError: Error | null = null;
	let nextId = 0;
	const pending = new Map<
		number,
		{ resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
	>();
	const failAll = (error: Error) => {
		pending.forEach(({ reject, timer }) => {
			clearTimeout(timer);
			reject(error);
		});
		pending.clear();
	};
	// A worker that loads but never answers (wedged, or a module error some browsers swallow)
	// would hold the serial request queue forever; time it out and let the engine fall back.
	const wedged = () => {
		lastError = new Error(`DSP worker gave no reply in ${timeoutMs} ms`);
		worker?.terminate();
		worker = null;
		failAll(lastError);
		onError?.(lastError);
	};
	try {
		worker = new Worker(url, { type: 'module' });
		worker.onmessage = (event: MessageEvent<DspEnvelope>) => {
			const { id, success, data, error } = event.data;
			const entry = pending.get(id);
			if (!entry) return;
			clearTimeout(entry.timer);
			pending.delete(id);
			if (success) entry.resolve(data);
			else entry.reject(new Error(error || 'Worker request failed'));
		};
		worker.onerror = (event) => {
			lastError = new Error(event.message || 'DSP worker failed');
			failAll(lastError);
			onError?.(lastError);
		};
	} catch (error) {
		lastError = error instanceof Error ? error : new Error(String(error));
		worker = null;
	}
	const transport: DspTransport & { terminate(): void } = {
		get isReady() {
			return worker !== null;
		},
		get lastError() {
			return lastError;
		},
		sendMessage(type: string, payload: unknown) {
			if (!worker) return Promise.reject(new Error('Worker not ready'));
			const id = ++nextId;
			return new Promise((resolve, reject) => {
				pending.set(id, { resolve, reject, timer: setTimeout(wedged, timeoutMs) });
				try {
					worker!.postMessage({ id, type, payload });
				} catch (error) {
					clearTimeout(pending.get(id)?.timer);
					pending.delete(id);
					reject(error instanceof Error ? error : new Error(String(error)));
				}
			});
		},
		terminate() {
			worker?.terminate();
			worker = null;
			failAll(new Error('Worker terminated'));
		},
	};
	return transport;
}

/**
 * Must be called while a component initialises: the worker is terminated with the
 * component. With no Worker (print, tests, old browsers) or compute 'main', every
 * request runs the same pure handler on the main thread.
 */
export function createDspClient({ url, compute = 'worker', onError, timeoutMs }: DspClientOptions = {}) {
	const enabled = compute === 'worker' && typeof Worker !== 'undefined';
	const transport = enabled ? createWorkerTransport(url ?? dspWorkerUrl(), onError, timeoutMs) : null;
	if (transport) $effect(() => () => transport.terminate());
	return new DspEngine(transport, compute);
}
