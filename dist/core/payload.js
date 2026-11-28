import { publicParameters } from './config.js';
import { decibels } from './log.js';
import { applyMel, melEdges } from './mel.js';
import { binFrequencies, frameOffsets, frameTime, powerFrames } from './stft.js';
export const LAYOUT = 'band-major; ascending frequency; time increases across columns';
/** Frame-major rows → band-major number[][]. */
export function transpose(rows) {
    const bands = rows[0]?.length ?? 0;
    return Array.from({ length: bands }, (_, band) => Array.from(rows, (row) => row[band]));
}
/** Frame-major rows (power, mel power, dB or PCEN) → payload; the browser twin of Signal.spectrogram's tail. */
export function toPayload(rows, cfg, { scale = 'mel', compression = 'db', offsets } = {}) {
    const frequencies = scale === 'mel' ? melEdges(cfg).slice(1, cfg.nMels + 1) : Array.from(binFrequencies(cfg));
    let range;
    if (compression === 'db')
        range = [10 * Math.log10(cfg.floor), 0];
    else {
        let peak = -Infinity;
        for (const row of rows)
            for (let index = 0; index < row.length; index += 1)
                peak = Math.max(peak, row[index]);
        range = [0, peak > 0 ? peak : 1];
    }
    const times = (offsets ?? rows.map((_, index) => index * cfg.hop)).map((offset) => frameTime(offset, cfg));
    return {
        scale,
        compression,
        unit: compression === 'db' ? 'dB' : 'power',
        bands: frequencies.length,
        frames: rows.length,
        frequencies_hz: frequencies,
        times_seconds: times,
        values: transpose(rows),
        display_range: range,
        parameters: publicParameters(cfg),
        layout: LAYOUT,
        engine: 'browser',
    };
}
/** Samples → payload, the same numbers as LiveLab::Signal.spectrogram. */
export function spectrogram(samples, cfg, options = {}) {
    const { scale = 'mel', compression = 'db' } = options;
    if (samples.length < cfg.frameLength)
        throw new RangeError('the clip is shorter than one analysis frame');
    let rows = powerFrames(samples, cfg);
    if (scale === 'mel')
        rows = applyMel(rows, cfg);
    const values = compression === 'db' ? decibels(rows, cfg.floor) : rows;
    return toPayload(values, cfg, { scale, compression, offsets: frameOffsets(samples.length, cfg) });
}
/** Log-mel, frame-major (Signal.log_mel). */
export function logMel(samples, cfg) {
    return decibels(applyMel(powerFrames(samples, cfg), cfg), cfg.floor);
}
