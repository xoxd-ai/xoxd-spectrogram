/**
 * Kaiser windowed-sinc resampler. Browser-only: Ruby has none (the reference WAVs are
 * rendered natively at each rate), so anything resampled here is labelled "browser".
 */
function besselI0(x: number): number {
	let sum = 1;
	let term = 1;
	const half = x / 2;
	for (let k = 1; k < 64; k += 1) {
		term *= (half / k) ** 2;
		sum += term;
		if (term < sum * 1e-17) break;
	}
	return sum;
}

export interface ResampleOptions {
	/** Taps each side of the centre, in input samples at the output's cutoff. Default 64. */
	zeros?: number;
	/** Passband edge as a fraction of the lower Nyquist. Default 0.9. */
	rolloff?: number;
	/** Kaiser beta. Default 9 (about 90 dB sidelobes). */
	beta?: number;
}

/** Output length round(n * to / from). */
export const resampledLength = (n: number, fromHz: number, toHz: number) => Math.round((n * toHz) / fromHz);

const OVERSAMPLE = 512;

/** Tabulated kernel h(x) for |x| < half, linearly interpolated at OVERSAMPLE steps per input sample. */
function kernelTable(cutoff: number, half: number, beta: number): Float64Array {
	const norm = besselI0(beta);
	const table = new Float64Array(half * OVERSAMPLE + 2);
	for (let index = 0; index < table.length; index += 1) {
		const x = index / OVERSAMPLE;
		const r = x / half;
		if (r >= 1) continue;
		const arg = 2 * cutoff * x;
		const sinc = arg === 0 ? 1 : Math.sin(Math.PI * arg) / (Math.PI * arg);
		table[index] = 2 * cutoff * sinc * (besselI0(beta * Math.sqrt(1 - r * r)) / norm);
	}
	return table;
}

export function resample(
	samples: ArrayLike<number>,
	fromHz: number,
	toHz: number,
	options: ResampleOptions = {},
): Float32Array {
	if (!(fromHz > 0 && toHz > 0)) throw new RangeError('sample rates must be positive');
	const n = samples.length;
	if (fromHz === toHz) return Float32Array.from(samples);
	const length = resampledLength(n, fromHz, toHz);
	const { zeros = 64, rolloff = 0.9, beta = 9 } = options;
	const ratio = toHz / fromHz;
	// Cutoff in cycles per input sample.
	const cutoff = 0.5 * Math.min(1, ratio) * rolloff;
	const half = Math.ceil(zeros / (2 * cutoff));
	const table = kernelTable(cutoff, half, beta);
	const out = new Float32Array(length);
	for (let i = 0; i < length; i += 1) {
		const t = i / ratio;
		const centre = Math.floor(t);
		const low = Math.max(0, centre - half + 1);
		const high = Math.min(n - 1, centre + half);
		let acc = 0;
		for (let k = low; k <= high; k += 1) {
			const position = Math.abs(t - k) * OVERSAMPLE;
			const index = Math.floor(position);
			if (index >= table.length - 1) continue;
			const frac = position - index;
			acc += samples[k] * (table[index] + (table[index + 1] - table[index]) * frac);
		}
		out[i] = acc;
	}
	return out;
}
