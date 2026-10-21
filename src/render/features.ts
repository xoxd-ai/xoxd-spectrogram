/**
 * Per-frame features for the visualizers: PCEN bins averaged into ring bands, a
 * half-wave rectified spectral flux (onset strength), and slow-decay band peaks.
 * Every buffer is allocated once in the constructor; `update` allocates nothing, so a
 * renderer can call it for every frame of a batch inside an animation frame.
 */

/** The most bands a ring carries (the fragment shader's uniform array length). */
export const MAX_BANDS = 64;

export interface FeatureOptions {
	/** Lowest normalisation ceiling for band values: PCEN at or above it reads as 1 (default 0.6). */
	minCeiling?: number;
	/** Per-frame decay of the running band ceiling (default 0.992, about 2 s half-life at 45 fps). */
	decay?: number;
	/** Lowest ceiling for the flux normaliser, in PCEN units per bin (default 0.04). */
	minFluxCeiling?: number;
	/** Per-frame decay of the running flux ceiling (default 0.985). */
	fluxDecay?: number;
	/** Smoothing toward a rising value, 0..1 (default 0.6). */
	attack?: number;
	/** Smoothing toward a falling value, 0..1 (default 0.14). */
	release?: number;
	/** Per-frame fall of a held peak, in 0..1 units (default 0.012). */
	peakFall?: number;
}

/** Bin index edges for `bands` contiguous groups over `bins` (length bands + 1, every group non-empty). */
export function bandEdges(bins: number, bands: number): Int32Array {
	const count = Math.max(1, Math.min(bins, bands));
	const edges = new Int32Array(count + 1);
	for (let band = 0; band <= count; band += 1) edges[band] = Math.round((band * bins) / count);
	return edges;
}

const clamp01 = (value: number) => (value > 1 ? 1 : value > 0 ? value : 0);

export class BandFeatures {
	readonly bins: number;
	readonly bands: number;
	/** Smoothed band levels, 0..1, lowest band first. */
	readonly levels: Float32Array;
	/** Held band peaks, 0..1, falling slowly. */
	readonly peaks: Float32Array;
	/** Smoothed onset strength, 0..1. */
	flux = 0;
	/** Mean of `levels`, 0..1. */
	energy = 0;
	/** Frames folded in since the last reset. */
	frames = 0;

	readonly #edges: Int32Array;
	readonly #previous: Float32Array;
	readonly #minCeiling: number;
	readonly #decay: number;
	readonly #minFluxCeiling: number;
	readonly #fluxDecay: number;
	readonly #attack: number;
	readonly #release: number;
	readonly #peakFall: number;
	#ceiling: number;
	#fluxCeiling: number;
	#primed = false;

	constructor(bins: number, bands = Math.min(bins, MAX_BANDS), options: FeatureOptions = {}) {
		if (!Number.isInteger(bins) || bins < 1) throw new RangeError('bins must be a positive integer');
		this.bins = bins;
		this.bands = Math.max(1, Math.min(MAX_BANDS, bins, Math.floor(bands) || 1));
		this.levels = new Float32Array(this.bands);
		this.peaks = new Float32Array(this.bands);
		this.#edges = bandEdges(bins, this.bands);
		this.#previous = new Float32Array(bins);
		this.#minCeiling = options.minCeiling ?? 0.6;
		this.#decay = options.decay ?? 0.992;
		this.#minFluxCeiling = options.minFluxCeiling ?? 0.04;
		this.#fluxDecay = options.fluxDecay ?? 0.985;
		this.#attack = options.attack ?? 0.6;
		this.#release = options.release ?? 0.14;
		this.#peakFall = options.peakFall ?? 0.012;
		this.#ceiling = this.#minCeiling;
		this.#fluxCeiling = this.#minFluxCeiling;
	}

	/** The running band ceiling (diagnostics and tests). */
	get ceiling(): number {
		return this.#ceiling;
	}

	/** Fold one frame in. Non-finite or negative values read as 0; extra values are ignored. */
	update(frame: ArrayLike<number>): void {
		const bins = this.bins;
		const length = frame.length < bins ? frame.length : bins;
		const previous = this.#previous;
		let max = 0;
		let rise = 0;
		for (let bin = 0; bin < bins; bin += 1) {
			const raw = bin < length ? frame[bin] : 0;
			const value = raw > 0 && raw < Infinity ? raw : 0;
			if (value > max) max = value;
			if (this.#primed && value > previous[bin]) rise += value - previous[bin];
			previous[bin] = value;
		}
		this.#ceiling = Math.max(this.#minCeiling, this.#ceiling * this.#decay, max);
		const fluxRaw = rise / bins;
		this.#fluxCeiling = Math.max(this.#minFluxCeiling, this.#fluxCeiling * this.#fluxDecay, fluxRaw);
		const fluxTarget = this.#primed ? clamp01(fluxRaw / this.#fluxCeiling) : 0;
		this.flux += (fluxTarget - this.flux) * (fluxTarget > this.flux ? this.#attack : this.#release);

		const edges = this.#edges;
		const scale = 1 / this.#ceiling;
		let sum = 0;
		for (let band = 0; band < this.bands; band += 1) {
			const start = edges[band];
			const end = edges[band + 1];
			let total = 0;
			for (let bin = start; bin < end; bin += 1) total += previous[bin];
			const target = clamp01((total / (end - start)) * scale);
			const level = this.levels[band];
			const next = level + (target - level) * (target > level ? this.#attack : this.#release);
			this.levels[band] = next;
			const held = this.peaks[band] - this.#peakFall;
			this.peaks[band] = next > held ? next : held > 0 ? held : 0;
			sum += next;
		}
		this.energy = sum / this.bands;
		this.#primed = true;
		this.frames += 1;
	}

	/** A flat resting pose at `level` (the reduced-motion static frame). */
	rest(level = 0.16): void {
		this.levels.fill(level);
		this.peaks.fill(level);
		this.flux = 0;
		this.energy = level;
	}

	reset(): void {
		this.levels.fill(0);
		this.peaks.fill(0);
		this.#previous.fill(0);
		this.flux = 0;
		this.energy = 0;
		this.frames = 0;
		this.#ceiling = this.#minCeiling;
		this.#fluxCeiling = this.#minFluxCeiling;
		this.#primed = false;
	}
}
