import type { SignalConfig } from './config.js';
import { frameCount } from './stft.js';

export interface AnnotationRecord {
	start_sample: number;
	end_sample: number;
	labels?: Record<string, boolean> | number[];
	frequency_low_hz?: number;
	frequency_high_hz?: number;
	expert_note?: string;
}

/** samples[start_sample, end_sample): the record's span, clamped to the clip. */
export function cropRecord(
	samples: ArrayLike<number>,
	record: Pick<AnnotationRecord, 'start_sample' | 'end_sample'>,
): Float32Array {
	const start = Math.max(0, Math.min(samples.length, Math.trunc(record.start_sample)));
	const end = Math.max(start, Math.min(samples.length, Math.trunc(record.end_sample)));
	return Float32Array.from({ length: end - start }, (_, index) => samples[start + index]);
}

/** [1, nMels, 1 + floor((n - frameLength) / hop)]. */
export function tensorShape(sampleCount: number, cfg: SignalConfig): [1, number, number] {
	return [1, cfg.nMels, frameCount(sampleCount, cfg)];
}
