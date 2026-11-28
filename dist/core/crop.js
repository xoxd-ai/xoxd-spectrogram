import { frameCount } from './stft.js';
/** samples[start_sample, end_sample): the record's span, clamped to the clip. */
export function cropRecord(samples, record) {
    const start = Math.max(0, Math.min(samples.length, Math.trunc(record.start_sample)));
    const end = Math.max(start, Math.min(samples.length, Math.trunc(record.end_sample)));
    return Float32Array.from({ length: end - start }, (_, index) => samples[start + index]);
}
/** [1, nMels, 1 + floor((n - frameLength) / hop)]. */
export function tensorShape(sampleCount, cfg) {
    return [1, cfg.nMels, frameCount(sampleCount, cfg)];
}
