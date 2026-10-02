import { describe, expect, it } from 'vitest';
import { SIGNAL_DEFAULT } from '../../src/core/config.js';
import { rfftPower } from '../../src/core/fft.js';
import { cropRecord, tensorShape } from '../../src/core/crop.js';
import { logMel, spectrogram } from '../../src/core/payload.js';
import { frameAt, frameCount, frameOffsets, powerFrames } from '../../src/core/stft.js';
import { fixture, maxAbsDiff, maxRelDiff, reference } from '../helpers.js';

const samples = reference();

describe('STFT power frames', () => {
	const ruby = fixture('power-frames-reference16k');

	it('frames without centre padding: 98 offsets, 0..15600 step 160', () => {
		expect(frameOffsets(samples.length, SIGNAL_DEFAULT)).toEqual(ruby.offsets);
		expect(frameCount(samples.length, SIGNAL_DEFAULT)).toBe(ruby.frame_count);
	});

	it.each(['0', '21', '97'])('frame %s: |X|^2 / sum(w)^2 over 257 bins within 1e-9 relative', (key) => {
		const frame = Number(key);
		const expected: number[] = ruby.frames[key];
		const power = rfftPower(frameAt(samples, ruby.offsets[frame], SIGNAL_DEFAULT), SIGNAL_DEFAULT);
		expect(power).toHaveLength(257);
		// Bins far below the frame's peak carry FFT rounding noise relative to the peak, not to themselves.
		const tiny = Math.max(Math.max(...expected) * 1e-6, 1e-300);
		expect(maxRelDiff(power, expected, tiny)).toBeLessThanOrEqual(1e-9);
	});

	it('powerFrames is frame-major, one row per offset', () => {
		const rows = powerFrames(samples, SIGNAL_DEFAULT);
		expect(rows).toHaveLength(98);
		expect(maxRelDiff(rows[21], ruby.frames['21'], Math.max(...ruby.frames['21']) * 1e-6)).toBeLessThanOrEqual(1e-9);
	});
});

describe('log-mel', () => {
	const ruby = fixture('logmel-reference16k').spectrogram;

	it('Signal.spectrogram(scale: mel, compression: db): 40 x 98 within 1e-6 dB', () => {
		const ours = spectrogram(samples, SIGNAL_DEFAULT, { scale: 'mel', compression: 'db' });
		expect([ours.bands, ours.frames]).toEqual([ruby.bands, ruby.frames]);
		expect(ours.display_range).toEqual(ruby.display_range);
		expect(maxAbsDiff(ours.frequencies_hz!, ruby.frequencies_hz)).toBeLessThanOrEqual(1e-9);
		expect(maxAbsDiff(ours.times_seconds!, ruby.times_seconds)).toBeLessThanOrEqual(1e-12);
		let worst = 0;
		ours.values.forEach((row, band) => (worst = Math.max(worst, maxAbsDiff(row, ruby.values[band]))));
		expect(worst).toBeLessThanOrEqual(1e-6);
		expect(ours.engine).toBe('browser');
	});
});

describe('record to tensor', () => {
	const ruby = fixture('record-crop');

	it('crops [start_sample, end_sample) and gives [1, 40, 48] for 8000 samples', () => {
		const crop = cropRecord(samples, ruby.record);
		expect(crop.length).toBe(ruby.cropped_samples);
		expect(tensorShape(crop.length, SIGNAL_DEFAULT)).toEqual(ruby.shape);
	});

	it('log-mel of the crop matches Ruby within 1e-6 dB', () => {
		// The crop is Float32 for transfer; analyse the Float64 span itself, as Ruby does.
		const span = samples.slice(ruby.record.start_sample, ruby.record.end_sample);
		const rows = logMel(span, SIGNAL_DEFAULT);
		expect(rows).toHaveLength(48);
		let worst = 0;
		rows.forEach((row, frame) => (worst = Math.max(worst, maxAbsDiff(row, ruby.log_mel[frame]))));
		expect(worst).toBeLessThanOrEqual(1e-6);
	});
});
