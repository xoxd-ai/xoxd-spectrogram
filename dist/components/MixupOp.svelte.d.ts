import { type PaletteName } from '../core/palette.js';
import type { SpectrogramData } from '../core/payload.js';
export type MixupRule = 'mixup' | 'background';
export type MixDomain = 'power' | 'db';
export declare const RULES: readonly MixupRule[];
export interface MixupInput {
    name: string;
    /** compression: 'power' (mel power, band-major), e.g. /api/signal/demo/:id?scale=mel&compression=power */
    data: SpectrogramData;
    labels: number[];
}
export interface MixupStatus {
    engine: 'browser';
    static: boolean;
    rule: MixupRule;
    lambda: number;
    domain: MixDomain;
    bands: number;
    frames: number;
    /** Largest |dB(browser mix) − dB(Ruby mix)| when a Ruby reference is given. */
    deltaVsRubyDb: number | null;
}
/** Background mixup's Uniform(1 − param, 1); param 0.4 is the recipe's. */
export declare const BACKGROUND_PARAM = 0.4;
/** 10 log10(max(x, floor)), Signal::DEFAULT.floor. */
export declare const FLOOR = 1e-10;
export declare const DB_RANGE: readonly [number, number];
export declare function lambdaBounds(rule: MixupRule, param?: number): [number, number];
/** λ as Ruby would use it: mixup keeps the dominant side, background clamps to [1 − param, 1]. */
export declare function clampLambda(rule: MixupRule, lambda: number, param?: number): number;
export interface MixResult {
    /** The power-domain mix (always the correct one), band-major, browser-computed. */
    mixed: SpectrogramData;
    /** What is drawn for the mix: dB of the power mix, or the "wrong" dB-domain mix. */
    mixedDb: number[][];
    aDb: number[][];
    bDb: number[][];
    targets: number[];
    soft: number[];
    bands: number;
    frames: number;
    /** a or b had more frames than the other and was cropped to the shorter. */
    cropped: boolean;
    /** Largest |dB-domain mix − dB(power mix)|, the size of the teaching error. */
    dbDomainErrorDb: number;
}
/** Pure: two band-major mel-power payloads → the mix, its targets and the dB views. */
export declare function mixOp(a: MixupInput, b: MixupInput, rule: MixupRule, lambda: number, domain?: MixDomain): MixResult;
/** Band-major dB → RGBA, one pixel per (frame, band), highest band on the top row. */
export declare function heatPixels(db: number[][], palette?: PaletteName, range?: readonly [number, number]): Uint8ClampedArray;
export interface KeyState {
    rule: MixupRule;
    lambda: number;
    domain: MixDomain;
    showSoftLabels: boolean;
}
interface KeyLike {
    key: string;
    shiftKey?: boolean;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    isComposing?: boolean;
    target?: unknown;
}
/**
 * Pure key routing: the next state, or null when the key is not ours (Escape,
 * modifiers, composition, and arrows aimed at the native λ slider, which moves itself).
 */
export declare function routeKey(event: KeyLike, state: KeyState): KeyState | null;
/** 'auto' is static under ?static, ?print-pdf or print media; SSR/no window → live. */
export declare function resolveStatic(mode: 'auto' | 'live' | 'static', forced: boolean, search?: string, printing?: boolean): boolean;
export declare function formatHz(hz: number): string;
/** "40 mel bands, 20 Hz–7.60 kHz · 98 frames, 0–970 ms" (frame centres). */
export declare function axisText(data: SpectrogramData, frames: number): {
    freq: string;
    time: string;
};
/** Largest |dB(ours) − dB(Ruby)| over the overlap; null when shapes disagree. */
export declare function deltaVsRuby(mixed: SpectrogramData, reference: SpectrogramData | undefined): number | null;
export declare const formatTarget: (value: number) => string;
import { type Snippet } from 'svelte';
type $$ComponentProps = {
    a: MixupInput;
    b: MixupInput;
    classes: string[];
    rule?: MixupRule;
    lambda?: number;
    showSoftLabels?: boolean;
    onMix?: (m: {
        lambda: number;
        mixed: SpectrogramData;
        targets: number[];
    }) => void;
    onReady?: () => void;
    mode?: 'auto' | 'live' | 'static';
    /** Deterministic render from the provided payloads (tests, PDF capture). */
    static?: boolean;
    palette?: PaletteName;
    /** Shared contract; unused here: a blend is one multiply-add per cell, so it always runs on the main thread. */
    compute?: 'worker' | 'main';
    /** Ruby's mix of the same pair at the same λ (payload or /api/signal/* URL) for the Δ line. */
    reference?: string | SpectrogramData;
    onError?: (message: string) => void;
    caption?: Snippet;
    status?: Snippet<[MixupStatus]>;
};
declare const MixupOp: import("svelte").Component<$$ComponentProps, {}, "lambda" | "rule" | "showSoftLabels">;
type MixupOp = ReturnType<typeof MixupOp>;
export default MixupOp;
