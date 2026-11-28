import type { SignalConfig } from './config.js';
export interface AnnotationRecord {
    start_sample: number;
    end_sample: number;
    labels?: Record<string, boolean> | number[];
    frequency_low_hz?: number;
    frequency_high_hz?: number;
    expert_note?: string;
}
/** samples[start_sample, end_sample): the record's span, clamped to the clip. */
export declare function cropRecord(samples: ArrayLike<number>, record: Pick<AnnotationRecord, 'start_sample' | 'end_sample'>): Float32Array;
/** [1, nMels, 1 + floor((n - frameLength) / hop)]. */
export declare function tensorShape(sampleCount: number, cfg: SignalConfig): [1, number, number];
