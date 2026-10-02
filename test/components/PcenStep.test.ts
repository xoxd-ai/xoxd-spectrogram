/**
 * PcenStep smoke and reference tests. The module's vitest config has no Svelte plugin and no
 * DOM, so this test compiles the component itself with svelte/compiler (server output), loads it
 * from a temp file with its imports pinned to absolute paths, and renders it with svelte/server.
 * The pure helpers in the component's module script are tested directly against Ruby JSON.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PCEN_DEFAULT, SIGNAL_DEFAULT, type PcenParams } from '../../src/core/config.js';
import { applyMel } from '../../src/core/mel.js';
import { toPayload, transpose, type SpectrogramData } from '../../src/core/payload.js';
import { pcenSmoothing } from '../../src/core/pcen.js';
import { powerFrames } from '../../src/core/stft.js';
import { fixture, maxRelDiff, reference } from '../helpers.js';

const componentPath = fileURLToPath(new URL('../../src/components/PcenStep.svelte', import.meta.url));
const source = readFileSync(componentPath, 'utf8');
const requireHere = createRequire(import.meta.url);

/** Rewrite the compiled module's imports to absolute paths so it can load from a temp dir. */
function pinImports(code: string): string {
	return code.replace(/(\bfrom\s*|\bimport\s*)(['"])([^'"]+)\2/g, (_match, lead: string, quote: string, spec: string) => {
		let target = spec;
		if (spec.startsWith('.')) target = path.resolve(path.dirname(componentPath), spec).replace(/\.js$/, '.ts');
		else if (spec === 'svelte' || spec.startsWith('svelte/')) target = requireHere.resolve(spec);
		return `${lead}${quote}${target}${quote}`;
	});
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loaded = Record<string, any>;
let mod: Loaded;
let render: (component: unknown, options: { props: Record<string, unknown> }) => { body: string };

beforeAll(async () => {
	const { js } = compile(source, { filename: componentPath, generate: 'server', runes: true });
	const dir = mkdtempSync(path.join(process.env.TEST_TMPDIR ?? os.tmpdir(), 'pcen-step-'));
	const file = path.join(dir, 'PcenStep.server.js');
	writeFileSync(file, pinImports(js.code));
	mod = await import(/* @vite-ignore */ file);
	({ render } = await import(/* @vite-ignore */ requireHere.resolve('svelte/server')));
});

const html = (props: Record<string, unknown> = {}) => render(mod.default, { props }).body;
const text = (body: string) =>
	body
		.replace(/<!--[^>]*-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/\s+/g, ' ');

const toParams = (p: Record<string, number>): PcenParams => ({
	timeConstant: p.time_constant,
	gain: p.gain,
	bias: p.bias,
	power: p.power,
	eps: p.eps,
	inputScale: p.input_scale,
});

const ruby = fixture('pcen-reference16k');
const melPower = applyMel(powerFrames(reference(), SIGNAL_DEFAULT), SIGNAL_DEFAULT);

describe('PcenStep: compiles clean, no global listeners', () => {
	it('compiles for client and server with no compiler or a11y warnings', () => {
		for (const generate of ['client', 'server'] as const) {
			const { warnings } = compile(source, { filename: componentPath, generate, runes: true });
			expect(warnings.map((warning) => `${warning.code}: ${warning.message}`)).toEqual([]);
		}
	});

	it('never listens on document or window', () => {
		expect(source).not.toMatch(/svelte:(window|document|body)/);
		expect(source).not.toMatch(/addEventListener/);
		expect(source).not.toMatch(/\b(document|window)\.on[a-z]+\s*=/);
	});
});

describe('PcenStep: maths against Ruby', () => {
	it('the synthetic burst reproduces the pcen-step marks (6 places) at librosa defaults', () => {
		const view = mod.computePcenView(mod.syntheticBurst(), SIGNAL_DEFAULT, PCEN_DEFAULT, 12);
		expect(view.bands).toBe(1);
		expect(view.frames).toBe(200);
		expect(view.band).toBe(0); // clamped to the only band
		expect(view.smoothing).toBeCloseTo(0.024689453, 9);
		expect(mod.burstMarksDelta(view.trace.pcen)).toBeLessThanOrEqual(5e-7);
		for (const [name, frame] of Object.entries(mod.PCEN_STEP_MARK_FRAMES as Record<string, number>))
			expect(Math.abs(view.trace.pcen[frame] - mod.PCEN_STEP_MARKS[name])).toBeLessThanOrEqual(5e-7);
		const after = view.trace.pcen.slice(110);
		expect(110 + after.indexOf(Math.min(...after))).toBe(mod.PCEN_STEP_MARKS.minimum_after_frame);
		// Log-mel of the burst: 1e-6 → −60 dB, 1e-4 → −40 dB; E and M share those units.
		expect(view.trace.energyDb[0]).toBeCloseTo(-60, 12);
		expect(view.trace.energyDb[100]).toBeCloseTo(-40, 12);
		expect(view.trace.memoryDb[0]).toBeCloseTo(-60, 9);
		expect(view.peak).toEqual({ frame: 100, value: view.trace.pcen[100] });
	});

	it.each(ruby.sets.map((set: { name: string }) => set.name) as string[])(
		'%s: the view PCEN matches Pcen.apply on the reference within 1e-9',
		(name: string) => {
			const set = ruby.sets.find((candidate: { name: string }) => candidate.name === name);
			const params = toParams(set.params);
			const view = mod.computePcenView(melPower, SIGNAL_DEFAULT, params, 12);
			expect([view.frames, view.bands]).toEqual([98, 40]);
			const offset = params.bias ** params.power;
			let worst = 0;
			view.pcen.forEach((row: Float64Array, frame: number) => {
				worst = Math.max(worst, maxRelDiff(row, set.pcen[frame], offset));
			});
			expect(worst).toBeLessThanOrEqual(1e-9);
			expect(view.trace.pcen).toEqual(view.pcen.map((row: Float64Array) => row[12]));
		},
	);

	it('referenceDelta reads a band-major Ruby payload and the pcen-step figure shape', () => {
		const set = ruby.sets[0];
		const view = mod.computePcenView(melPower, SIGNAL_DEFAULT, PCEN_DEFAULT, 0);
		const payload = mod.readReference({ values: transpose(set.pcen), source_sha256: 'ab'.repeat(32) });
		expect(payload.sha).toBe('ab'.repeat(32));
		expect(mod.referenceDelta(view.pcen, payload)).toBeLessThan(1e-6);
		expect(mod.referenceDelta(view.pcen.slice(1), payload)).toBeNull();
		const figure = mod.readReference({
			figure: 'pcen-step',
			pcen: [1, 2],
			source_sha256: { 'app/services/live_lab/signal/pcen.rb': 'cd'.repeat(32) },
		});
		expect(figure).toEqual({ values: [[1, 2]], sha: 'cd'.repeat(32), label: 'pcen-step figure' });
		expect(mod.readReference({ nothing: true })).toBeNull();
	});

	it('melPowerRows turns band-major payloads (power or dB) into frame-major mel power', () => {
		const payload = toPayload(melPower, SIGNAL_DEFAULT, { compression: 'power' });
		const { rows, fromDb } = mod.melPowerRows(payload);
		expect(fromDb).toBe(false);
		expect(rows[21][7]).toBe(melPower[21][7]);
		const db = mod.melPowerRows({ ...payload, unit: 'dB', compression: 'db', values: [[-40, -60]] });
		expect(db.fromDb).toBe(true);
		expect(db.rows[0][0]).toBeCloseTo(1e-4, 15);
		expect(db.rows[1][0]).toBeCloseTo(1e-6, 17);
	});
});

describe('PcenStep: controls', () => {
	it('δ uses a log slider over 0.1–10', () => {
		expect(mod.sliderToBias(-1)).toBe(0.1);
		expect(mod.sliderToBias(1)).toBe(10);
		expect(mod.sliderToBias(mod.biasToSlider(2))).toBe(2);
	});

	it('R resets (stopping propagation); Escape and other keys are left alone', () => {
		const event = (key: string, extra: object = {}) => ({
			key,
			preventDefault: vi.fn(),
			stopPropagation: vi.fn(),
			...extra,
		});
		const reset = vi.fn();
		const r = event('r');
		expect(mod.handlePcenKey(r, true, reset)).toBe(true);
		expect(reset).toHaveBeenCalledOnce();
		expect(r.stopPropagation).toHaveBeenCalled();
		for (const key of ['Escape', 'ArrowRight', 'ArrowDown', ' ', 'n', 'p']) {
			const other = event(key);
			expect(mod.handlePcenKey(other, true, reset)).toBe(false);
			expect(other.preventDefault).not.toHaveBeenCalled();
			expect(other.stopPropagation).not.toHaveBeenCalled();
		}
		expect(mod.handlePcenKey(event('R', { ctrlKey: true }), true, reset)).toBe(false);
		expect(mod.handlePcenKey(event('R'), false, reset)).toBe(false); // static: no keys
		expect(reset).toHaveBeenCalledOnce();
	});

	it("'auto' resolves to static under ?print-pdf or ?static", () => {
		expect(mod.resolveMode('auto', '?print-pdf')).toBe('static');
		expect(mod.resolveMode('auto', '?x=1&static')).toBe('static');
		expect(mod.resolveMode('auto', '?statics=1')).toBe('live');
		expect(mod.resolveMode('auto', '')).toBe('live');
		expect(mod.resolveMode('live', '?print-pdf')).toBe('live');
		expect(mod.resolveMode('static', '')).toBe('static');
	});
});

describe('PcenStep: server render (static fallback, PDF)', () => {
	it('static synthetic burst: deterministic, labelled, controls disabled, Ruby marks shown', () => {
		const body = html({ mode: 'static' });
		expect(html({ mode: 'static' })).toBe(body);
		const words = text(body);
		expect(body).toContain('data-mode="static"');
		expect(body).toMatch(/<fieldset[^>]*disabled/);
		expect(body).toContain('tabindex="0"');
		expect(words).toContain('16 kHz · hop 160 samples (10 ms) · 200 frames (2.00 s) · 1 band');
		expect(words).toContain('synthetic one-band mel power, not audio');
		expect(words).toContain('s = 0.0247 (derived)');
		expect(words).toContain('time constant 0.40 s (40 frames)');
		expect(words).toMatch(/Log-mel: 10·log₁₀\(E\), dB, range -100 to 0 dB/);
		expect(words).toContain('onset: frame 100, Ruby 4.643546, browser 4.643546');
		expect(words).toContain('before: frame 99, Ruby 0.365067, browser 0.365067');
		expect(words).toMatch(/Δ vs Ruby: \d\.\de-\d+ \(pcen-step marks \(6 places\)\)/);
		expect(words).toContain('Static: computed in the browser');
		expect(words).not.toContain('Static: measured in Ruby');
		expect(words).toContain('R resets to librosa defaults');
	});

	it('static with a Ruby PCEN reference: draws and labels the measured values', () => {
		const set = ruby.sets[0];
		const sha = fixture('pcen-reference16k').source_sha256['app/services/live_lab/signal/pcen.rb'];
		const refPayload: SpectrogramData = {
			...toPayload(set.pcen, SIGNAL_DEFAULT, { compression: 'power' }),
			engine: 'ruby',
			source_sha256: sha,
		};
		const melPayload: SpectrogramData = {
			...toPayload(melPower, SIGNAL_DEFAULT, { compression: 'power' }),
			engine: 'ruby',
		};
		const words = text(html({ mode: 'static', input: { kind: 'payload', melPower: melPayload }, reference: refPayload }));
		expect(words).toContain('98 frames (0.98 s) · 40 mel bands · measured in Ruby mel power');
		expect(words).toContain(`Static: measured in Ruby (LiveLab::Signal), ${sha.slice(0, 16)}`);
		expect(words).toContain('(Ruby values)');
		expect(words).toMatch(/Band 12 \(mel band centred at \d+ Hz, \d+–\d+ Hz\)/);
		expect(words).toMatch(/Δ vs Ruby: \d\.\de-\d+ \(Ruby payload\)/);
		expect(words).not.toContain('onset: frame 100'); // marks are for the synthetic burst only
	});

	it('live with changed parameters: controls enabled, no Δ, derived s printed', () => {
		const params = { ...PCEN_DEFAULT, timeConstant: 0.06, gain: 0.5 };
		const body = html({ mode: 'live', params });
		const words = text(body);
		expect(body).toContain('data-mode="live"');
		expect(body).not.toMatch(/<fieldset[^>]*disabled/);
		expect(words).toContain(`s = ${pcenSmoothing(SIGNAL_DEFAULT, params).toFixed(4)} (derived)`);
		expect(words).toContain('α gain 0.50');
		expect(words).toContain('Δ vs Ruby: n/a (parameters changed from librosa defaults)');
		expect(words).not.toContain('onset: frame 100');
		expect(words).not.toContain('Static:');
	});
});
