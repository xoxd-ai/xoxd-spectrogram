import { lut, type PaletteName } from '../core/palette.js';
import type { MotionQuery } from './types.js';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Canvas backing size for a CSS box at a device pixel ratio, capped, times a budget scale. */
export function backingSize(cssWidth: number, cssHeight: number, dpr: number, maxDpr = 2, scale = 1) {
	const ratio = Math.min(Math.max(1, maxDpr), Math.max(1, Number.isFinite(dpr) ? dpr : 1));
	const factor = ratio * (scale > 0 && scale <= 1 ? scale : 1);
	const w = Number.isFinite(cssWidth) ? cssWidth : 0;
	const h = Number.isFinite(cssHeight) ? cssHeight : 0;
	return {
		width: Math.max(1, Math.round(w * factor)),
		height: Math.max(1, Math.round(h * factor)),
		ratio,
	};
}

/** A 256-entry RGBA table (1024 bytes) from a palette name or a host-supplied table. */
export function paletteTable(palette: PaletteName | Uint8Array | Uint8ClampedArray = 'xoxd'): Uint8Array {
	if (typeof palette === 'string') return Uint8Array.from(lut(palette));
	if (palette.length !== 256 * 4) throw new RangeError('a palette table is 256 RGBA entries (1024 bytes)');
	return Uint8Array.from(palette);
}

/** `rgb()` strings for each table entry, for Canvas2D (built once; drawing indexes them). */
export function paletteCss(table: Uint8Array): string[] {
	const out: string[] = [];
	for (let index = 0; index < 256; index += 1)
		out.push(`rgb(${table[index * 4]} ${table[index * 4 + 1]} ${table[index * 4 + 2]})`);
	return out;
}

/** The reduced-motion source: a fixed boolean, a host query, or the browser's media query. */
export function motionQuery(option: boolean | MotionQuery | undefined): MotionQuery {
	if (typeof option === 'boolean') return { matches: option };
	if (option) return option;
	if (typeof matchMedia === 'function') return matchMedia(REDUCED_MOTION_QUERY);
	return { matches: false };
}

export const defaultNow = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());

/** A draw's frame time: the host's rAF timestamp when it is a finite number, else `now`. */
export const frameTime = (time: number | undefined, now: number): number =>
	typeof time === 'number' && Number.isFinite(time) ? time : now;
