import {
	PCEN_DEFAULT,
	SIGNAL_DEFAULT,
	validateConfig,
	validatePcen,
	type PcenParams,
	type SignalConfig,
} from '../core/config.js';
import { rfftPower } from '../core/fft.js';
import { decibel } from '../core/log.js';
import { melFilters, melRow } from '../core/mel.js';
import { spectrogram } from '../core/payload.js';
import { PcenState } from '../core/pcen.js';
import { resample } from '../core/resample.js';
import { frameAt } from '../core/stft.js';
import type {
	ConfigureResult,
	DspMessage,
	DspEnvelope,
	DspResult,
	FramesResult,
	SpectrogramResult,
} from './protocol.js';

/** Streaming state: the unconsumed sample tail and the PCEN smoother, carried across `frames` calls. */
export interface DspState {
	cfg: SignalConfig;
	pcenParams: PcenParams;
	pcen: PcenState;
	tail: Float64Array;
	/** Samples consumed (dropped from the tail) since configure/reset. */
	consumed: number;
	nextFrame: number;
}

export function createState(cfg: SignalConfig = SIGNAL_DEFAULT, pcenParams: PcenParams = PCEN_DEFAULT): DspState {
	validateConfig(cfg);
	validatePcen(pcenParams);
	return {
		cfg,
		pcenParams,
		pcen: new PcenState(cfg, pcenParams),
		tail: new Float64Array(0),
		consumed: 0,
		nextFrame: 0,
	};
}

function frames(state: DspState, samples: ArrayLike<number>, withPcen: boolean): FramesResult {
	const { cfg } = state;
	const buffer = new Float64Array(state.tail.length + samples.length);
	buffer.set(state.tail);
	for (let index = 0; index < samples.length; index += 1) buffer[state.tail.length + index] = samples[index];
	const bank = melFilters(cfg);
	const result: FramesResult = {
		firstFrame: state.nextFrame,
		offsets: [],
		melPower: [],
		melDb: [],
		pcen: withPcen ? [] : undefined,
	};
	let offset = 0;
	for (; offset + cfg.frameLength <= buffer.length; offset += cfg.hop) {
		const mel = melRow(rfftPower(frameAt(buffer, offset, cfg), cfg), bank);
		result.offsets.push(state.consumed + offset);
		result.melPower.push(mel);
		result.melDb.push(Float64Array.from(mel, (value) => decibel(value, cfg.floor)));
		// PCEN state advances on every frame, shown or not, so toggling it mid-stream stays honest.
		const p = state.pcen.step(mel);
		if (withPcen) result.pcen!.push(p);
		state.nextFrame += 1;
	}
	state.tail = buffer.slice(offset);
	state.consumed += offset;
	return result;
}

/** Pure message handler: the whole worker is `postMessage(handle(e.data, state))`. Unit-tested in Node. */
export function handle(message: DspMessage, state: DspState): DspEnvelope<DspResult> {
	const { id, type } = message;
	try {
		let data: DspResult;
		switch (message.type) {
			case 'configure': {
				const { cfg, pcen = PCEN_DEFAULT } = message.payload as { cfg: SignalConfig; pcen?: PcenParams };
				Object.assign(state, createState(cfg, pcen));
				data = { cfg: state.cfg, pcen: state.pcenParams, smoothing: state.pcen.s } satisfies ConfigureResult;
				break;
			}
			case 'frames': {
				const { samples, withPcen = false } = message.payload as { samples: ArrayLike<number>; withPcen?: boolean };
				data = frames(state, samples, withPcen);
				break;
			}
			case 'spectrogram': {
				const {
					samples,
					sampleRate,
					cfg = state.cfg,
					outputs = {},
				} = message.payload as {
					samples: ArrayLike<number>;
					sampleRate: number;
					cfg?: SignalConfig;
					outputs?: { scale?: 'mel' | 'linear'; compression?: 'db' | 'power' };
				};
				validateConfig(cfg);
				const resampled = sampleRate !== cfg.sampleRate;
				const input = resampled ? resample(samples, sampleRate, cfg.sampleRate) : samples;
				data = {
					data: spectrogram(input, cfg, outputs),
					...(resampled ? { resampledFrom: sampleRate } : {}),
				} satisfies SpectrogramResult;
				break;
			}
			case 'reset':
				Object.assign(state, createState(state.cfg, state.pcenParams));
				data = { reset: true };
				break;
			default:
				throw new Error(`unknown request type: ${String(type)}`);
		}
		return { id, type, success: true, data };
	} catch (error) {
		return { id, type, success: false, error: error instanceof Error ? error.message : String(error) };
	}
}
