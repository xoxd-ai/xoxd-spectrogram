import { binCount, type SignalConfig } from './config.js';
import { binFrequencies } from './stft.js';
import { compensatedSum } from './window.js';

/** HTK: 2595 log10(1 + f / 700). */
export const hzToMel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
export const melToHz = (mel: number) => 700 * (10 ** (mel / 2595) - 1);

/** nMels + 2 edges evenly spaced in mel from fmin to fmax (Signal.mel_edges). */
export function melEdges(cfg: SignalConfig): number[] {
	const low = hzToMel(cfg.fmin);
	const high = hzToMel(cfg.fmax);
	return Array.from({ length: cfg.nMels + 2 }, (_, index) => melToHz(low + ((high - low) * index) / (cfg.nMels + 1)));
}

export interface MelFilter {
	/** First FFT bin with a positive weight. */
	first: number;
	/** Unit-sum triangular weights from `first`. */
	weights: Float64Array;
	leftHz: number;
	centerHz: number;
	rightHz: number;
}

const banks = new Map<string, MelFilter[]>();

/** 40 (nMels) unit-sum HTK triangles over nFft/2+1 bins, Nyquist included (Signal.mel_filters). */
export function melFilters(cfg: SignalConfig): MelFilter[] {
	const key = `${cfg.sampleRate}:${cfg.nFft}:${cfg.nMels}:${cfg.fmin}:${cfg.fmax}`;
	const cached = banks.get(key);
	if (cached) return cached;
	const edges = melEdges(cfg);
	const frequencies = binFrequencies(cfg);
	const bank = Array.from({ length: cfg.nMels }, (_, band) => {
		const [left, center, right] = [edges[band], edges[band + 1], edges[band + 2]];
		const weights = Array.from(frequencies, (hz) =>
			Math.max(0, Math.min((hz - left) / (center - left), (right - hz) / (right - center))),
		);
		// Ruby's Array#sum is compensated; mirror it so the normaliser is the same double.
		const total = compensatedSum(weights);
		if (!(total > 0)) throw new RangeError(`mel band ${band} covers no FFT bin; use fewer bands or a larger nFft`);
		const first = weights.findIndex((weight) => weight > 0);
		let last = weights.length - 1;
		while (last > first && !(weights[last] > 0)) last -= 1;
		return {
			first,
			weights: Float64Array.from(weights.slice(first, last + 1), (weight) => weight / total),
			leftHz: left,
			centerHz: center,
			rightHz: right,
		};
	});
	banks.set(key, bank);
	return bank;
}

/** Band energies of one power row (nFft/2+1 bins). */
export function melRow(power: ArrayLike<number>, bank: MelFilter[], out = new Float64Array(bank.length)): Float64Array {
	for (let band = 0; band < bank.length; band += 1) {
		const { first, weights } = bank[band];
		let energy = 0;
		for (let index = 0; index < weights.length; index += 1) energy += weights[index] * power[first + index];
		out[band] = energy;
	}
	return out;
}

/** Frame-major power rows → frame-major mel power rows (Signal.apply_mel). */
export function applyMel(powerRows: ArrayLike<number>[], cfg: SignalConfig): Float64Array[] {
	const bank = melFilters(cfg);
	if (powerRows.some((row) => row.length !== binCount(cfg)))
		throw new RangeError(`power rows must have ${binCount(cfg)} bins`);
	return powerRows.map((row) => melRow(row, bank));
}
