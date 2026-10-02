import { publicParameters, type SignalConfig } from './config.js';
import { decibels } from './log.js';
import { applyMel, melEdges } from './mel.js';
import { binFrequencies, frameOffsets, frameTime, powerFrames } from './stft.js';

/**
 * The LiveLab::Signal.spectrogram payload (/api/signal/*, MeasuredMel, the committed
 * panels). Band-major; ascending frequency; time increases across columns.
 */
export interface SpectrogramData {
	scale: 'mel' | 'linear';
	compression?: 'db' | 'power';
	unit: 'dB' | 'power';
	bands: number;
	frames: number;
	frequencies_hz?: number[];
	times_seconds?: number[];
	values: number[][];
	display_range: [number, number];
	parameters?: Record<string, unknown>;
	layout?: string;
	/** Who computed it. Browser output is never labelled as measured in Ruby. */
	engine?: 'ruby' | 'browser';
	source_sha256?: string;
}

export const LAYOUT = 'band-major; ascending frequency; time increases across columns';

export interface SpectrogramOptions {
	scale?: 'mel' | 'linear';
	compression?: 'db' | 'power';
}

/** Frame-major rows → band-major number[][]. */
export function transpose(rows: ArrayLike<number>[]): number[][] {
	const bands = rows[0]?.length ?? 0;
	return Array.from({ length: bands }, (_, band) => Array.from(rows, (row) => row[band]));
}

/** Frame-major rows (power, mel power, dB or PCEN) → payload; the browser twin of Signal.spectrogram's tail. */
export function toPayload(
	rows: ArrayLike<number>[],
	cfg: SignalConfig,
	{ scale = 'mel', compression = 'db', offsets }: SpectrogramOptions & { offsets?: number[] } = {},
): SpectrogramData {
	const frequencies = scale === 'mel' ? melEdges(cfg).slice(1, cfg.nMels + 1) : Array.from(binFrequencies(cfg));
	let range: [number, number];
	if (compression === 'db') range = [10 * Math.log10(cfg.floor), 0];
	else {
		let peak = -Infinity;
		for (const row of rows) for (let index = 0; index < row.length; index += 1) peak = Math.max(peak, row[index]);
		range = [0, peak > 0 ? peak : 1];
	}
	const times = (offsets ?? rows.map((_, index) => index * cfg.hop)).map((offset) => frameTime(offset, cfg));
	return {
		scale,
		compression,
		unit: compression === 'db' ? 'dB' : 'power',
		bands: frequencies.length,
		frames: rows.length,
		frequencies_hz: frequencies,
		times_seconds: times,
		values: transpose(rows),
		display_range: range,
		parameters: publicParameters(cfg),
		layout: LAYOUT,
		engine: 'browser',
	};
}

/** Samples → payload, the same numbers as LiveLab::Signal.spectrogram. */
export function spectrogram(
	samples: ArrayLike<number>,
	cfg: SignalConfig,
	options: SpectrogramOptions = {},
): SpectrogramData {
	const { scale = 'mel', compression = 'db' } = options;
	if (samples.length < cfg.frameLength) throw new RangeError('the clip is shorter than one analysis frame');
	let rows = powerFrames(samples, cfg);
	if (scale === 'mel') rows = applyMel(rows, cfg);
	const values = compression === 'db' ? decibels(rows, cfg.floor) : rows;
	return toPayload(values, cfg, { scale, compression, offsets: frameOffsets(samples.length, cfg) });
}

/** Log-mel, frame-major (Signal.log_mel). */
export function logMel(samples: ArrayLike<number>, cfg: SignalConfig): Float64Array[] {
	return decibels(applyMel(powerFrames(samples, cfg), cfg), cfg.floor);
}
