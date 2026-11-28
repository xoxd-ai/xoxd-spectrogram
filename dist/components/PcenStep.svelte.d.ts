import { type PaletteName, type PcenParams, type SignalConfig, type SpectrogramData } from '../core/index.js';
export type PcenStepInput = {
    kind: 'payload';
    melPower: SpectrogramData;
} | {
    kind: 'synthetic-burst';
} | {
    kind: 'url';
    url: string;
};
/** The default status line's data; a `status` snippet receives it. */
export interface PcenStepStatus {
    engine: 'main';
    mode: 'live' | 'static';
    sampleRate: number;
    hop: number;
    frames: number;
    bands: number;
    smoothing: number;
    /** Largest |browser − Ruby| for the shown PCEN, or null when no Ruby values apply. */
    deltaVsRuby: number | null;
    /** What the Δ was measured against. */
    deltaAgainst: string | null;
    source: string;
}
/**
 * docs/research/pcen-step-2026-09-30.json `marks` (Ruby, rounded to 6 places): the synthetic
 * one-band burst through Pcen.apply at librosa's defaults. Shown as reference ticks.
 */
export declare const PCEN_STEP_MARKS: Readonly<{
    before: 0.365067;
    onset: 4.643546;
    end_of_burst: 1.309831;
    six_after: 0.021877;
    minimum_after: 0.019484;
    minimum_after_frame: 110;
}>;
/** Frame index of each mark on the synthetic burst. */
export declare const PCEN_STEP_MARK_FRAMES: Readonly<{
    before: 99;
    onset: 100;
    end_of_burst: 109;
    six_after: 115;
    minimum_after: 110;
}>;
/** 200 frames at 1e-6 with frames 100–109 at 1e-4: one band of synthetic mel power, not audio. */
export declare function syntheticBurst(): Float64Array[];
/** Band-major payload → frame-major mel power. A dB payload is converted back with 10^(dB/10). */
export declare function melPowerRows(data: SpectrogramData): {
    rows: Float64Array[];
    fromDb: boolean;
};
export interface PcenView {
    bands: number;
    frames: number;
    band: number;
    smoothing: number;
    /** Frame-major log-mel dB, 10 log10(max(power, floor)). */
    logMelDb: Float64Array[];
    /** Frame-major PCEN. */
    pcen: Float64Array[];
    /** The selected band over time: E and M in dB re mel power, and PCEN. */
    trace: {
        energyDb: number[];
        memoryDb: number[];
        pcen: number[];
    };
    pcenRange: [number, number];
    peak: {
        frame: number;
        value: number;
    };
}
export declare const clampBand: (band: number, bands: number) => number;
/** Everything the view draws, from frame-major mel power. Pure; the core does the maths. */
export declare function computePcenView(melPower: ArrayLike<number>[], cfg: SignalConfig, params: PcenParams, band: number): PcenView;
/** Largest |browser − Ruby mark| on a one-band burst trace. */
export declare function burstMarksDelta(trace: ArrayLike<number>): number;
export declare const sameParams: (a: PcenParams, b: PcenParams) => boolean;
/** δ uses a log slider over 0.1–10. */
export declare const biasToSlider: (bias: number) => number;
export declare const sliderToBias: (position: number) => number;
export type ResolvedMode = 'live' | 'static';
/** 'auto' → static under Reveal's ?print-pdf or with ?static; otherwise live. */
export declare function resolveMode(mode: 'auto' | 'live' | 'static', search?: string): ResolvedMode;
export interface KeyLike {
    key: string;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    isComposing?: boolean;
    preventDefault(): void;
    stopPropagation(): void;
}
/**
 * The root's keydown. Only R (reset) is ours; the sliders keep their own keys. Escape is never
 * prevented or stopped, so the deck's capture-phase handler returns focus to the slide.
 */
export declare function handlePcenKey(event: KeyLike, enabled: boolean, reset: () => void): boolean;
/** A Ruby reference: a PCEN SpectrogramData payload, or the pcen-step figure JSON. */
export interface PcenReference {
    /** Band-major PCEN. */
    values: number[][];
    sha: string | null;
    label: string;
}
export declare function readReference(json: unknown): PcenReference | null;
/** Largest |browser − Ruby| when shapes match, else null. Ruby values are band-major. */
export declare function referenceDelta(pcen: Float64Array[], reference: PcenReference): number | null;
export declare const formatSmoothing: (s: number) => string;
/** Polyline points for a series over [0, width] × [0, height], value range [low, high]. */
export declare function polyline(series: ArrayLike<number>, width: number, height: number, low: number, high: number): string;
import type { Snippet } from 'svelte';
interface Props {
    input?: PcenStepInput;
    config?: SignalConfig;
    params?: PcenParams;
    band?: number;
    onParamsChange?: (p: PcenParams, s: number) => void;
    onReady?: () => void;
    mode?: 'auto' | 'live' | 'static';
    palette?: PaletteName;
    compute?: 'worker' | 'main';
    reference?: string | SpectrogramData;
    onError?: (message: string) => void;
    caption?: Snippet;
    status?: Snippet<[PcenStepStatus]>;
}
declare const PcenStep: import("svelte").Component<Props, {}, "params">;
type PcenStep = ReturnType<typeof PcenStep>;
export default PcenStep;
