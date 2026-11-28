import { PCEN_DEFAULT, SIGNAL_DEFAULT, validateConfig, validatePcen, } from '../core/config.js';
import { rfftPower } from '../core/fft.js';
import { decibel } from '../core/log.js';
import { melFilters, melRow } from '../core/mel.js';
import { spectrogram } from '../core/payload.js';
import { PcenState } from '../core/pcen.js';
import { resample } from '../core/resample.js';
import { frameAt } from '../core/stft.js';
export function createState(cfg = SIGNAL_DEFAULT, pcenParams = PCEN_DEFAULT) {
    validateConfig(cfg);
    validatePcen(pcenParams);
    return {
        cfg,
        pcenParams,
        pcen: new PcenState(cfg, pcenParams),
        tail: new Float64Array(0),
        consumed: 0,
        nextFrame: 0,
    };
}
function frames(state, samples, withPcen) {
    const { cfg } = state;
    const buffer = new Float64Array(state.tail.length + samples.length);
    buffer.set(state.tail);
    for (let index = 0; index < samples.length; index += 1)
        buffer[state.tail.length + index] = samples[index];
    const bank = melFilters(cfg);
    const result = {
        firstFrame: state.nextFrame,
        offsets: [],
        melPower: [],
        melDb: [],
        pcen: withPcen ? [] : undefined,
    };
    let offset = 0;
    for (; offset + cfg.frameLength <= buffer.length; offset += cfg.hop) {
        const mel = melRow(rfftPower(frameAt(buffer, offset, cfg), cfg), bank);
        result.offsets.push(state.consumed + offset);
        result.melPower.push(mel);
        result.melDb.push(Float64Array.from(mel, (value) => decibel(value, cfg.floor)));
        // PCEN state advances on every frame, shown or not, so toggling it mid-stream stays honest.
        const p = state.pcen.step(mel);
        if (withPcen)
            result.pcen.push(p);
        state.nextFrame += 1;
    }
    state.tail = buffer.slice(offset);
    state.consumed += offset;
    return result;
}
/** Pure message handler: the whole worker is `postMessage(handle(e.data, state))`. Unit-tested in Node. */
export function handle(message, state) {
    const { id, type } = message;
    try {
        let data;
        switch (message.type) {
            case 'configure': {
                const { cfg, pcen = PCEN_DEFAULT } = message.payload;
                Object.assign(state, createState(cfg, pcen));
                data = { cfg: state.cfg, pcen: state.pcenParams, smoothing: state.pcen.s };
                break;
            }
            case 'frames': {
                const { samples, withPcen = false } = message.payload;
                data = frames(state, samples, withPcen);
                break;
            }
            case 'spectrogram': {
                const { samples, sampleRate, cfg = state.cfg, outputs = {}, } = message.payload;
                validateConfig(cfg);
                const resampled = sampleRate !== cfg.sampleRate;
                const input = resampled ? resample(samples, sampleRate, cfg.sampleRate) : samples;
                data = {
                    data: spectrogram(input, cfg, outputs),
                    ...(resampled ? { resampledFrom: sampleRate } : {}),
                };
                break;
            }
            case 'reset':
                Object.assign(state, createState(state.cfg, state.pcenParams));
                data = { reset: true };
                break;
            default:
                throw new Error(`unknown request type: ${String(type)}`);
        }
        return { id, type, success: true, data };
    }
    catch (error) {
        return { id, type, success: false, error: error instanceof Error ? error.message : String(error) };
    }
}
