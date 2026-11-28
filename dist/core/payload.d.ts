import { type SignalConfig } from './config.js';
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
export declare const LAYOUT = "band-major; ascending frequency; time increases across columns";
export interface SpectrogramOptions {
    scale?: 'mel' | 'linear';
    compression?: 'db' | 'power';
}
/** Frame-major rows → band-major number[][]. */
export declare function transpose(rows: ArrayLike<number>[]): number[][];
/** Frame-major rows (power, mel power, dB or PCEN) → payload; the browser twin of Signal.spectrogram's tail. */
export declare function toPayload(rows: ArrayLike<number>[], cfg: SignalConfig, { scale, compression, offsets }?: SpectrogramOptions & {
    offsets?: number[];
}): SpectrogramData;
/** Samples → payload, the same numbers as LiveLab::Signal.spectrogram. */
export declare function spectrogram(samples: ArrayLike<number>, cfg: SignalConfig, options?: SpectrogramOptions): SpectrogramData;
/** Log-mel, frame-major (Signal.log_mel). */
export declare function logMel(samples: ArrayLike<number>, cfg: SignalConfig): Float64Array[];
