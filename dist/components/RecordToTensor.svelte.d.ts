import { type AnnotationRecord, type PaletteName, type PcenParams, type SignalConfig, type SpectrogramData } from '../core/index.js';
/**
 * RecordToTensor (design §5.6): an annotation record through crop → resample → features → [1, F, T].
 * The helpers below are pure and exported for tests (test/components/RecordToTensor.test.ts); they
 * live in this file because the component lane must not edit shared modules.
 */
export type Features = 'logmel' | 'pcen';
export type Mode = 'auto' | 'live' | 'static';
export type AudioInput = {
    samples: Float32Array;
    sampleRate: number;
} | {
    url: string;
};
export interface TensorEvent {
    shape: [1, number, number];
    data: Float32Array;
    record: AnnotationRecord;
}
export interface RecordTensor {
    record: AnnotationRecord;
    /** Source-rate span actually cropped (clamped to the clip). */
    start: number;
    end: number;
    sourceRate: number;
    targetRate: number;
    resampled: boolean;
    /** n: samples fed to the front end, after resampling. */
    sampleCount: number;
    /** Frame-major feature rows (Float64), the numbers Ruby is compared with. */
    rows: Float64Array[];
    shape: [1, number, number];
    /** [1, F, T] row-major (band-major): data[f * T + t]. */
    data: Float32Array;
    /** Display range for the heat grid. */
    range: [number, number];
    features: Features;
}
export interface RecordToTensorStatus {
    engine: 'browser';
    computeOn: 'main';
    features: Features;
    sourceRate: number;
    sampleRate: number;
    sampleCount: number;
    frames: number;
    shape: [1, number, number];
    deltaDb: number | null;
    staticMode: boolean;
}
export declare const STAGES: readonly ["record", "waveform", "resample", "tensor"];
export type Stage = (typeof STAGES)[number];
export declare const STAGE_TITLES: Record<Stage, string>;
export declare const KEY_LEGEND = "\u2191 \u2193 record \u00B7 \u2190 \u2192 stage \u00B7 Enter recompute";
/** crop (source rate) → resample → features → [1, F, T]; throws RangeError on a bad config. */
export declare function recordTensor(samples: ArrayLike<number>, sourceRate: number, record: AnnotationRecord, cfg?: SignalConfig, features?: Features, params?: PcenParams): RecordTensor;
/** "[1, 40, 48]", or "[B=8, 1, 40, 48]" when a batch size is given. */
export declare function shapeLabel(shape: readonly number[], batch?: number): string;
/** "T = 1 + ⌊(8000 − 400)/160⌋ = 48 frames" (n is the post-resample sample count). */
export declare function frameFormula(sampleCount: number, cfg: SignalConfig): string;
/** "48000 → 16000 Hz, browser windowed-sinc", or "none (already 16000 Hz)". */
export declare function resampleNote(fromHz: number, toHz: number): string;
export interface KeyState {
    selected: number;
    count: number;
    stage: number;
}
export interface KeyResult {
    selected: number;
    stage: number;
    recompute: boolean;
}
/** The component's keys; null means "not ours": the event bubbles untouched (Escape always does). */
export declare function keyAction(key: string, { selected, count, stage }: KeyState): KeyResult | null;
/** Mel bands whose centre lies inside the record's descriptive frequency band, or null. */
export declare function bandRows(record: Pick<AnnotationRecord, 'frequency_low_hz' | 'frequency_high_hz'>, cfg: SignalConfig): {
    low: number;
    high: number;
} | null;
/** Peak-normalised min/max envelope as one closed SVG path in a width × height box. */
export declare function envelopePath(samples: ArrayLike<number>, width: number, height: number): string;
/** Labels as text: true keys of a map, or the hot indices of a multi-hot vector. */
export declare function labelText(labels: AnnotationRecord['labels']): string;
export declare const hzText: (hz: number) => string;
export declare const msText: (samples: number, rate: number) => string;
/** Largest |browser − Ruby| when the reference payload has the tensor's shape (band-major values). */
export declare function referenceDelta(tensor: RecordTensor, reference: SpectrogramData | null): number | null;
/** Sample rate of a mono PCM16 WAV's fmt chunk, or null (shared-helper candidate: core/wav.ts). */
export declare function wavSampleRate(bytes: ArrayBuffer): number | null;
import type { Snippet } from 'svelte';
interface Props {
    records: AnnotationRecord[];
    selected?: number;
    audio: AudioInput;
    config?: SignalConfig;
    features?: Features;
    batch?: number;
    onTensor?: (t: TensorEvent) => void;
    /** Deterministic render from the provided buffer: no fetch of audio, no motion (tests, PDF capture). */
    static?: boolean;
    onReady?: () => void;
    mode?: Mode;
    palette?: PaletteName;
    /** Record-sized one-shot work runs on the main thread; 'worker' is accepted and reported as main. */
    compute?: 'worker' | 'main';
    reference?: string | SpectrogramData;
    onError?: (message: string) => void;
    caption?: Snippet;
    status?: Snippet<[RecordToTensorStatus]>;
}
declare const RecordToTensor: import("svelte").Component<Props, {}, "selected">;
type RecordToTensor = ReturnType<typeof RecordToTensor>;
export default RecordToTensor;
