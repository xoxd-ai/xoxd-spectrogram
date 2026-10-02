import { binCount, type SignalConfig } from './config.js';
import { plan, rfftPower } from './fft.js';

/** 0..n-frameLength step hop. No centre padding: Ruby, not librosa's center=True. */
export function frameOffsets(sampleCount: number, cfg: SignalConfig): number[] {
	if (sampleCount < cfg.frameLength) return [];
	const offsets: number[] = [];
	for (let offset = 0; offset <= sampleCount - cfg.frameLength; offset += cfg.hop) offsets.push(offset);
	return offsets;
}

/** 1 + floor((n - frameLength) / hop), or 0. */
export const frameCount = (sampleCount: number, cfg: SignalConfig) =>
	sampleCount < cfg.frameLength ? 0 : 1 + Math.floor((sampleCount - cfg.frameLength) / cfg.hop);

/** Frame centre in seconds, (offset + frameLength / 2) / sampleRate, as the Ruby payload. */
export const frameTime = (offset: number, cfg: SignalConfig) => (offset + cfg.frameLength / 2) / cfg.sampleRate;

/** frameLength samples from `offset`, times the Hann window unless window is false, zero-padded to nFft. */
export function frameAt(
	samples: ArrayLike<number>,
	offset: number,
	cfg: SignalConfig,
	{ window = true }: { window?: boolean } = {},
): Float64Array {
	const out = new Float64Array(cfg.nFft);
	const w = plan(cfg).window;
	for (let index = 0; index < cfg.frameLength; index += 1) {
		const value = Number(samples[offset + index] ?? 0);
		out[index] = window ? value * w[index] : value;
	}
	return out;
}

/** One row per frame (frame-major): LiveLab::Signal.power_frames. */
export function powerFrames(samples: ArrayLike<number>, cfg: SignalConfig): Float64Array[] {
	return frameOffsets(samples.length, cfg).map((offset) =>
		rfftPower(frameAt(samples, offset, cfg), cfg, new Float64Array(binCount(cfg))),
	);
}

/** Bin centre frequencies, bin * sampleRate / nFft. */
export function binFrequencies(cfg: SignalConfig): Float64Array {
	return Float64Array.from({ length: binCount(cfg) }, (_, bin) => (bin * cfg.sampleRate) / cfg.nFft);
}
