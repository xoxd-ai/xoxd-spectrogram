/**
 * Per-frame features for the visualizers: PCEN bins averaged into ring bands, a
 * half-wave rectified spectral flux (onset strength), and slow-decay band peaks.
 * Every buffer is allocated once in the constructor; `update` allocates nothing, so a
 * renderer can call it for every frame of a batch inside an animation frame.
 */
/** The most bands a ring carries (the fragment shader's uniform array length). */
export const MAX_BANDS = 64;
/** Bin index edges for `bands` contiguous groups over `bins` (length bands + 1, every group non-empty). */
export function bandEdges(bins, bands) {
    const count = Math.max(1, Math.min(bins, bands));
    const edges = new Int32Array(count + 1);
    for (let band = 0; band <= count; band += 1)
        edges[band] = Math.round((band * bins) / count);
    return edges;
}
const clamp01 = (value) => (value > 1 ? 1 : value > 0 ? value : 0);
export class BandFeatures {
    bins;
    bands;
    /** Smoothed band levels, 0..1, lowest band first. */
    levels;
    /** Held band peaks, 0..1, falling slowly. */
    peaks;
    /** Smoothed onset strength, 0..1. */
    flux = 0;
    /** Mean of `levels`, 0..1. */
    energy = 0;
    /** Frames folded in since the last reset. */
    frames = 0;
    #edges;
    #previous;
    #minCeiling;
    #decay;
    #minFluxCeiling;
    #fluxDecay;
    #attack;
    #release;
    #peakFall;
    #ceiling;
    #fluxCeiling;
    #primed = false;
    constructor(bins, bands = Math.min(bins, MAX_BANDS), options = {}) {
        if (!Number.isInteger(bins) || bins < 1)
            throw new RangeError('bins must be a positive integer');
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
    get ceiling() {
        return this.#ceiling;
    }
    /** Fold one frame in. Non-finite or negative values read as 0; extra values are ignored. */
    update(frame) {
        const bins = this.bins;
        const length = frame.length < bins ? frame.length : bins;
        const previous = this.#previous;
        let max = 0;
        let rise = 0;
        for (let bin = 0; bin < bins; bin += 1) {
            const raw = bin < length ? frame[bin] : 0;
            const value = raw > 0 && raw < Infinity ? raw : 0;
            if (value > max)
                max = value;
            if (this.#primed && value > previous[bin])
                rise += value - previous[bin];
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
            for (let bin = start; bin < end; bin += 1)
                total += previous[bin];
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
    rest(level = 0.16) {
        this.levels.fill(level);
        this.peaks.fill(level);
        this.flux = 0;
        this.energy = level;
    }
    reset() {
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
