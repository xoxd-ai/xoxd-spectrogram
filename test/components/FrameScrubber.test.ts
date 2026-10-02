import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compile } from 'svelte/compiler';
import { beforeAll, describe, expect, it } from 'vitest';
import { SIGNAL_DEFAULT } from '../../src/core/config.js';
import { decibel } from '../../src/core/log.js';
import { fixture, reference } from '../helpers.js';

/*
 * FrameScrubber against the committed Ruby fixture (power-frames-reference16k, written by
 * scripts/ruby-fixtures.rb from LiveLab::Signal.power_frames). Frame 21 is the dft-frame
 * figure's frame (docs/research/dft-frame-2026-09-30.json, scripts/signal/ruby_figures.rb):
 * offset 3360, centre 0.2225 s, peaks above -40 dB at bin 9 (281.25 Hz, -12.11 dB) and bin 32
 * (1000 Hz, -17.82 dB), 212 of 257 bins on the 1e-10 floor. Those few numbers are copied here
 * because docs/research is outside this module.
 *
 * The package has no Vite Svelte plugin, so the component is compiled here with svelte/compiler
 * (server output) and rendered with svelte/server: the 'static' contract is that this markup is
 * the picture, with no client effects.
 */

const COMPONENT = fileURLToPath(new URL('../../src/components/FrameScrubber.svelte', import.meta.url));
const require = createRequire(import.meta.url);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Mod = any;
let mod: Mod;

