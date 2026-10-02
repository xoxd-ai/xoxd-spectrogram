import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { beforeAll, describe, expect, it } from 'vitest';
import { SIGNAL_DEFAULT } from '../../src/core/config.js';
import type { AnnotationRecord } from '../../src/core/crop.js';
import type { SpectrogramData } from '../../src/core/payload.js';
import { fixture, maxAbsDiff, reference } from '../helpers.js';

/*
 * The module's vitest config has no Svelte plugin and runs in Node (no DOM), so this test
 * compiles the component itself (generate: 'server'), points its imports at absolute paths,
 * and renders it with svelte/server. Effects (fetch, canvas, onTensor, onReady) do not run in
 * SSR; the pure helpers exported from <script module> cover that logic. (Local helper: a shared
 * compile-for-test helper would belong in test/helpers.ts, which this lane does not edit.)
 */

const COMPONENT = fileURLToPath(new URL('../../src/components/RecordToTensor.svelte', import.meta.url));
const CORE = fileURLToPath(new URL('../../src/core/index.ts', import.meta.url));

/* eslint-disable @typescript-eslint/no-explicit-any */
type Mod = Record<string, any>;
let mod: Mod;
let render: (component: any, options: { props: Record<string, unknown> }) => { body: string };
let warnings: { code: string; message: string }[] = [];

function resolveSvelte(specifier: string): string {
	const require = createRequire(import.meta.url);
	const root = dirname(require.resolve('svelte/package.json'));
	const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
	const sub = `.${specifier.slice('svelte'.length)}`;
	let entry = pkg.exports[sub];
	while (entry && typeof entry === 'object') entry = entry.default ?? entry.import ?? entry.node;
	if (typeof entry !== 'string') throw new Error(`cannot resolve ${specifier}`);
	return join(root, entry);
}

beforeAll(async () => {
	const source = readFileSync(COMPONENT, 'utf8');
	const result = compile(source, { filename: COMPONENT, generate: 'server', runes: true });
	warnings = result.warnings.map(({ code, message }) => ({ code, message }));
	const code = result.js.code.replace(/from\s+['"]([^'"]+)['"]/g, (_match, specifier: string) => {
		if (specifier === '../core/index.js') return `from ${JSON.stringify(CORE)}`;
		if (specifier === 'svelte' || specifier.startsWith('svelte/'))
			return `from ${JSON.stringify(resolveSvelte(specifier))}`;
		throw new Error(`unexpected import ${specifier}`);
	});
	const base = process.env.TEST_TMPDIR ?? tmpdir();
	mkdirSync(base, { recursive: true });
	const file = join(mkdtempSync(join(base, 'r2t-')), 'RecordToTensor.server.js');
	writeFileSync(file, code);
	mod = await import(/* @vite-ignore */ file);
	({ render } = await import(/* @vite-ignore */ resolveSvelte('svelte/server')));
}, 60_000);

const crop = fixture('record-crop');
const RECORD: AnnotationRecord = crop.record;

