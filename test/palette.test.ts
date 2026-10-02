import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getContrastRatio, getRelativeLuminance, simulateColorBlindness } from '@tummycrypt/tinyland-color-utils';
import { describe, expect, it } from 'vitest';
import { PALETTES, XOXD_STOPS, colour, intensity, lut, toHex } from '../src/core/palette.js';

const rgb = ([r, g, b]: [number, number, number]) => ({ r, g, b });
const samples = (palette: (typeof PALETTES)[number]) =>
	Array.from({ length: 33 }, (_, index) => colour(index / 32, palette));

/** xoxd_theme's typed palette (theme/palette.ts) as text; Bazel passes its path. */
function themeTokens(): Map<string, string> {
	const path = process.env.XOXD_THEME_PALETTE;
	if (!path) throw new Error('XOXD_THEME_PALETTE is unset: run through `bazelisk test @xoxd_spectrogram//:test`');
	const text = readFileSync(resolve(path), 'utf8');
	const tokens = new Map<string, string>();
	let family = '';
	for (const line of text.split('\n')) {
		const head = line.match(/^\t(\w+): \{$/);
		if (head) family = head[1];
		const shade = line.match(/^\t\t(\d+): \{ hex: '(#[0-9a-f]{6})'/);
		if (shade && family) tokens.set(`${family}-${shade[1]}`, shade[2]);
	}
	return tokens;
}

describe('palettes', () => {
	it.each(PALETTES)('%s: relative luminance rises monotonically over 33 samples', (name) => {
		const luminance = samples(name).map((value) => getRelativeLuminance(rgb(value)));
		luminance.slice(1).forEach((value, index) => expect(value).toBeGreaterThanOrEqual(luminance[index]));
	});

	it.each(PALETTES)('%s: endpoints differ by at least 3:1 (WCAG 1.4.11 non-text)', (name) => {
		expect(getContrastRatio(rgb(colour(0, name)), rgb(colour(1, name)))).toBeGreaterThanOrEqual(3);
	});

	it.each(
		PALETTES.flatMap((name) =>
			(['protanopia', 'deuteranopia', 'tritanopia'] as const).map((kind) => [name, kind] as const),
		),
	)('%s stays monotonic under %s simulation', (name, kind) => {
		const luminance = samples(name).map((value) => getRelativeLuminance(simulateColorBlindness(rgb(value), kind)));
		// One 8-bit step of slack: the simulation rounds each channel.
		luminance.slice(1).forEach((value, index) => expect(value).toBeGreaterThanOrEqual(luminance[index] - 0.002));
		expect(luminance.at(-1)! - luminance[0]).toBeGreaterThan(0.2);
	});

	it('ember and grayscale are byte-identical to frontend/live-spectrogram.ts colour()', () => {
		expect(colour(0)).toEqual([18, 12, 35]);
		expect(colour(1)).toEqual([253, 205, 84]);
		expect(colour(0.5)).toEqual([Math.round(18 + 0.5 * 235), Math.round(12 + 0.25 * 193), Math.round(35 + 0.5 * 49)]);
		expect(colour(0.5, 'grayscale')).toEqual([
			Math.round(12 + 0.5 * 243),
			Math.round(12 + 0.5 * 243),
			Math.round(12 + 0.5 * 243),
		]);
		expect(intensity(-50)).toBe(0.5);
		expect(lut('ember')).toHaveLength(1024);
	});

	it('xoxd stops are the xoxd_theme tokens they name', () => {
		const tokens = themeTokens();
		for (const { token, hex } of XOXD_STOPS) expect(tokens.get(token), token).toBe(hex);
		expect(toHex(colour(0, 'xoxd'))).toBe(XOXD_STOPS[0].hex);
		expect(toHex(colour(1, 'xoxd'))).toBe(XOXD_STOPS.at(-1)!.hex);
	});

	it('axis text (surface-50 on surface-950, primary-300 on surface-950) is at least 4.5:1', () => {
		const tokens = themeTokens();
		expect(getContrastRatio(tokens.get('surface-50')!, tokens.get('surface-950')!)).toBeGreaterThanOrEqual(4.5);
		expect(getContrastRatio(tokens.get('primary-300')!, tokens.get('surface-950')!)).toBeGreaterThanOrEqual(4.5);
	});
});
