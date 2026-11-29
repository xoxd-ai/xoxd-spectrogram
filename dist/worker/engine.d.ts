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
export declare class DspEngine {
    private transport;
    private compute;
    private local;
    private lastConfigure;
    private nextId;
    engine: Engine;
    processingMs: number;
    constructor(transport: DspTransport | null, compute?: Engine);
    private get useWorker();
    request<R extends DspResult = DspResult>(type: DspRequest['type'], payload?: unknown): Promise<R>;
}
