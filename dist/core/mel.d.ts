import { type SignalConfig } from './config.js';
/** HTK: 2595 log10(1 + f / 700). */
export declare const hzToMel: (hz: number) => number;
export declare const melToHz: (mel: number) => number;
/** nMels + 2 edges evenly spaced in mel from fmin to fmax (Signal.mel_edges). */
export declare function melEdges(cfg: SignalConfig): number[];
export interface MelFilter {
    /** First FFT bin with a positive weight. */
    first: number;
    /** Unit-sum triangular weights from `first`. */
    weights: Float64Array;
    leftHz: number;
    centerHz: number;
    rightHz: number;
}
/** 40 (nMels) unit-sum HTK triangles over nFft/2+1 bins, Nyquist included (Signal.mel_filters). */
export declare function melFilters(cfg: SignalConfig): MelFilter[];
/** Band energies of one power row (nFft/2+1 bins). */
export declare function melRow(power: ArrayLike<number>, bank: MelFilter[], out?: Float64Array<ArrayBuffer>): Float64Array;
/** Frame-major power rows → frame-major mel power rows (Signal.apply_mel). */
export declare function applyMel(powerRows: ArrayLike<number>[], cfg: SignalConfig): Float64Array[];
