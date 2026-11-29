import { type PaletteName } from '../core/palette.js';
/**
 * MixupOpViewer (TIN-5116 L4, ruling D19; talk/slide-specs/ml-5-augmentation.md slide 1).
 * Draws background mixing exactly as Rails returns it from
 * GET /api/live_lab/prepared_corpora/:corpus/mixup_op (LiveLab::MixupOpLive): two pinned
 * prepared-corpus clips and Ruby's Mixup.blend of their mel power at every slider stop,
 * already in dB, with checksums and both target rows. The browser picks a stop and maps
 * dB to colour over the server's display range; it blends, rounds and derives nothing.
 *
 * Keys, only while focus is inside the root: [ and ] move w by 0.1 (two server stops).
 * Every other key, including Reveal's arrows, space and letters, passes through.
 */
export interface ServerMix {
    w: number;
    rest: number;
    /** Band-major dB, ascending frequency: [bands][frames]. */
    values_db: number[][];
    sha256: string;
}
export interface ServerClip {
    id: string;
    sha256: string;
    kind: string;
    labels: number[];
}
export interface ServerMixup {
    schema_version: 1;
    op: 'background_mix';
    formula: string;
    code: string;
    bands: number;
    frames: number;
    display_range_db: [number, number];
    classes: string[];
    inputs_db: {
        foreground: number[][];
        background: number[][];
    };
    input_sha256: {
        foreground: string;
        background: string;
    };
    mixes: ServerMix[];
    targets: {
        then: number[];
        now: number[];
    };
    clips: {
        foreground: ServerClip;
        background: ServerClip;
    };
    corpus_id: string;
    measurement: {
        evidence: string;
    };
}
export type TargetRule = 'then' | 'now';
/** The stop the slide opens on: the server stop nearest w = 0.75 (the fallback figure's teaching value). */
export declare function initialStop(mixes: readonly ServerMix[], teaching?: number): number;
/** [ and ] step two server stops (0.1 on the 0.05 grid); null for every key this view does not own. */
export declare function stepKey(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, index: number, count: number): number | null;
/** RGBA, `frames` wide and `bands` tall, band 0 (lowest) on the bottom row, over the server's dB range. */
export declare function heatPixels(db: readonly (readonly number[])[], range: readonly [number, number], palette?: PaletteName): Uint8ClampedArray<ArrayBuffer>;
/** The server's number as it arrived, at two decimals for the label. */
export declare const shown: (value: number) => string;
export declare const short: (sha: string) => string;
interface Props {
    /** The server payload; null before the first response or after a failure. */
    mixup?: ServerMixup | null;
    /** Index into mixup.mixes; bindable so the slot can drive it. */
    stop?: number;
    /** Which target rule the row shows: the rebuild's ("then") or today's record ("now"). */
    rule?: TargetRule;
    /** Why the live op is not shown (operator token absent, route failed, …). */
    reason?: string;
    /** Committed static figure shown with `reason` when there is no payload. */
    fallback?: {
        src: string;
        alt: string;
    };
    palette?: PaletteName;
    onReady?: () => void;
}
declare const MixupOpViewer: import("svelte").Component<Props, {}, "stop" | "rule">;
type MixupOpViewer = ReturnType<typeof MixupOpViewer>;
export default MixupOpViewer;
