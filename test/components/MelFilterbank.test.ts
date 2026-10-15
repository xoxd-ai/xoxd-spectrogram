/**
 * MelFilterbank (design §5.3). The module's vitest runs in node with no Svelte plugin,
 * so this file compiles the component itself with svelte/compiler and renders it with
 * svelte/server: the static picture (the one the PDF shows) is asserted as markup, and
 * the keyboard map and Ruby normalisation through the component's exported helpers.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RECIPE_2021, SIGNAL_DEFAULT, binCount, hzToMel, melFilters } from '../../src/core/index.js';
import { fixture } from '../helpers.js';

const SOURCE = new URL('../../src/components/MelFilterbank.svelte', import.meta.url);
const source = readFileSync(SOURCE, 'utf8');
const require = createRequire(import.meta.url);

/** Bare svelte specifiers → their files; relative imports → the TS sources beside the component. */
function resolveSpecifier(specifier: string): string {
	if (specifier === 'svelte' || specifier.startsWith('svelte/')) return require.resolve(specifier);
	if (specifier.startsWith('.')) return fileURLToPath(new URL(specifier.replace(/\.js$/, '.ts'), SOURCE));
	return specifier;
}

function compiled(generate: 'server' | 'client') {
	return compile(source, { generate, runes: true, filename: 'MelFilterbank.svelte', css: 'external' });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
let Component: Loose;
let helpers: Loose;
let render: (component: Loose, options: { props: Record<string, unknown> }) => { body: string };

beforeAll(async () => {
	const { js } = compiled('server');
	const code = js.code.replace(
		/(from\s+|import\s+)(['"])([^'"]+)\2/g,
		(_, keyword: string, quote: string, specifier: string) => `${keyword}${quote}${resolveSpecifier(specifier)}${quote}`,
	);
	const dir = mkdtempSync(join(process.env.TEST_TMPDIR ?? tmpdir(), 'mel-filterbank-'));
	const file = join(dir, 'MelFilterbank.server.js');
	writeFileSync(file, code);
	helpers = await import(/* @vite-ignore */ file);
	Component = helpers.default;
	// The same module instance the compiled component imports.
	({ render } = await import(/* @vite-ignore */ require.resolve('svelte/internal/server')));
}, 60_000);

const html = (props: Record<string, unknown> = {}) => render(Component, { props }).body;
const count = (markup: string, pattern: RegExp) => markup.match(pattern)?.length ?? 0;
const text = (markup: string) =>
	markup
		.replace(/<!--[^]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ');

const rubyDefault = fixture('mel-filters-default');
const rubyRecipe = fixture('mel-filters-recipe2021');

/** The docs/research/mel-filterbank-2026-09-30.json shape: `default.filters` as [first, weights] at 6 dp. */
function researchShape(ruby: Loose) {
	return {
		schema: 'xoruby-signal-math-v1',
		figure: 'mel-filterbank',
		default: {
			parameters: ruby.parameters,
			edges_hz: ruby.edges_hz,
			filters: ruby.filters.map((row: Loose) => [row.first, row.weights.map((w: number) => Math.round(w * 1e6) / 1e6)]),
		},
		source_sha256: ruby.source_sha256,
	};
}

describe('MelFilterbank: compiles cleanly and never listens on document or window', () => {
	it('compiles for server and client with no warnings', () => {
		for (const generate of ['server', 'client'] as const) expect(compiled(generate).warnings).toEqual([]);
	});

	it('uses element listeners only (no Svelte delegation, which also listens on document)', () => {
		const client = compiled('client').js.code;
		expect(client).not.toMatch(/\$\.delegate\(/);
		expect(client).not.toMatch(/\$\.event\(/);
		expect(source).not.toMatch(/<svelte:(window|document|body)/);
		expect(source).not.toMatch(/(document|window)\s*\.\s*addEventListener/);
		expect(source).not.toMatch(/\bon[a-z]+=\{/);
	});
});

describe('MelFilterbank keyboard map', () => {
	const state = { axis: 'linear' as const, band: null, bands: 40 };

	it('L and M switch the axis; ← and → select a band; Escape clears', () => {
		const { melFilterbankKey: key } = helpers;
		expect(key('m', state)).toEqual({ axis: 'mel', band: null, handled: true });
		expect(key('M', state).axis).toBe('mel');
		expect(key('L', { ...state, axis: 'mel' })).toEqual({ axis: 'linear', band: null, handled: true });
		expect(key('ArrowRight', state).band).toBe(0);
		expect(key('ArrowLeft', state).band).toBe(39);
		expect(key('ArrowRight', { ...state, band: 12 }).band).toBe(13);
		expect(key('ArrowLeft', { ...state, band: 12 }).band).toBe(11);
		expect(key('ArrowRight', { ...state, band: 39 }).band).toBe(39);
		expect(key('ArrowLeft', { ...state, band: 0 }).band).toBe(0);
		expect(key('Escape', { ...state, band: 5 })).toEqual({ axis: 'linear', band: null, handled: true });
		expect(key('Escape', state).handled).toBe(false);
		for (const other of [' ', 'ArrowUp', 'ArrowDown', 'PageDown', 'n', 'f', 's']) expect(key(other, state).handled).toBe(false);
	});

	const event = (key: string, extra: Record<string, boolean> = {}) => ({
		key,
		isComposing: false,
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		...extra,
		preventDefault: vi.fn(),
		stopPropagation: vi.fn(),
	});

	it('handled keys stop at the root so Reveal never sees them', () => {
		for (const key of ['l', 'm', 'ArrowLeft', 'ArrowRight']) {
			const e = event(key);
			expect(helpers.melFilterbankKeydown(e, state)).not.toBeNull();
			expect(e.preventDefault).toHaveBeenCalledOnce();
			expect(e.stopPropagation).toHaveBeenCalledOnce();
		}
	});

	it('Escape clears the band but is never prevented or stopped', () => {
		const e = event('Escape');
		expect(helpers.melFilterbankKeydown(e, { ...state, band: 7 })).toEqual({ axis: 'linear', band: null });
		expect(e.preventDefault).not.toHaveBeenCalled();
		expect(e.stopPropagation).not.toHaveBeenCalled();
	});

	it('other, modified and composing keys pass through untouched (Reveal and the browser keep them)', () => {
		for (const e of [
			event(' '),
			event('PageDown'),
			event('Escape'),
			event('ArrowRight', { ctrlKey: true }),
			event('ArrowLeft', { altKey: true }),
			event('m', { metaKey: true }),
			event('m', { isComposing: true }),
		]) {
			expect(helpers.melFilterbankKeydown(e, state)).toBeNull();
			expect(e.preventDefault).not.toHaveBeenCalled();
			expect(e.stopPropagation).not.toHaveBeenCalled();
		}
	});
});

describe('MelFilterbank: Ruby reference against the browser bank', () => {
	it('the module fixture normalises to the core bank within 1e-12, with the signal.rb digest', () => {
		const ruby = helpers.normaliseMelReference(rubyDefault);
		expect(ruby.engine).toBe('ruby');
		expect(ruby.source).toBe(rubyDefault.source_sha256['app/services/live_lab/signal.rb'].slice(0, 16));
		expect(ruby.filters).toHaveLength(40);
		expect(binCount(ruby.config)).toBe(257);
		expect(helpers.maxWeightDelta(helpers.browserBank(SIGNAL_DEFAULT), ruby)).toBeLessThanOrEqual(1e-12);
	});

	it('the fixture names the same signal sources by raw and by code digest', () => {
		// source_sha256 is informational; the drift check holds source_code_sha256 (comments ignored).
		const paths = Object.keys(rubyDefault.source_sha256);
		expect(paths).toContain('app/services/live_lab/signal.rb');
		expect(Object.keys(rubyDefault.source_code_sha256)).toEqual(paths);
		for (const path of paths) expect(rubyDefault.source_code_sha256[path]).toMatch(/^[0-9a-f]{64}$/);
		expect(rubyDefault.source_code_digest).toContain('ripper-code-v1');
	});

	it('the research figure shape (6 dp) normalises too, within rounding', () => {
		const ruby = helpers.normaliseMelReference(researchShape(rubyDefault));
		expect(helpers.maxWeightDelta(helpers.browserBank(SIGNAL_DEFAULT), ruby)).toBeLessThanOrEqual(5e-7);
	});

	it('RECIPE_2021 (128 bands over 513 bins) normalises from its own parameters', () => {
		const ruby = helpers.normaliseMelReference(rubyRecipe);
		expect(ruby.config.sampleRate).toBe(RECIPE_2021.sampleRate);
		expect(ruby.filters).toHaveLength(128);
		expect(helpers.maxWeightDelta(helpers.browserBank(RECIPE_2021), ruby)).toBeLessThanOrEqual(1e-12);
		expect(helpers.maxWeightDelta(helpers.browserBank(SIGNAL_DEFAULT), ruby)).toBeNull();
	});

	it('rejects a malformed payload', () => {
		expect(() => helpers.normaliseMelReference({ filters: [] })).toThrow(RangeError);
		expect(() =>
			helpers.normaliseMelReference({ ...rubyDefault, filters: [{ first: 300, weights: [1] }], edges_hz: [1, 2, 3] }),
		).toThrow(RangeError);
	});

	it('band details: unit sum, bin span and the onBandChange payload', () => {
		const bank = melFilters(SIGNAL_DEFAULT);
		for (const filter of bank) {
			const details = helpers.bandDetails(filter);
			expect(details.sum).toBeCloseTo(1, 12);
			expect(details.info.sum).toBe(1);
			expect(details.info.bins).toBe(details.lastBin - details.firstBin + 1);
			expect(Object.keys(details.info).sort()).toEqual(['bins', 'centerHz', 'leftHz', 'rightHz', 'sum']);
		}
		// Ruby's first band: bins 1..3 (31.25 to 93.75 Hz).
		expect(helpers.bandDetails(bank[0])).toMatchObject({ firstBin: 1, lastBin: 3, info: { bins: 3 } });
	});
});

describe('MelFilterbank geometry', () => {
	const bank = melFilters(SIGNAL_DEFAULT);
	const { VIEW } = { VIEW: { width: 1200, left: 96, right: 24 } };

	it('linear axis spans 0 Hz to Nyquist; mel axis spaces the centres evenly', () => {
		expect(helpers.xOf(0, 'linear', SIGNAL_DEFAULT)).toBe(VIEW.left);
		expect(helpers.xOf(8000, 'linear', SIGNAL_DEFAULT)).toBe(VIEW.width - VIEW.right);
		expect(helpers.xOf(8000, 'mel', SIGNAL_DEFAULT)).toBe(VIEW.width - VIEW.right);
		const centres = bank.map((filter) => helpers.xOf(filter.centerHz, 'mel', SIGNAL_DEFAULT));
		const steps = centres.slice(1).map((x, index) => x - centres[index]);
		expect(Math.max(...steps) - Math.min(...steps)).toBeLessThanOrEqual(0.02);
		const linear = bank.map((filter) => helpers.xOf(filter.centerHz, 'linear', SIGNAL_DEFAULT));
		const linearSteps = linear.slice(1).map((x, index) => x - linear[index]);
		expect(linearSteps.at(-1)! / linearSteps[0]).toBeGreaterThan(5);
	});

	it('ticks: every 1000 Hz on the linear axis, every 500 mel on the mel axis', () => {
		expect(helpers.ticks('linear', SIGNAL_DEFAULT).map((tick: Loose) => tick.label)).toEqual(
			['0', '1000', '2000', '3000', '4000', '5000', '6000', '7000', '8000'],
		);
		const mel = helpers.ticks('mel', SIGNAL_DEFAULT);
		expect(mel.map((tick: Loose) => tick.label)).toEqual(['0', '500', '1000', '1500', '2000', '2500']);
		expect(mel.at(-1).x).toBeLessThan(helpers.xOf(8000, 'mel', SIGNAL_DEFAULT));
		expect(hzToMel(8000)).toBeGreaterThan(2500);
	});

	it('a triangle is zero at the neighbouring bins and peaks at its largest weight', () => {
		const points = helpers.trianglePoints(bank[0], 'linear', SIGNAL_DEFAULT, Math.max(...bank[0].weights));
		const pairs = points.split(' ').map((pair: string) => pair.split(',').map(Number));
		expect(pairs).toHaveLength(5); // bin 0, bins 1..3, bin 4
		expect(pairs[0][1]).toBe(320);
		expect(pairs.at(-1)[1]).toBe(320);
		expect(Math.min(...pairs.map((pair: number[]) => pair[1]))).toBe(20);
	});

	it('resolveMode follows the shared contract', () => {
		const { resolveMode } = helpers;
		const env = { search: '', hasWorker: true, hasAudioContext: true };
		expect(resolveMode('auto', env)).toBe('live');
		expect(resolveMode('auto', null)).toBe('static');
		expect(resolveMode('auto', { ...env, search: '?print-pdf' })).toBe('static');
		expect(resolveMode('auto', { ...env, search: '?static' })).toBe('static');
		expect(resolveMode('auto', { ...env, hasWorker: false })).toBe('static');
		expect(resolveMode('auto', { ...env, hasAudioContext: false })).toBe('static');
		expect(resolveMode('live', null)).toBe('live');
		expect(resolveMode('static', env)).toBe('static');
	});
});

describe('MelFilterbank rendered (svelte/server)', () => {
	it('static mode draws the Ruby bank, labelled as measured in Ruby, deterministically', () => {
		const props = { mode: 'static', reference: rubyDefault };
		const markup = html(props);
		expect(markup).toBe(html(props));
		expect(markup).toContain('data-mode="static"');
		expect(markup).toContain('data-engine="ruby"');
		expect(count(markup, /<polyline/g)).toBe(40);
		expect(text(markup)).toContain(
			`Static: measured in Ruby (LiveLab::Signal), ${rubyDefault.source_sha256['app/services/live_lab/signal.rb'].slice(0, 16)}`
		);
		expect(text(markup)).toContain('40 triangles over 257 bins');
		expect(text(markup)).toContain('31.25 Hz per bin');
		expect(text(markup)).toContain('frequency (Hz), bin = 31.25 Hz');
		// The root takes focus and keys; the key legend is in the markup (shown for the presenter).
		expect(markup).toMatch(/role="group"[^>]*tabindex="0"|tabindex="0"[^>]*role="group"/);
		expect(text(markup)).toContain('← → select band');
	});

	it('the static picture equals the live picture of the same bank (the PDF shows what the projector shows)', () => {
		const polylines = (markup: string) => markup.match(/<polyline[^>]*>/g);
		expect(polylines(html({ mode: 'static', reference: rubyDefault }))).toEqual(
			polylines(html({ mode: 'live' })),
		);
	});

	it('live mode is labelled browser and prints the largest Δ against a matching Ruby reference', () => {
		const markup = text(html({ mode: 'live', reference: rubyDefault }));
		expect(markup).toContain('Browser: melFilters(SignalConfig), 40 bands × 257 bins');
		const delta = Number(markup.match(/max \|Δ\| vs Ruby (\S+)/)?.[1]);
		expect(delta).toBeLessThanOrEqual(1e-12);
		expect(markup).not.toContain('measured in Ruby');
	});

	it('a selected band prints its edges, centre, bins and unit sum', () => {
		const bank = melFilters(SIGNAL_DEFAULT);
		const details = helpers.bandDetails(bank[12]);
		const markup = html({ mode: 'static', reference: rubyDefault, band: 12, axis: 'mel' });
		expect(markup).toContain('data-axis="mel"');
		expect(count(markup, /xoxd-mel-selected/g)).toBe(1);
		expect(count(markup, /<circle/g)).toBe(details.info.bins);
		const readout = text(markup);
		expect(readout).toContain(`Band 13 of 40: ${Math.round(bank[12].leftHz)} Hz to ${Math.round(bank[12].rightHz)} Hz`);
		expect(readout).toContain(`bins ${details.firstBin} to ${details.lastBin} (${details.info.bins} bins); weights sum to 1.`);
		expect(readout).toContain(`(${Math.round(details.centerMel)} mel)`);
		expect(text(markup)).toContain('mel = 2595 log10(1 + f / 700)');
	});

	it('a power row draws the band energies as bars (a flat spectrum is 0 dB in every unit-sum band)', () => {
		const flat = new Float64Array(257).fill(1);
		const markup = html({ mode: 'live', spectrum: flat, band: 3 });
		const bars = markup.match(/<rect[^>]*>/g) ?? [];
		expect(bars).toHaveLength(40);
		for (const bar of bars) expect(bar).toMatch(/height="120"/);
		expect(text(markup)).toContain('Energy 0.0 dB.');
		const wrong = text(html({ mode: 'live', spectrum: new Float64Array(256) }));
		expect(wrong).toContain('spectrum has 256 bins; the bank needs 257');
	});

	it('auto on the server is static; with no inline reference it waits for the Ruby file, drawing nothing', () => {
		const markup = html({});
		expect(markup).toContain('data-mode="static"');
		expect(count(markup, /<polyline/g)).toBe(0);
		expect(text(markup)).toContain('Loading the Ruby filterbank');
	});

	it('an invalid config is reported as text, not thrown', () => {
		const markup = text(html({ mode: 'live', config: { ...SIGNAL_DEFAULT, nMels: 200 } }));
		expect(markup).toMatch(/covers no FFT bin/);
	});
});
