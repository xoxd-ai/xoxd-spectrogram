/**
 * Per-frame features for the visualizers: PCEN bins averaged into ring bands, a
 * half-wave rectified spectral flux (onset strength), and slow-decay band peaks.
 * Every buffer is allocated once in the constructor; `update` allocates nothing, so a
 * renderer can call it for every frame of a batch inside an animation frame.
 */
/** The most bands a ring carries (the fragment shader's uniform array length). */
export declare const MAX_BANDS = 64;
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
export declare function bandEdges(bins: number, bands: number): Int32Array;
export declare class BandFeatures {
    #private;
    readonly bins: number;
    readonly bands: number;
    /** Smoothed band levels, 0..1, lowest band first. */
    readonly levels: Float32Array;
    /** Held band peaks, 0..1, falling slowly. */
    readonly peaks: Float32Array;
    /** Smoothed onset strength, 0..1. */
    flux: number;
    /** Mean of `levels`, 0..1. */
    energy: number;
    /** Frames folded in since the last reset. */
    frames: number;
    constructor(bins: number, bands?: number, options?: FeatureOptions);
    /** The running band ceiling (diagnostics and tests). */
    get ceiling(): number;
    /** Fold one frame in. Non-finite or negative values read as 0; extra values are ignored. */
    update(frame: ArrayLike<number>): void;
    /** A flat resting pose at `level` (the reduced-motion static frame). */
    rest(level?: number): void;
    reset(): void;
}
