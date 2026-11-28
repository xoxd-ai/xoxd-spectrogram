/**
 * Heat-map palettes. Constants, not runtime colour maths: test/palette.test.ts checks
 * every ramp with @tummycrypt/tinyland-color-utils (monotonic relative luminance,
 * endpoint contrast >= 3:1, monotonic under colour-blindness simulation) and holds
 * the `xoxd` stops to the xoxd_theme palette tokens they name.
 */
export type PaletteName = 'ember' | 'xoxd' | 'grayscale';
export type Rgb = [number, number, number];
export declare const PALETTES: readonly PaletteName[];
/** The xoxd ramp's stops, by xoxd_theme token: ink to primary to paper. */
export declare const XOXD_STOPS: readonly {
    token: string;
    hex: string;
}[];
/** Map a value in dB into 0..1 over a fixed range (no per-frame auto-gain). */
export declare function intensity(db: number, range?: readonly [number, number]): number;
/**
 * 0..1 → sRGB. `ember` and `grayscale` are byte-identical to frontend/live-spectrogram.ts
 * `colour`, so live and measured pictures keep one ramp through the phase 2 shim.
 */
export declare function colour(value: number, palette?: PaletteName): Rgb;
/** 256-entry RGBA lookup table for canvas painting. */
export declare function lut(palette?: PaletteName): Uint8ClampedArray;
export declare const toHex: ([r, g, b]: Rgb) => string;
