import type { PcenParams, SignalConfig } from './config.js';
/** s from the time constant in frames, T = timeConstant * sampleRate / hop (Params#smoothing). */
export declare function pcenSmoothing(cfg: SignalConfig, params: PcenParams): number;
/**
 * Streaming PCEN state. M[0] = E[0]; M[t] = (1 - s) M[t-1] + s E[t];
 * PCEN = (E / (eps + M)^gain + bias)^power - bias^power, with E = mel power * inputScale.
 * Same operation order as LiveLab::Signal::Pcen.apply.
 */
export declare class PcenState {
    readonly cfg: SignalConfig;
    readonly params: PcenParams;
    private smooth;
    readonly s: number;
    constructor(cfg: SignalConfig, params: PcenParams);
    reset(): void;
    /** One frame of mel power in, one PCEN frame out. */
    step(row: ArrayLike<number>, out?: Float64Array<ArrayBuffer>): Float64Array;
    /** The smoother M for the last frame (scaled power), for band traces. */
    get memory(): Float64Array | null;
}
/** Frame-major mel power rows in, frame-major PCEN rows out (Pcen.apply). */
export declare function pcen(melPowerRows: ArrayLike<number>[], cfg: SignalConfig, params: PcenParams): Float64Array[];
