/**
 * Analysis settings, mirroring LiveLab::Signal::Config (app/services/live_lab/signal.rb)
 * and LiveLab::Signal::Pcen::Params (signal/pcen.rb). Ruby is the measured reference;
 * these are the same numbers, not a second source of truth.
 */
export interface SignalConfig {
	sampleRate: number;
	frameLength: number;
	nFft: number;
	hop: number;
	nMels: number;
	fmin: number;
	fmax: number;
	floor: number;
}

/** = LiveLab::Signal::DEFAULT (ml/worker.py logmel-stats-v1). */
export const SIGNAL_DEFAULT: Readonly<SignalConfig> = Object.freeze({
	sampleRate: 16_000,
	frameLength: 400,
	nFft: 512,
	hop: 160,
	nMels: 40,
	fmin: 20,
	fmax: 7600,
	floor: 1e-10,
});

/** = LiveLab::Signal::Recipe::CONFIG (2026 reconstruction of the 2021 front end). */
export const RECIPE_2021: Readonly<SignalConfig> = Object.freeze({
	sampleRate: 22_050,
	frameLength: 551,
	nFft: 1024,
	hop: 221,
	nMels: 128,
	fmin: 400,
	fmax: 11_025,
	floor: 1e-10,
});

export interface PcenParams {
	timeConstant: number;
	gain: number;
	bias: number;
	power: number;
	eps: number;
	inputScale: number;
}

/** = LiveLab::Signal::Pcen::DEFAULT (librosa.pcen defaults, power scaled by 2**31). */
export const PCEN_DEFAULT: Readonly<PcenParams> = Object.freeze({
	timeConstant: 0.4,
	gain: 0.98,
	bias: 2,
	power: 0.5,
	eps: 1e-6,
	inputScale: 2 ** 31,
});

/** Same guards as the Ruby Data.define initialiser; throws RangeError. */
export function validateConfig(cfg: SignalConfig): SignalConfig {
	const { sampleRate, frameLength, nFft, hop, nMels, fmin, fmax, floor } = cfg;
	if (!Number.isInteger(nFft) || nFft < 8 || nFft > 65_536 || (nFft & (nFft - 1)) !== 0)
		throw new RangeError('nFft must be a power of two from 8 through 65536');
	if (!Number.isInteger(frameLength) || frameLength < 2 || frameLength > nFft || !Number.isInteger(hop) || hop <= 0)
		throw new RangeError('frameLength must fit inside nFft and hop must be positive');
	if (!Number.isInteger(sampleRate) || sampleRate <= 0 || !Number.isInteger(nMels) || nMels < 1 || nMels > 256)
		throw new RangeError('sampleRate must be positive and nMels must be 1 through 256');
	if (!(fmin >= 0 && fmin < fmax && fmax <= sampleRate / 2 && floor > 0))
		throw new RangeError('0 <= fmin < fmax <= Nyquist and a positive floor are required');
	return cfg;
}

export function validatePcen(params: PcenParams): PcenParams {
	for (const value of Object.values(params))
		if (!(Number.isFinite(value) && value > 0)) throw new RangeError('PCEN parameters must be positive and finite');
	return params;
}

/** nFft / 2 + 1, including the Nyquist bin (Ruby Config#bins). */
export const binCount = (cfg: SignalConfig) => cfg.nFft / 2 + 1;

/** Config#to_h_public, for payloads that sit beside Ruby's. */
export function publicParameters(cfg: SignalConfig) {
	return {
		sample_rate_hz: cfg.sampleRate,
		window: 'periodic Hann',
		window_samples: cfg.frameLength,
		fft_samples: cfg.nFft,
		hop_samples: cfg.hop,
		mel_bands: cfg.nMels,
		fmin_hz: cfg.fmin,
		fmax_hz: cfg.fmax,
		mel_scale: 'htk',
		filter_norm: 'unit-sum',
		power_scale: '|X|^2 / sum(window)^2',
		log: `10*log10(max(power, ${cfg.floor}))`,
	};
}
