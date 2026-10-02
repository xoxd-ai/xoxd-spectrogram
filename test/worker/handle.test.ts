import { describe, expect, it } from 'vitest';
import { PCEN_DEFAULT, SIGNAL_DEFAULT } from '../../src/core/config.js';
import { decibels } from '../../src/core/log.js';
import { applyMel } from '../../src/core/mel.js';
import { spectrogram } from '../../src/core/payload.js';
import { pcen } from '../../src/core/pcen.js';
import { powerFrames } from '../../src/core/stft.js';
import { DspEngine, type DspTransport } from '../../src/worker/engine.js';
import { createState, handle } from '../../src/worker/handle.js';
import type { FramesResult, SpectrogramResult } from '../../src/worker/protocol.js';
import { reference } from '../helpers.js';

const samples = Float32Array.from(reference());

describe('worker handle()', () => {
	it('spectrogram equals a direct core call', () => {
		const state = createState();
		const envelope = handle({ id: 1, type: 'spectrogram', payload: { samples, sampleRate: 16_000 } }, state);
		expect(envelope).toMatchObject({ id: 1, type: 'spectrogram', success: true });
		expect((envelope.data as SpectrogramResult).data).toEqual(spectrogram(samples, SIGNAL_DEFAULT));
	});

	it('frames streams in hop-sized chunks with PCEN state carried across calls', () => {
		const state = createState();
		const melPower = applyMel(powerFrames(samples, SIGNAL_DEFAULT), SIGNAL_DEFAULT);
		const expectedPcen = pcen(melPower, SIGNAL_DEFAULT, PCEN_DEFAULT);
		const expectedDb = decibels(melPower, SIGNAL_DEFAULT.floor);
		const got: FramesResult[] = [];
		for (let start = 0; start < samples.length; start += 128) {
			const envelope = handle(
				{ id: start, type: 'frames', payload: { samples: samples.subarray(start, start + 128), withPcen: true } },
				state,
			);
			expect(envelope.success).toBe(true);
			got.push(envelope.data as FramesResult);
		}
		const offsets = got.flatMap((batch) => batch.offsets);
		expect(offsets).toEqual(Array.from({ length: 98 }, (_, index) => index * 160));
		got
			.flatMap((batch) => batch.pcen!)
			.forEach((row, frame) => expect(Array.from(row)).toEqual(Array.from(expectedPcen[frame])));
		got
			.flatMap((batch) => batch.melDb)
			.forEach((row, frame) => expect(Array.from(row)).toEqual(Array.from(expectedDb[frame])));
	});

	it('reset restarts frame indices and the PCEN smoother; bad requests fail in the envelope', () => {
		const state = createState();
		handle({ id: 1, type: 'frames', payload: { samples: samples.subarray(0, 800) } }, state);
		expect(state.nextFrame).toBe(3);
		expect(handle({ id: 2, type: 'reset', payload: undefined }, state).success).toBe(true);
		expect(state.nextFrame).toBe(0);
		const bad = handle({ id: 3, type: 'configure', payload: { cfg: { ...SIGNAL_DEFAULT, nFft: 500 } } }, state);
		expect(bad).toMatchObject({ id: 3, success: false });
		expect(bad.error).toMatch(/power of two/);
		expect(handle({ id: 4, type: 'nope' as never, payload: undefined }, state).success).toBe(false);
	});

	it('spectrogram at another rate is resampled in the browser and says so', () => {
		const state = createState();
		const at48 = Float32Array.from({ length: 48_000 }, (_, n) => 0.5 * Math.sin((2 * Math.PI * 1000 * n) / 48_000));
		const result = handle({ id: 1, type: 'spectrogram', payload: { samples: at48, sampleRate: 48_000 } }, state)
			.data as SpectrogramResult;
		expect(result.resampledFrom).toBe(48_000);
		expect(result.data.frames).toBe(98);
	});
});

describe('DspEngine', () => {
	it('uses the main thread when there is no worker (no Worker in Node, print, compute=main)', async () => {
		const engine = new DspEngine(null);
		const result = await engine.request<SpectrogramResult>('spectrogram', { samples, sampleRate: 16_000 });
		expect(engine.engine).toBe('main');
		expect(result.data.frames).toBe(98);
	});

	it('uses a healthy worker, and falls back to main (replaying configure) when it fails', async () => {
		let calls = 0;
		const transport: DspTransport = {
			isReady: true,
			lastError: null,
			async sendMessage(type, payload) {
				calls += 1;
				if (type === 'frames') throw new Error('worker died');
				const envelope = handle({ id: calls, type: type as never, payload: payload as never }, createState());
				return envelope.data;
			},
		};
		const engine = new DspEngine(transport);
		await engine.request('configure', { cfg: SIGNAL_DEFAULT, pcen: PCEN_DEFAULT });
		expect(engine.engine).toBe('worker');
		const frames = await engine.request<FramesResult>('frames', { samples: samples.subarray(0, 560) });
		expect(engine.engine).toBe('main');
		expect(frames.offsets).toEqual([0, 160]);
		await engine.request('reset');
		expect(engine.engine).toBe('main');
		expect(calls).toBe(2);
	});
});
