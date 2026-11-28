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
export declare const SIGNAL_DEFAULT: Readonly<SignalConfig>;
/** = LiveLab::Signal::Recipe::CONFIG (2026 reconstruction of the 2021 front end). */
export declare const RECIPE_2021: Readonly<SignalConfig>;
export interface PcenParams {
    timeConstant: number;
    gain: number;
    bias: number;
    power: number;
    eps: number;
    inputScale: number;
}
/** = LiveLab::Signal::Pcen::DEFAULT (librosa.pcen defaults, power scaled by 2**31). */
export declare const PCEN_DEFAULT: Readonly<PcenParams>;
/** Same guards as the Ruby Data.define initialiser; throws RangeError. */
export declare function validateConfig(cfg: SignalConfig): SignalConfig;
export declare function validatePcen(params: PcenParams): PcenParams;
/** nFft / 2 + 1, including the Nyquist bin (Ruby Config#bins). */
export declare const binCount: (cfg: SignalConfig) => number;
/** Config#to_h_public, for payloads that sit beside Ruby's. */
export declare function publicParameters(cfg: SignalConfig): {
    sample_rate_hz: number;
    window: string;
    window_samples: number;
    fft_samples: number;
    hop_samples: number;
    mel_bands: number;
    fmin_hz: number;
    fmax_hz: number;
    mel_scale: string;
    filter_norm: string;
    power_scale: string;
    log: string;
};