describe('RecordToTensor helpers', () => {
	it('compiles without warnings', () => {
		expect(warnings).toEqual([]);
	});

	it('crop → features → [1, 40, 48] matches Ruby log-mel (record-crop fixture)', () => {
		const samples = reference();
		const t = mod.recordTensor(samples, 16_000, RECORD, SIGNAL_DEFAULT, 'logmel');
		expect(t.shape).toEqual(crop.shape);
		expect(t.shape).toEqual([1, 40, 48]);
		expect(t.sampleCount).toBe(crop.cropped_samples);
		expect(t.resampled).toBe(false);
		// Float64 rows: frame-major, as the fixture.
		expect(t.rows).toHaveLength(48);
		for (let frame = 0; frame < 48; frame += 1)
			expect(maxAbsDiff(t.rows[frame], crop.log_mel[frame])).toBeLessThan(1e-6);
		// Float32 tensor: band-major [1, F, T], data[f * T + t].
		expect(t.data).toBeInstanceOf(Float32Array);
		expect(t.data).toHaveLength(40 * 48);
		let worst = 0;
		for (let f = 0; f < 40; f += 1)
			for (let frame = 0; frame < 48; frame += 1)
				worst = Math.max(worst, Math.abs(t.data[f * 48 + frame] - crop.log_mel[frame][f]));
		expect(worst).toBeLessThan(1e-4);
	});

	it('pcen features keep the shape and are non-negative', () => {
		const t = mod.recordTensor(reference(), 16_000, RECORD, SIGNAL_DEFAULT, 'pcen');
		expect(t.shape).toEqual([1, 40, 48]);
		expect(Math.min(...t.data)).toBeGreaterThanOrEqual(0);
		expect(t.range[0]).toBe(0);
	});

	it('resamples a 48 kHz source after cropping at the source rate', () => {
		const samples = Float32Array.from({ length: 48_000 }, (_, n) => 0.5 * Math.sin((2 * Math.PI * 1000 * n) / 48_000));
		const t = mod.recordTensor(samples, 48_000, { start_sample: 12_000, end_sample: 36_000 }, SIGNAL_DEFAULT);
		expect(t.resampled).toBe(true);
		expect(t.sampleCount).toBe(8000);
		expect(t.shape).toEqual([1, 40, 48]);
		expect(mod.resampleNote(48_000, 16_000)).toBe('48000 → 16000 Hz, browser windowed-sinc');
		expect(mod.resampleNote(16_000, 16_000)).toBe('none (already 16000 Hz)');
	});

	it('a record shorter than one frame gives T = 0, not a throw', () => {
		const t = mod.recordTensor(reference(), 16_000, { start_sample: 0, end_sample: 399 }, SIGNAL_DEFAULT);
		expect(t.shape).toEqual([1, 40, 0]);
		expect(t.data).toHaveLength(0);
		expect(mod.frameFormula(399, SIGNAL_DEFAULT)).toBe('T = 0 frames (n = 399 < 400)');
	});

	it('labels the shape and the frame formula', () => {
		expect(mod.shapeLabel([1, 40, 48])).toBe('[1, 40, 48]');
		expect(mod.shapeLabel([1, 40, 48], 8)).toBe('[B=8, 1, 40, 48]');
		expect(mod.frameFormula(8000, SIGNAL_DEFAULT)).toBe('T = 1 + ⌊(8000 − 400)/160⌋ = 48 frames');
	});

	it('keys: ↑↓ select (clamped), ←→ stage (clamped), Enter recomputes, everything else is not ours', () => {
		const state = { selected: 1, count: 3, stage: 3 };
		expect(mod.keyAction('ArrowDown', state)).toEqual({ selected: 2, stage: 3, recompute: false });
		expect(mod.keyAction('ArrowDown', { ...state, selected: 2 })).toEqual({ selected: 2, stage: 3, recompute: false });
		expect(mod.keyAction('ArrowUp', { ...state, selected: 0 })).toEqual({ selected: 0, stage: 3, recompute: false });
		expect(mod.keyAction('ArrowLeft', state)).toEqual({ selected: 1, stage: 2, recompute: false });
		expect(mod.keyAction('ArrowRight', state)).toEqual({ selected: 1, stage: 3, recompute: false });
		expect(mod.keyAction('Enter', state)).toEqual({ selected: 1, stage: 3, recompute: true });
		for (const key of ['Escape', ' ', 'n', 'p', 'PageDown', 'Home', 'f', 's'])
			expect(mod.keyAction(key, state)).toBeNull();
		expect(mod.KEY_LEGEND).toContain('Enter');
	});

	it('maps a descriptive frequency band onto mel rows', () => {
		const rows = mod.bandRows({ frequency_low_hz: 1000, frequency_high_hz: 3000 }, SIGNAL_DEFAULT);
		expect(rows.low).toBeGreaterThan(0);
		expect(rows.high).toBeGreaterThan(rows.low);
		expect(rows.high).toBeLessThan(39);
		expect(mod.bandRows({}, SIGNAL_DEFAULT)).toBeNull();
	});

	it('reports Δ against a Ruby payload of the same shape (band-major)', () => {
		const t = mod.recordTensor(reference(), 16_000, RECORD, SIGNAL_DEFAULT, 'logmel');
		const ruby: SpectrogramData = {
			scale: 'mel',
			compression: 'db',
			unit: 'dB',
			bands: 40,
			frames: 48,
			values: Array.from({ length: 40 }, (_, f) => crop.log_mel.map((row: number[]) => row[f])),
			display_range: [-100, 0],
			engine: 'ruby',
			source_sha256: crop.input.sha256,
		};
		expect(mod.referenceDelta(t, ruby)).toBeLessThan(1e-6);
		expect(mod.referenceDelta(t, { ...ruby, frames: 47 })).toBeNull();
	});

	it('labels, WAV rate and envelope helpers', () => {
		expect(mod.labelText({ owl: true, wind: false, rain: true })).toBe('owl, rain');
		expect(mod.labelText([0, 1, 0, 1])).toBe('classes 1, 3');
		expect(mod.labelText(undefined)).toBe('none');
		const bytes = readFileSync(new URL('../fixtures/reference-16000.wav', import.meta.url));
		expect(mod.wavSampleRate(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))).toBe(16_000);
		const path: string = mod.envelopePath(Float32Array.from([0, 1, -1, 0.5]), 4, 100);
		expect(path.startsWith('M0 ')).toBe(true);
		expect(path.endsWith('Z')).toBe(true);
		expect(mod.envelopePath(new Float32Array(0), 4, 100)).toBe('');
	});
});

