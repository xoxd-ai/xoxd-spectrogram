export interface ResampleOptions {
    /** Taps each side of the centre, in input samples at the output's cutoff. Default 64. */
    zeros?: number;
    /** Passband edge as a fraction of the lower Nyquist. Default 0.9. */
    rolloff?: number;
    /** Kaiser beta. Default 9 (about 90 dB sidelobes). */
    beta?: number;
}
/** Output length round(n * to / from). */
export declare const resampledLength: (n: number, fromHz: number, toHz: number) => number;
export declare function resample(samples: ArrayLike<number>, fromHz: number, toHz: number, options?: ResampleOptions): Float32Array;
