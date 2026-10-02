import { describe, expect, it } from 'vitest';
import { SIGNAL_DEFAULT } from '../../src/core/config.js';
import { rfftPower } from '../../src/core/fft.js';
import { resample, resampledLength } from '../../src/core/resample.js';
import { frameAt } from '../../src/core/stft.js';

// Ruby has no resampler, so this is property-tested, never compared to a reference.
const tone = (hz: number, rate: number, seconds: number, amplitude = 0.5) =>
	Float64Array.from(
		{ length: Math.round(rate * seconds) },
		(_, n) => amplitude * Math.sin((2 * Math.PI * hz * n) / rate),
	);

const spectrumAt = (samples: ArrayLike<number>) => rfftPower(frameAt(samples, 4000, SIGNAL_DEFAULT), SIGNAL_DEFAULT);
const db = (power: number) => 10 * Math.log10(Math.max(power, 1e-30));

describe('resample', () => {
	it('output length is round(n * to / from)', () => {
		expect(resampledLength(48_000, 48_000, 16_000)).toBe(16_000);
		expect(resample(new Float64Array(44_101), 44_100, 16_000)).toHaveLength(Math.round((44_101 * 16_000) / 44_100));
		expect(resample(new Float64Array(10), 16_000, 16_000)).toHaveLength(10);
	});

	it('a 1 kHz sine at 48 kHz peaks in bin 32 (1000 Hz) after 48k → 16k, level kept', () => {
		const out = resample(tone(1000, 48_000, 0.5), 48_000, 16_000);
		const power = spectrumAt(out);
		const peak = power.indexOf(Math.max(...power));
		expect(peak).toBe(32);
		const reference = spectrumAt(tone(1000, 16_000, 0.5));
		expect(Math.abs(db(power[32]) - db(reference[32]))).toBeLessThan(0.1);
	});

	it('attenuates content above the new Nyquist by at least 60 dB (12 kHz would alias to 4 kHz)', () => {
		const wanted = spectrumAt(resample(tone(1000, 48_000, 0.5), 48_000, 16_000));
		const alias = spectrumAt(resample(tone(12_000, 48_000, 0.5), 48_000, 16_000));
		expect(db(wanted[32]) - db(Math.max(...alias))).toBeGreaterThanOrEqual(60);
	});
});
