import { type SignalConfig } from '../core/index.js';
/** docs/research/dft-frame-2026-09-30.json (scripts/signal/ruby_figures.rb), or the same shape. */
export interface FrameReference {
    frame_index: number;
    values_db: number[];
    offset_samples?: number;
    centre_seconds?: number;
    input?: {
        sha256?: string;
    };
    peaks_above_minus_40_db?: {
        bin: number;
        hz: number;
        db: number;
    }[];
}
export interface FramePeak {
    bin: number;
    hz: number;
    db: number;
}
export interface FrameView {
    index: number;
    count: number;
    offset: number;
    startMs: number;
    endMs: number;
    centreSeconds: number;
    windowed: boolean;
    /** frameLength raw samples. */
    raw: Float64Array;
    /** The window applied (Hann, or ones when rectangular). */
    taper: Float64Array;
    /** nFft samples: raw x taper, zero-padded at the end. */
    frame: Float64Array;
    /** nFft/2+1 bins of |X|^2 / sum(Hann)^2. */
    power: Float64Array;
    /** 10 log10(max(power, floor)). */
    db: Float64Array;
    peaks: FramePeak[];
    floorBins: number;
}
export interface FrameScrubberStatus {
    engine: 'main';
    mode: 'live' | 'static';
    frame: number;
    frames: number;
    sampleRateHz: number;
    resampledFromHz: number | null;
    maxDeltaDb: number | null;
}
export declare const PEAK_THRESHOLD_DB = -40;
export declare const clampFrame: (index: number, count: number) => number;
/** Local maxima above `threshold` dB (>= left neighbour, > right neighbour; edges compare one side). */
export declare function localPeaks(db: ArrayLike<number>, binHz: number, threshold?: number): FramePeak[];
/** Everything the three panels draw, for frame `index` of `samples` (already at cfg.sampleRate). */
export declare function frameView(samples: ArrayLike<number>, cfg: SignalConfig, index: number, windowed?: boolean): FrameView | null;
/** Largest |ours - Ruby| in dB over the bins, or null when lengths differ. */
export declare function maxDeltaDb(db: ArrayLike<number>, reference: ArrayLike<number>): number | null;
export type ScrubAction = {
    kind: 'frame';
    frame: number;
} | {
    kind: 'toggle-window';
} | {
    kind: 'toggle-play';
} | null;
/** Key -> action (design §5.2 keys). Escape is never handled: it must reach the deck. */
export declare function scrubKey(key: string, shift: boolean, frame: number, count: number): ScrubAction;
export declare function parseReference(value: unknown): FrameReference | null;
export declare const PLOT: {
    readonly width: 1200;
    readonly height: 170;
    readonly left: 120;
    readonly right: 24;
    readonly top: 14;
    readonly bottom: 124;
};
/** Polyline path of `values` over [low, high], x spread across `length` slots. */
export declare function linePath(values: ArrayLike<number>, low: number, high: number, length?: number): string;
/** One stem per bin from `low` up to the value. */
export declare function stemPath(values: ArrayLike<number>, low: number, high: number): string;
export declare const xFor: (index: number, length: number) => number;
export declare const yFor: (value: number, low: number, high: number) => number;
export declare const fmtMs: (ms: number) => string;
export declare const fmtDb: (db: number) => string;
export declare const fmtDelta: (delta: number) => string;
export declare const fmtKhz: (hz: number) => string;
import { type Snippet } from 'svelte';
interface Props {
    samples: Float32Array;
    sampleRate: number;
    config?: SignalConfig;
    /** $bindable frame index. */
    frame?: number;
    /** $bindable; false shows rectangular-window leakage. */
    window?: boolean;
    /** Ruby frame JSON (dft-frame shape) or a URL to it; overlaid when its frame is selected. */
    reference?: string | FrameReference;
    onFrameChange?: (index: number, power: Float64Array) => void;
    onReady?: () => void;
    onError?: (message: string) => void;
    mode?: 'auto' | 'live' | 'static';
    /** Deterministic render from `samples` and an object `reference`: no playback, no fetch. */
    static?: boolean;
    /** Accepted for the shared contract; one 512-point frame is computed on the main thread. */
    compute?: 'worker' | 'main';
    caption?: Snippet;
    status?: Snippet<[FrameScrubberStatus]>;
}
declare const FrameScrubber: import("svelte").Component<Props, {}, "window" | "frame">;
type FrameScrubber = ReturnType<typeof FrameScrubber>;
export default FrameScrubber;
