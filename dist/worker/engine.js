import { createState, handle } from './handle.js';
/**
 * Routes requests to the worker while it is healthy and to the same pure `handle`
 * on the main thread otherwise. A 512-point FFT is cheap, so the fallback is always
 * available; the engine actually used is reported, never assumed.
 */
export class DspEngine {
    transport;
    compute;
    local = createState();
    lastConfigure = null;
    nextId = 0;
    engine = 'main';
    processingMs = 0;
    constructor(transport, compute = 'worker') {
        this.transport = transport;
        this.compute = compute;
    }
    get useWorker() {
        return this.compute === 'worker' && !!this.transport?.isReady && !this.transport.lastError;
    }
    async request(type, payload) {
        const start = typeof performance === 'undefined' ? Date.now() : performance.now();
        const done = (value) => {
            this.processingMs = (typeof performance === 'undefined' ? Date.now() : performance.now()) - start;
            return value;
        };
        if (type === 'configure')
            this.lastConfigure = payload;
        if (this.useWorker) {
            try {
                this.engine = 'worker';
                return done((await this.transport.sendMessage(type, payload)));
            }
            catch {
                // Fall through: replay the configuration on the main thread so streams stay consistent.
                this.compute = 'main';
                if (this.lastConfigure)
                    handle({ id: 0, type: 'configure', payload: this.lastConfigure }, this.local);
            }
        }
        this.engine = 'main';
        const envelope = handle({ id: ++this.nextId, type, payload }, this.local);
        if (!envelope.success)
            throw new Error(envelope.error ?? 'DSP request failed');
        return done(envelope.data);
    }
}
