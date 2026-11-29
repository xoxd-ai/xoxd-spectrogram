import FFT from 'fft.js';
import { type SignalConfig } from './config.js';
interface Plan {
    fft: FFT;
    input: number[];
    output: number[];
    window: Float64Array;
    powerScale: number;
}
/** Per-config tables (window, sum(window)^2, an fft.js plan), like LiveLab::Signal.tables. */
export declare function plan(cfg: SignalConfig): Plan;
/**
 * |X[k]|^2 / sum(window)^2 for k = 0..nFft/2 of one already-windowed frame, zero-padded
 * at the end to nFft. fft.js 4.0.4 is a float64 radix-4 transform, so this matches
 * Ruby's radix-2 FFT to rounding error, not bit for bit.
 */
export declare function rfftPower(frame: ArrayLike<number>, cfg: SignalConfig, out?: Float64Array<ArrayBuffer>): Float64Array;
export {};
