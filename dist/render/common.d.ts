import { type PaletteName } from '../core/palette.js';
import type { MotionQuery } from './types.js';
export declare const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/** Canvas backing size for a CSS box at a device pixel ratio, capped, times a budget scale. */
export declare function backingSize(cssWidth: number, cssHeight: number, dpr: number, maxDpr?: number, scale?: number): {
    width: number;
    height: number;
    ratio: number;
};
/** A 256-entry RGBA table (1024 bytes) from a palette name or a host-supplied table. */
export declare function paletteTable(palette?: PaletteName | Uint8Array | Uint8ClampedArray): Uint8Array;
/** `rgb()` strings for each table entry, for Canvas2D (built once; drawing indexes them). */
export declare function paletteCss(table: Uint8Array): string[];
/** The reduced-motion source: a fixed boolean, a host query, or the browser's media query. */
export declare function motionQuery(option: boolean | MotionQuery | undefined): MotionQuery;
export declare const defaultNow: () => number;
/** The host passed a usable rAF timestamp to `draw(time)`: a finite number. */
export declare const isFrameTime: (time: number | undefined) => time is number;
