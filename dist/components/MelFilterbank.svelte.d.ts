import { type MelFilter, type PaletteName, type SignalConfig, type DemoMode } from '../core/index.js';
export type MelAxis = 'linear' | 'mel';
export type { DemoMode };
/** The design's onBandChange payload. */
export interface MelBandInfo {
    leftHz: number;
    centerHz: number;
    rightHz: number;
    bins: number;
    sum: 1;
}
/**
 * A Ruby mel-filterbank payload. Two shapes are accepted:
 * docs/research/mel-filterbank-2026-09-30.json (scripts/signal/ruby_figures.rb:
 * `default.filters` as `[first, weights]`, rounded to 6 dp) and the module fixture
 * test/fixtures/ruby/mel-filters-*.json (`filters` as `{first, weights}`, full precision).
 */
export interface MelReference {
    parameters?: Record<string, unknown>;
    edges_hz?: number[];
    filters?: ([number, number[]] | {
        first: number;
        weights: number[];
    })[];
    default?: {
        parameters?: Record<string, unknown>;
        edges_hz?: number[];
        filters?: ([number, number[]] | {
            first: number;
            weights: number[];
        })[];
    };
    source_sha256?: string | Record<string, string>;
    generator?: string;
}
/** A drawable bank and who computed it. */
export interface MelBank {
    config: SignalConfig;
    filters: MelFilter[];
    engine: 'ruby' | 'browser';
    /** 16-hex prefix of the Ruby source digest (signal.rb), when known. */
    source?: string;
}
export interface MelFilterbankStatus {
    engine: 'ruby' | 'browser';
    mode: 'live' | 'static';
    bands: number;
    bins: number;
    /** Largest |browser − Ruby| weight, when a matching Ruby reference is loaded. */
    maxDelta: number | null;
    source?: string;
}
/** Design §5.3: the committed Ruby figure for SIGNAL_DEFAULT. */
export declare const MEL_REFERENCE_DEFAULT = "docs/research/mel-filterbank-2026-09-30.json";
/** Shared contract: 'auto' is static when printing to PDF, with ?static, or without Worker/AudioContext. */
export declare function resolveMode(mode: DemoMode, env: {
    search?: string;
    hasWorker?: boolean;
    hasAudioContext?: boolean;
} | null): 'live' | 'static';
/** A Ruby payload (either shape) → a drawable bank labelled "ruby". Throws on a malformed payload. */
export declare function normaliseMelReference(reference: MelReference, fallback?: SignalConfig): MelBank;
/** core melFilters(config) → a drawable bank labelled "browser". */
export declare function browserBank(config: SignalConfig): MelBank;
/** Largest |a − b| over every weight; null when the banks have different parameters or layouts. */
export declare function maxWeightDelta(a: MelBank, b: MelBank): number | null;
/** The onBandChange payload, plus the details the readout prints. */
export declare function bandDetails(filter: MelFilter): {
    info: MelBandInfo;
    firstBin: number;
    lastBin: number;
    centerMel: number;
    peak: number;
    /** The measured sum (1 up to rounding) behind "weights sum to 1". */
    sum: number;
};
/**
 * The keyboard map (design §5.3), pure: L and M switch the axis; ← and → select a band
 * (from no selection, → picks the first and ← the last); Escape clears the selection.
 * `handled` is false for Escape with nothing selected and for every other key.
 */
export declare function melFilterbankKey(key: string, state: {
    axis: MelAxis;
    band: number | null;
    bands: number;
}): {
    axis: MelAxis;
    band: number | null;
    handled: boolean;
};
/**
 * The root's keydown, minus the component: modified and composing keys pass through;
 * a handled key is prevented and stopped here, except Escape, which bubbles unprevented
 * to installSlideMediaLifecycle (focus back to the slide, Reveal's arrows again).
 * Returns the next state, or null when the key is not this component's.
 */
export declare function melFilterbankKeydown(event: Pick<KeyboardEvent, 'key' | 'isComposing' | 'ctrlKey' | 'metaKey' | 'altKey' | 'preventDefault' | 'stopPropagation'>, state: {
    axis: MelAxis;
    band: number | null;
    bands: number;
}): {
    axis: MelAxis;
    band: number | null;
} | null;
/**
 * An element-level listener as an attachment. Svelte delegates `on*` attributes to the
 * mount target and `document`; these listeners stay on the element, so this component
 * never adds a document or window listener.
 */
export declare function listen<K extends keyof HTMLElementEventMap>(type: K, handler: (event: HTMLElementEventMap[K]) => void): (node: Element) => () => void;
export declare const KEY_LEGEND: readonly [readonly ["L", "linear axis (Hz)"], readonly ["M", "mel axis"], readonly ["← →", "select band"], readonly ["Esc", "clear selection"]];
export declare const VIEW: {
    width: number;
    left: number;
    right: number;
    top: number;
    triangles: number;
    gap: number;
    bars: number;
    axis: number;
};
/** x in viewBox units for a frequency on the chosen axis. */
export declare function xOf(hz: number, axis: MelAxis, config: SignalConfig): number;
/** One triangle as SVG points: zero at the neighbouring bins, the unit-sum weights between. */
export declare function trianglePoints(filter: MelFilter, axis: MelAxis, config: SignalConfig, peak: number): string;
/** Axis ticks: every 1000 Hz, or every 500 mel. */
export declare function ticks(axis: MelAxis, config: SignalConfig): {
    x: number;
    label: string;
}[];
export declare const formatHz: (hz: number) => string;
export declare const formatDelta: (delta: number) => string;
import type { Snippet } from 'svelte';
interface Props {
    config?: SignalConfig;
    axis?: MelAxis;
    band?: number | null;
    /** One power row (nFft/2+1 bins): band energies (applyMel) are drawn as bars. */
    spectrum?: ArrayLike<number>;
    onBandChange?: (band: number, info: MelBandInfo) => void;
    onReady?: () => void;
    mode?: DemoMode;
    palette?: PaletteName;
    /** Accepted for the shared contract; the bank is computed once on the main thread. */
    compute?: 'worker' | 'main';
    reference?: string | MelReference;
    onError?: (message: string) => void;
    caption?: Snippet;
    status?: Snippet<[MelFilterbankStatus]>;
}
declare const MelFilterbank: import("svelte").Component<Props, {}, "axis" | "band">;
type MelFilterbank = ReturnType<typeof MelFilterbank>;
export default MelFilterbank;
