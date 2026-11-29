import type { PcenParams, SignalConfig } from '../core/config.js';
import type { SpectrogramData } from '../core/payload.js';
/** useWorker's envelope (tinyland-composables 0.2.4): {id, type, payload} in. */
export interface DspMessage<T extends DspRequest = DspRequest> {
    id: number;
    type: T['type'];
    payload: T['payload'];
}
/** {id, type, success, data, error} out. */
export interface DspEnvelope<T = unknown> {
    id: number;
    type: string;
    success: boolean;
    data?: T;
    error?: string;
}
export type DspRequest = {
    type: 'configure';
    payload: {
        cfg: SignalConfig;
        pcen?: PcenParams;
    };
} | {
    type: 'frames';
    payload: {
        samples: Float32Array | number[];
        withPcen?: boolean;
    };
} | {
    type: 'spectrogram';
    payload: {
        samples: Float32Array | number[];
        sampleRate: number;
        cfg?: SignalConfig;
        outputs?: {
            scale?: 'mel' | 'linear';
            compression?: 'db' | 'power';
        };
    };
} | {
    type: 'reset';
    payload?: undefined;
};
export interface FramesResult {
    /** Index of the first frame in this batch since the last configure/reset. */
    firstFrame: number;
    /** Frame offsets in samples since the last configure/reset. */
    offsets: number[];
    melPower: Float64Array[];
    melDb: Float64Array[];
    pcen?: Float64Array[];
}
export interface SpectrogramResult {
    data: SpectrogramData;
    /** Set when the input was resampled in the browser before analysis. */
    resampledFrom?: number;
}
export interface ConfigureResult {
    cfg: SignalConfig;
    pcen: PcenParams;
    smoothing: number;
}
export type DspResult = ConfigureResult | FramesResult | SpectrogramResult | {
    reset: true;
};