describe('RecordToTensor static render (SSR)', () => {
	const samples = () => Float32Array.from(reference());
	const records: AnnotationRecord[] = [
		{ start_sample: 0, end_sample: 4000, labels: { tone: true } },
		{ ...RECORD, labels: { tone: true }, frequency_low_hz: 1000, frequency_high_hz: 3000, expert_note: 'held note' },
	];
	const html = (props: Record<string, unknown>) =>
		render(mod.default, { props: { records, audio: { samples: samples(), sampleRate: 16_000 }, static: true, ...props } })
			.body;

	it('renders the four stages, the shape and labelled axes deterministically', () => {
		const first = html({ selected: 1 });
		expect(html({ selected: 1 })).toBe(first);
		for (const title of ['1 · Record', '2 · Crop', '3 · Resample', '4 · Tensor']) expect(first).toContain(title);
		expect(first).toContain('[1, 40, 48]');
		expect(first).toContain('F = 40 mel bands');
		expect(first).toContain('T = 1 + ⌊(8000 − 400)/160⌋ = 48 frames');
		expect(first).toContain('none (already 16000 Hz)');
		expect(first).toContain('samples 4000–12000 of 16000');
		expect(first).toContain('250 ms');
		expect(first).toContain('descriptive, not cropped');
		expect(first).toContain('held note');
		expect(first).toContain('record 2 of 2');
		expect(first).toContain('EfficientAT');
		expect(first).toContain('Static: computed in the browser from the provided buffer');
		expect(first).toMatch(/kHz|Hz/);
		expect(first).toMatch(/\d+ ms/);
	});

	it('is a focusable keyboard region with a key legend', () => {
		const body = html({});
		expect(body).toContain('tabindex="0"');
		expect(body).toContain('role="region"');
		expect(body).toContain(mod.KEY_LEGEND);
		expect(body).toContain('<canvas');
	});

	it('selected chooses the record; batch prefixes the shape; pcen relabels', () => {
		const body = html({ selected: 0, batch: 8, features: 'pcen' });
		expect(body).toContain('[B=8, 1, 40, 23]');
		expect(body).toContain('T = 1 + ⌊(4000 − 400)/160⌋ = 23 frames');
		expect(body).toContain('PCEN');
		expect(body).not.toContain('descriptive, not cropped');
	});

	it('static with a same-shape Ruby reference says it is measured in Ruby and prints Δ', () => {
		const ruby: SpectrogramData = {
			scale: 'mel',
			compression: 'db',
			unit: 'dB',
			bands: 40,
			frames: 48,
			values: Array.from({ length: 40 }, (_, f) => crop.log_mel.map((row: number[]) => row[f])),
			display_range: [-100, 0],
			engine: 'ruby',
			source_sha256: crop.input.sha256,
		};
		const body = html({ selected: 1, reference: ruby });
		expect(body).toContain(`Static: measured in Ruby (LiveLab::Signal), ${String(crop.input.sha256).slice(0, 16)}`);
		expect(body).toContain('Δ vs Ruby');
	});

	it('resamples a 48 kHz buffer and says so', () => {
		const tone = Float32Array.from({ length: 48_000 }, (_, n) => 0.5 * Math.sin((2 * Math.PI * 1000 * n) / 48_000));
		const body = render(mod.default, {
			props: { records: [{ start_sample: 12_000, end_sample: 36_000 }], audio: { samples: tone, sampleRate: 48_000 }, static: true },
		}).body;
		expect(body).toContain('48000 → 16000 Hz, browser windowed-sinc');
		expect(body).toContain('[1, 40, 48]');
	});

	it('no records renders a message, not a throw', () => {
		const body = render(mod.default, {
			props: { records: [], audio: { samples: samples(), sampleRate: 16_000 }, static: true },
		}).body;
		expect(body).toContain('No records.');
	});
});
