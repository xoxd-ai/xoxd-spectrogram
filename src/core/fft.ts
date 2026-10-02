import FFT from 'fft.js';
import { binCount, type SignalConfig } from './config.js';
import { hannPeriodic, windowSum } from './window.js';

interface Plan {
	fft: FFT;
	input: number[];
	output: number[];
	window: Float64Array;
	powerScale: number;
}

const plans = new Map<string, Plan>();

/** Per-config tables (window, sum(window)^2, an fft.js plan), like LiveLab::Signal.tables. */
export function plan(cfg: SignalConfig): Plan {
	const key = `${cfg.nFft}:${cfg.frameLength}`;
	let found = plans.get(key);
	if (!found) {
		const fft = new FFT(cfg.nFft);
		const window = hannPeriodic(cfg.frameLength);
		const sum = windowSum(window);
		found = {
			fft,
			input: new Array<number>(cfg.nFft).fill(0),
			output: fft.createComplexArray(),
			window,
			powerScale: sum ** 2,
		};
		plans.set(key, found);
	}
	return found;
}

/**
 * |X[k]|^2 / sum(window)^2 for k = 0..nFft/2 of one already-windowed frame, zero-padded
 * at the end to nFft. fft.js 4.0.4 is a float64 radix-4 transform, so this matches
 * Ruby's radix-2 FFT to rounding error, not bit for bit.
 */
export function rfftPower(
	frame: ArrayLike<number>,
	cfg: SignalConfig,
	out = new Float64Array(binCount(cfg)),
): Float64Array {
	const p = plan(cfg);
	const { input, output } = p;
	const n = Math.min(frame.length, cfg.nFft);
	for (let index = 0; index < cfg.nFft; index += 1) input[index] = index < n ? frame[index] : 0;
	p.fft.realTransform(output, input);
	p.fft.completeSpectrum(output);
	const bins = binCount(cfg);
	for (let bin = 0; bin < bins; bin += 1) {
		const re = output[2 * bin];
		const im = output[2 * bin + 1];
		out[bin] = (re * re + im * im) / p.powerScale;
	}
	return out;
}
