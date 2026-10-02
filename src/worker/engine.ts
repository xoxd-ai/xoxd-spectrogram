import { createState, handle, type DspState } from './handle.js';
import type { DspRequest, DspResult } from './protocol.js';

/** What the engine needs from a worker: useWorker's surface, reduced. */
export interface DspTransport {
	readonly isReady: boolean;
	readonly lastError: Error | null;
	sendMessage(type: string, payload: unknown): Promise<unknown>;
}

export type Engine = 'worker' | 'main';

/**
 * Routes requests to the worker while it is healthy and to the same pure `handle`
 * on the main thread otherwise. A 512-point FFT is cheap, so the fallback is always
 * available; the engine actually used is reported, never assumed.
 */
export class DspEngine {
	private local: DspState = createState();
	private lastConfigure: Extract<DspRequest, { type: 'configure' }>['payload'] | null = null;
	private nextId = 0;
	engine: Engine = 'main';
	processingMs = 0;

	constructor(
		private transport: DspTransport | null,
		private compute: Engine = 'worker',
	) {}

	private get useWorker() {
		return this.compute === 'worker' && !!this.transport?.isReady && !this.transport.lastError;
	}

	async request<R extends DspResult = DspResult>(type: DspRequest['type'], payload?: unknown): Promise<R> {
		const start = typeof performance === 'undefined' ? Date.now() : performance.now();
		const done = (value: R) => {
			this.processingMs = (typeof performance === 'undefined' ? Date.now() : performance.now()) - start;
			return value;
		};
		if (type === 'configure') this.lastConfigure = payload as typeof this.lastConfigure;
		if (this.useWorker) {
			try {
				this.engine = 'worker';
				return done((await this.transport!.sendMessage(type, payload)) as R);
			} catch {
				// Fall through: replay the configuration on the main thread so streams stay consistent.
				this.compute = 'main';
				if (this.lastConfigure) handle({ id: 0, type: 'configure', payload: this.lastConfigure }, this.local);
			}
		}
		this.engine = 'main';
		const envelope = handle({ id: ++this.nextId, type, payload } as never, this.local);
		if (!envelope.success) throw new Error(envelope.error ?? 'DSP request failed');
		return done(envelope.data as R);
	}
}
