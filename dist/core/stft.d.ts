import { type SignalConfig } from './config.js';
/** 0..n-frameLength step hop. No centre padding: Ruby, not librosa's center=True. */
export declare function frameOffsets(sampleCount: number, cfg: SignalConfig): number[];
/** 1 + floor((n - frameLength) / hop), or 0. */
export declare const frameCount: (sampleCount: number, cfg: SignalConfig) => number;
/** Frame centre in seconds, (offset + frameLength / 2) / sampleRate, as the Ruby payload. */
export declare const frameTime: (offset: number, cfg: SignalConfig) => number;
/** frameLength samples from `offset`, times the Hann window unless window is false, zero-padded to nFft. */
export declare function frameAt(samples: ArrayLike<number>, offset: number, cfg: SignalConfig, { window }?: {
    window?: boolean;
}): Float64Array;
/** One row per frame (frame-major): LiveLab::Signal.power_frames. */
export declare function powerFrames(samples: ArrayLike<number>, cfg: SignalConfig): Float64Array[];
/** Bin centre frequencies, bin * sampleRate / nFft. */
export declare function binFrequencies(cfg: SignalConfig): Float64Array;
