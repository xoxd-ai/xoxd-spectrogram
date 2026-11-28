import type { Snippet } from 'svelte';
import { type PaletteName, type PcenParams, type SignalConfig, type SpectrogramData } from '../core/index.js';
export type Stage = 'waveform' | 'frames' | 'power' | 'mel' | 'logmel' | 'pcen';
export declare const STAGES: readonly Stage[];
export declare const STAGE_TITLES: Readonly<Record<Stage, string>>;
/** Fixed PCEN display range (no auto-gain); Ruby's reference run peaks at 5.85 on its first frame. */
export declare const PCEN_RANGE: readonly [number, number];
export declare const DEFAULT_REFERENCE = "/signal/panels/ruby-16000.json";
export declare const CAPTURE_PROCESSOR = "xoxd-spectrogram-capture";
/** The capture worklet: copies input channel 0 out in 128-sample blocks. No output, no playback. */
export declare const CAPTURE_WORKLET = "class XoxdSpectrogramCapture extends AudioWorkletProcessor {\n\tprocess(inputs) { const channel = inputs[0] && inputs[0][0]; if (channel) this.port.postMessage(channel.slice(0)); return true; }\n}\nregisterProcessor('xoxd-spectrogram-capture', XoxdSpectrogramCapture);\n";
export type LiveSpectrogramSource = {
    kind: 'mic';
    stream: MediaStream;
} | {
    kind: 'buffer';
    samples: Float32Array;
    sampleRate: number;
    audible?: boolean;
} | {
    kind: 'url';
    url: string;
    audible?: boolean;
} | {
    kind: 'analyser';
    analyser: AnalyserNode;
};
export interface FrameInfo {
    index: number;
    tSeconds: number;
    melDb: Float64Array;
    peakHz: number;
}
/** The default status line's data; a `status` snippet receives it. */
export interface LiveSpectrogramStatus {
    mode: 'live' | 'static';
    /** Where the shown values came from: the worker, the main thread, Ruby, or a legacy AnalyserNode. */
    engine: 'worker' | 'main' | 'ruby' | 'analyser';
    analysisRateHz: number;
    /** Set when the input arrived at another rate and was resampled in the browser. */
    inputRateHz: number | null;
    frames: number;
    processingMs: number;
    /** Largest |browser − Ruby| log-mel difference in dB, or null when no comparison applies. */
    deltaDb: number | null;
    peakHz: number;
    text: string;
}
export interface LiveSpectrogramProps {
    source?: LiveSpectrogramSource;
    config?: SignalConfig;
    stage?: Stage;
    pcen?: PcenParams;
    range?: [number, number];
    columns?: number;
    maxFps?: number;
    paused?: boolean;
    onFrame?: (frame: FrameInfo) => void;
    overlay?: Snippet<[{
        stage: Stage;
        frame: FrameInfo | null;
    }]>;
    onReady?: () => void;
    mode?: 'auto' | 'live' | 'static';
    /** Alias for mode 'static': deterministic render from `source.kind === 'buffer'` and/or `reference`. */
    static?: boolean;
    palette?: PaletteName;
    compute?: 'worker' | 'main';
    reference?: string | SpectrogramData;
    onError?: (message: string) => void;
    caption?: Snippet;
    status?: Snippet<[LiveSpectrogramStatus]>;
}
export type KeyOutcome = {
    kind: 'stage';
    stage: Stage;
} | {
    kind: 'pause';
} | {
    kind: 'step';
} | null;
/** Which demo action a key maps to. Escape, arrows and everything unlisted return null. */
export declare function keyOutcome(event: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    isComposing?: boolean;
}, stage: Stage): KeyOutcome;
/**
 * The root's keydown: maps the key, and only for a key the demo uses claims it (preventDefault so
 * Space does not scroll, stopPropagation so Reveal never sees it). Unclaimed keys, Escape above
 * all, are left untouched for slideOwnsKeyboard and installSlideMediaLifecycle.
 */
export declare function handleDemoKey(event: Parameters<typeof keyOutcome>[0] & {
    preventDefault(): void;
    stopPropagation(): void;
}, current: {
    stage: Stage;
    paused: boolean;
}): {
    stage: Stage;
    paused: boolean;
    step: boolean;
} | null;
export declare const KEY_LEGEND = "Space pause/resume \u00B7 1\u20136 stage \u00B7 [ ] previous/next stage \u00B7 . one hop (paused) \u00B7 Esc back to slides";
/**
 * 'auto' → static under ?print-pdf or ?static, outside a browser (SSR, print tools), without a
 * source, or when the source needs an AudioContext the browser lacks. A missing Worker does NOT
 * force static: the same pure handler runs on the main thread and the status line says "main".
 */
