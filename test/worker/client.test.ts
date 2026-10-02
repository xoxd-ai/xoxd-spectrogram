import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIGNAL_DEFAULT, PCEN_DEFAULT } from '../../src/core/config.js';
import { createWorkerTransport } from '../../src/worker/client.svelte.js';
import { DspEngine } from '../../src/worker/engine.js';
import type { FramesResult } from '../../src/worker/protocol.js';

/** A module worker that loads and then never answers (wedged). */
class SilentWorker {
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	terminated = false;
	static last: SilentWorker | null = null;
	constructor() {
		SilentWorker.last = this;
	}
	postMessage() {}
	terminate() {
		this.terminated = true;
	}
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('worker transport', () => {
	it('times out a silent worker, terminates it and reports the error', async () => {
		vi.useFakeTimers();
		vi.stubGlobal('Worker', SilentWorker);
		const errors: string[] = [];
		const transport = createWorkerTransport('dsp.worker.js', (error) => errors.push(error.message), 50);
		expect(transport.isReady).toBe(true);
		const reply = transport.sendMessage('reset', undefined);
		const settled = expect(reply).rejects.toThrow(/no reply in 50 ms/);
		await vi.advanceTimersByTimeAsync(60);
		await settled;
		expect(SilentWorker.last?.terminated).toBe(true);
		expect(transport.isReady).toBe(false);
		expect(transport.lastError?.message).toMatch(/no reply/);
		expect(errors).toHaveLength(1);
	});

	it('the engine falls back to the main thread when the worker is wedged', async () => {
		vi.useFakeTimers();
		vi.stubGlobal('Worker', SilentWorker);
		const engine = new DspEngine(createWorkerTransport('dsp.worker.js', undefined, 50), 'worker');
		const configured = engine.request('configure', { cfg: SIGNAL_DEFAULT, pcen: PCEN_DEFAULT });
		await vi.advanceTimersByTimeAsync(60);
		await configured;
		expect(engine.engine).toBe('main');
		const frames = await engine.request<FramesResult>('frames', { samples: new Float32Array(560), withPcen: true });
		expect(frames.offsets).toEqual([0, 160]);
	});
});
