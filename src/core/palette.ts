/**
 * Heat-map palettes. Constants, not runtime colour maths: test/palette.test.ts checks
 * every ramp with @tummycrypt/tinyland-color-utils (monotonic relative luminance,
 * endpoint contrast >= 3:1, monotonic under colour-blindness simulation) and holds
 * the `xoxd` stops to the xoxd_theme palette tokens they name.
 */
export type PaletteName = 'ember' | 'xoxd' | 'grayscale';
export type Rgb = [number, number, number];

export const PALETTES: readonly PaletteName[] = ['ember', 'xoxd', 'grayscale'];

/** The xoxd ramp's stops, by xoxd_theme token: ink to primary to paper. */
export const XOXD_STOPS: readonly { token: string; hex: string }[] = [
	{ token: 'surface-900', hex: '#07050a' },
	{ token: 'primary-900', hex: '#4f0011' },
	{ token: 'primary-700', hex: '#890024' },
	{ token: 'primary-500', hex: '#cc003b' },
	{ token: 'primary-400', hex: '#f5184c' },
	{ token: 'primary-300', hex: '#ff767f' },
	{ token: 'primary-200', hex: '#ffb4b5' },
	{ token: 'primary-50', hex: '#fff1f1' },
];

const hexRgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const XOXD_RGB = XOXD_STOPS.map(({ hex }) => hexRgb(hex));

/** Map a value in dB into 0..1 over a fixed range (no per-frame auto-gain). */
export function intensity(db: number, range: readonly [number, number] = [-100, 0]): number {
	const [low, high] = range;
	return Math.max(0, Math.min(1, (db - low) / (high - low)));
}

/**
 * 0..1 → sRGB. `ember` and `grayscale` are byte-identical to frontend/live-spectrogram.ts
 * `colour`, so live and measured pictures keep one ramp through the phase 2 shim.
 */
export function colour(value: number, palette: PaletteName = 'ember'): Rgb {
	const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
	if (palette === 'grayscale') {
		const level = Math.round(12 + v * 243);
		return [level, level, level];
	}
	if (palette === 'xoxd') {
		const position = v * (XOXD_RGB.length - 1);
		const index = Math.min(XOXD_RGB.length - 2, Math.floor(position));
		const frac = position - index;
		const [a, b] = [XOXD_RGB[index], XOXD_RGB[index + 1]];
		return [0, 1, 2].map((channel) => Math.round(a[channel] + (b[channel] - a[channel]) * frac)) as Rgb;
	}
	return [Math.round(18 + v * 235), Math.round(12 + v ** 2 * 193), Math.round(35 + v * 49)];
}

/** 256-entry RGBA lookup table for canvas painting. */
export function lut(palette: PaletteName = 'ember'): Uint8ClampedArray {
	const table = new Uint8ClampedArray(256 * 4);
	for (let index = 0; index < 256; index += 1) {
		const [r, g, b] = colour(index / 255, palette);
		table.set([r, g, b, 255], index * 4);
	}
	return table;
}

export const toHex = ([r, g, b]: Rgb) =>
	`#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