export declare function decideMode(mode: 'auto' | 'live' | 'static', env: {
    staticFlag?: boolean;
    search: string | null;
    source?: LiveSpectrogramSource;
    hasAudioContext: boolean;
}): 'live' | 'static';
export interface ReferenceData {
    /** Band-major dB, ascending frequency. */
    values: number[][];
    frequencies: number[];
    times: number[];
    /** 16-hex prefix of the input audio SHA-256 (or the payload's source_sha256 string). */
    sha16: string | null;
    engine: 'ruby' | 'browser';
}
/**
 * Accepts a SpectrogramData payload, a test fixture ({spectrogram: SpectrogramData}) or a Ruby
 * panel (values_db, input.sha256 — public/signal/panels/ruby-16000.json). Power payloads are
 * converted to dB with the payload's floor (1e-10).
 */
export declare function normaliseReference(raw: unknown, floor?: number): ReferenceData;
export interface Analysis {
    /** Frame-major rows. */
    melPower: Float64Array[];
    melDb: Float64Array[];
    pcen: Float64Array[];
    offsets: number[];
}
/** The whole build on one buffer at cfg.sampleRate, through the same core the worker runs. */
export declare function analyse(samples: ArrayLike<number>, cfg: SignalConfig, params: PcenParams): Analysis;
/** Heat stages from a Ruby log-mel payload: mel power = 10^(dB/10), PCEN through the core. */
export declare function analysisFromReference(ref: ReferenceData, cfg: SignalConfig, params: PcenParams): Analysis;
/** Largest |a − b| between frame-major browser rows and band-major reference values; null on shape mismatch. */
export declare function maxDeltaDb(rows: ArrayLike<number>[], reference: number[][]): number | null;
export declare function peakIndex(values: ArrayLike<number>): number;
/** The frame with the most total mel power: the deterministic frame static mode shows. */
export declare function loudestFrame(melPower: ArrayLike<number>[]): number;
export declare function peakOf(rows: ArrayLike<number>[]): number;
export interface View {
    /** Frame-major heat rows. */
    melPower: ArrayLike<number>[];
    melDb: ArrayLike<number>[];
    pcen: ArrayLike<number>[];
    /** Heat-grid width in frames (live: `columns`; static: every frame). */
    width: number;
    /** Samples at waveRate for the waveform and frame stages, or null when only Ruby values exist. */
    wave: ArrayLike<number> | null;
    waveRate: number;
    frame: {
        start: number;
        length: number;
        hop: number;
        window: 'hann' | 'blackman';
    } | null;
    /** One frame's power spectrum (Ruby convention) and its bin spacing. */
    power: ArrayLike<number> | null;
    binHz: number;
    /** Index of the frame the frame/power stages show. */
    frameIndex: number;
    frameSeconds: number;
    spanSeconds: number;
}
export declare function staticView(analysis: Analysis, samples: ArrayLike<number> | null, cfg: SignalConfig): View;
/**
 * Paints frame-major rows into an RGBA image `width` columns × bands rows: newest frame at the
 * right edge, lowest band at the bottom, empty history in the palette's floor colour.
 */
export declare function heatPixels(rows: ArrayLike<number>[], bands: number, width: number, range: readonly [number, number], table: Uint8ClampedArray, data: Uint8ClampedArray): Uint8ClampedArray<ArrayBufferLike>;
export interface AnalyserBand {
    first: number;
    weights: Float64Array;
    centerHz: number;
}
/** Blackman coherent gain: AnalyserNode dB (20 log10(|X|/N)) → Ruby-convention power. */
export declare const BLACKMAN_COHERENT_GAIN = 0.42;
/** HTK mel bank over AnalyserNode's fftSize/2 bins (no Nyquist bin), as frontend/LiveSpectrogram. */
export declare function analyserBank(sampleRate: number, fftSize: number, cfg: SignalConfig): AnalyserBand[];
export declare function analyserPower(db: ArrayLike<number>, out?: Float64Array<ArrayBuffer>): Float64Array;
export declare function analyserMel(power: ArrayLike<number>, bank: AnalyserBand[], out?: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer>;
export declare const formatHz: (hz: number) => string;
export declare const formatMs: (samples: number, rate: number) => string;
export declare function formatDelta(delta: number | null): string;
/** One line of units for the current stage (Hz, ms, bins, mel). */
export declare function stageUnits(stage: Stage, cfg: SignalConfig, params: PcenParams, range: readonly [number, number]): string;
export declare function shouldDraw(now: number, last: number | undefined, maxFps?: number): boolean;
declare const LiveSpectrogram: import("svelte").Component<LiveSpectrogramProps, {}, "stage" | "paused">;
type LiveSpectrogram = ReturnType<typeof LiveSpectrogram>;
export default LiveSpectrogram;
