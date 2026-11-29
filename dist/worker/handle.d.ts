import { type PcenParams, type SignalConfig } from '../core/config.js';
import { PcenState } from '../core/pcen.js';
import type { DspMessage, DspEnvelope, DspResult } from './protocol.js';
/** Streaming state: the unconsumed sample tail and the PCEN smoother, carried across `frames` calls. */
export interface DspState {
    cfg: SignalConfig;
    pcenParams: PcenParams;
    pcen: PcenState;
    tail: Float64Array;
    /** Samples consumed (dropped from the tail) since configure/reset. */
    consumed: number;
    nextFrame: number;
}
export declare function createState(cfg?: SignalConfig, pcenParams?: PcenParams): DspState;
/** Pure message handler: the whole worker is `postMessage(handle(e.data, state))`. Unit-tested in Node. */
export declare function handle(message: DspMessage, state: DspState): DspEnvelope<DspResult>;