function rewrite(code: string): string {
	return code.replace(/(\bfrom\s*|\bimport\s*)(['"])([^'"]+)\2/g, (_, lead: string, quote: string, spec: string) => {
		let target: string;
		if (spec.startsWith('.')) {
			target = resolve(dirname(COMPONENT), spec);
			const ts = target.replace(/\.js$/, '.ts');
			if (existsSync(ts)) target = ts;
		} else target = require.resolve(spec);
		return `${lead}${quote}${pathToFileURL(target).href}${quote}`;
	});
}

beforeAll(async () => {
	const source = readFileSync(COMPONENT, 'utf8');
	const { js, warnings } = compile(source, { filename: 'FrameScrubber.svelte', generate: 'server', runes: true });
	expect(warnings.map((w) => `${w.code} at line ${w.start?.line}`)).toEqual([]);
	const base = process.env.TEST_TMPDIR ?? tmpdir();
	mkdirSync(base, { recursive: true });
	const file = join(mkdtempSync(join(base, 'frame-scrubber-')), 'FrameScrubber.server.js');
	// Re-export render from the same resolved svelte so component and renderer share one runtime.
	writeFileSync(file, `${rewrite(js.code)}\nexport { render } from '${pathToFileURL(require.resolve('svelte/server')).href}';\n`);
	mod = await import(/* @vite-ignore */ pathToFileURL(file).href);
});

const ruby = fixture('power-frames-reference16k');
const samples = Float32Array.from(reference());
/** dft-frame JSON shape: Ruby dB rounded to 4 decimals. */
const rubyFrame = (index: number) => ({
	frame_index: index,
	values_db: ruby.frames[String(index)].map((p: number) => Math.round(decibel(p, SIGNAL_DEFAULT.floor) * 1e4) / 1e4),
	input: { sha256: ruby.input.sha256 },
});

function relDiff(ours: ArrayLike<number>, theirs: number[], peak: number) {
	let worst = 0;
	const tiny = peak * 1e-6;
	for (let bin = 0; bin < theirs.length; bin += 1)
		worst = Math.max(worst, Math.abs(ours[bin] - theirs[bin]) / Math.max(Math.abs(theirs[bin]), tiny, 1e-300));
	return worst;
}

describe('frameView (browser core) vs Ruby power_frames', () => {
	it.each(Object.keys(ruby.frames))('frame %s: power within 1e-9 relative', (key) => {
		const view = mod.frameView(samples, SIGNAL_DEFAULT, Number(key), true);
		expect(view.count).toBe(ruby.frame_count);
		expect(view.offset).toBe(ruby.offsets[Number(key)]);
		const theirs: number[] = ruby.frames[key];
		expect(view.power).toHaveLength(257);
		expect(relDiff(view.power, theirs, Math.max(...theirs))).toBeLessThan(1e-9);
	});

	it('frame 21 matches the dft-frame figure facts', () => {
		const view = mod.frameView(samples, SIGNAL_DEFAULT, 21, true);
		expect(view.offset).toBe(3360);
		expect(view.centreSeconds).toBeCloseTo(0.2225, 12);
		expect(view.startMs).toBeCloseTo(210, 9);
		expect(view.endMs).toBeCloseTo(235, 9);
		expect(view.floorBins).toBe(212);
		expect(view.peaks.map((p: { bin: number }) => p.bin)).toEqual([9, 32]);
		expect(view.peaks.map((p: { hz: number }) => p.hz)).toEqual([281.25, 1000]);
		expect(view.peaks.map((p: { db: number }) => Math.round(p.db * 100) / 100)).toEqual([-12.11, -17.82]);
		expect(view.frame).toHaveLength(512);
		expect(Array.from(view.frame.subarray(400))).toEqual(new Array(112).fill(0));
		expect(mod.maxDeltaDb(view.db, rubyFrame(21).values_db)).toBeLessThanOrEqual(5.0001e-5);
	});

	it('the rectangular window leaks: fewer floor bins, same raw samples, no taper', () => {
		const hann = mod.frameView(samples, SIGNAL_DEFAULT, 21, true);
		const rect = mod.frameView(samples, SIGNAL_DEFAULT, 21, false);
		expect(Array.from(rect.raw)).toEqual(Array.from(hann.raw));
		expect(Array.from(rect.taper)).toEqual(new Array(400).fill(1));
		expect(Array.from(rect.frame.subarray(0, 400))).toEqual(Array.from(rect.raw));
		expect(rect.floorBins).toBeLessThan(hann.floorBins);
	});

	it('clamps out-of-range frames and refuses buffers shorter than one frame', () => {
		expect(mod.frameView(samples, SIGNAL_DEFAULT, -5).index).toBe(0);
		expect(mod.frameView(samples, SIGNAL_DEFAULT, 1e6).index).toBe(97);
		expect(mod.frameView(samples, SIGNAL_DEFAULT, Number.NaN).index).toBe(0);
		expect(mod.frameView(new Float32Array(399), SIGNAL_DEFAULT, 0)).toBeNull();
	});

	it('localPeaks: strict right neighbour, threshold, edges', () => {
		expect(mod.localPeaks([-50, -10, -20, -30, -5], 31.25)).toEqual([
			{ bin: 1, hz: 31.25, db: -10 },
			{ bin: 4, hz: 125, db: -5 },
		]);
		expect(mod.localPeaks([-10, -10, -20], 1).map((p: { bin: number }) => p.bin)).toEqual([1]);
		expect(mod.localPeaks([-45, -41, -45], 1)).toEqual([]);
	});
});

describe('keyboard map', () => {
	const key = (k: string, shift = false, frame = 21, count = 98) => mod.scrubKey(k, shift, frame, count);
	it('steps one, Shift steps ten, clamped', () => {
		expect(key('ArrowRight')).toEqual({ kind: 'frame', frame: 22 });
		expect(key('ArrowLeft')).toEqual({ kind: 'frame', frame: 20 });
		expect(key('ArrowRight', true)).toEqual({ kind: 'frame', frame: 31 });
		expect(key('ArrowLeft', true, 5)).toEqual({ kind: 'frame', frame: 0 });
		expect(key('ArrowRight', true, 95)).toEqual({ kind: 'frame', frame: 97 });
		expect(key('Home')).toEqual({ kind: 'frame', frame: 0 });
		expect(key('End')).toEqual({ kind: 'frame', frame: 97 });
	});
	it('W toggles the window, Space plays', () => {
		expect(key('w')).toEqual({ kind: 'toggle-window' });
		expect(key('W')).toEqual({ kind: 'toggle-window' });
		expect(key(' ')).toEqual({ kind: 'toggle-play' });
	});
	it('leaves Escape and Reveal keys alone', () => {
		for (const k of ['Escape', 'ArrowUp', 'ArrowDown', 'PageDown', 'n', 'p', 'f', 's', 'o', '.']) expect(key(k)).toBeNull();
	});
});

describe('static server render', () => {
	const html = (props: Record<string, unknown>) => mod.render(mod.default, { props }).body as string;
	const base = { samples, sampleRate: 16_000, frame: 21, static: true, reference: rubyFrame(21) };

	it('is deterministic for the same buffer', () => {
		expect(html(base)).toBe(html(base));
	});

	it('draws three labelled panels with units, peaks and the Ruby overlay', () => {
		const out = html(base);
		expect(out).toContain('data-mode="static"');
		expect(out).toContain('data-frame="21"');
		expect(out).toContain('tabindex="0"');
		for (const panel of ['samples', 'windowed', 'power']) expect(out).toContain(`data-panel="${panel}"`);
		expect(out).toContain('offset 3360 samples');
		expect(out).toContain('210.0–235.0 ms');
		expect(out).toContain('centre 222.5 ms');
		expect(out).toContain('31.25 Hz per bin');
		expect(out).toContain('zero pad 112');
		expect(out).toContain('bin 9 ≈ 281 Hz, −12.1 dB');
		expect(out).toContain('bin 32 ≈ 1000 Hz, −17.8 dB');
		expect(out).toContain('212 of 257 bins');
		expect(out).toContain('data-testid="ruby-overlay"');
		expect(out).toMatch(/max \|Δ\| (?:0|[0-9.]+e−[5-9]) dB, browser vs Ruby, input 23c3cb5417a177c0/);
		expect(out.match(/<circle/g)).toHaveLength(2);
		// No play control in static mode.
		expect(out).not.toMatch(/>\s*play\s*</);
	});

	it('only overlays Ruby on its own frame and with the Hann window', () => {
		expect(html({ ...base, frame: 22 })).not.toContain('ruby-overlay');
		const rect = html({ ...base, window: false });
		expect(rect).not.toContain('ruby-overlay');
		expect(rect).toContain('press W to compare');
		expect(rect).toContain('data-window="rectangular"');
	});

	it('labels resampled input and short buffers honestly', () => {
		const tone = Float32Array.from({ length: 4800 }, (_, n) => Math.sin((2 * Math.PI * 1000 * n) / 48_000));
		expect(html({ samples: tone, sampleRate: 48_000, static: true })).toContain(
			'resampled from 48000 Hz to 16000 Hz in the browser',
		);
		expect(html({ samples: new Float32Array(100), sampleRate: 16_000, static: true })).toContain(
			'Need at least 400 samples',
		);
	});

	it('live mode offers play and prints the default status line', () => {
		const out = html({ ...base, static: false, mode: 'live' });
		expect(out).toContain('data-mode="live"');
		expect(out).toMatch(/>\s*play\s*</);
		expect(out).toContain('browser core (main thread)');
	});
});
