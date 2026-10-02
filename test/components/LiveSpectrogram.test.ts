/**
 * LiveSpectrogram (design §5.1). The module's vitest runs in node without a Svelte Vite
 * plugin, so this test compiles the component itself (svelte/compiler), points its imports
 * at absolute paths, and server-renders static mode. The DSP client import is pointed at a
 * main-thread stub (DspEngine without a transport): the test target does not link
 * tinyland-composables, and static mode never creates a client anyway. The pure helpers in
 * the module script are held to the committed Ruby fixtures.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PCEN_DEFAULT, SIGNAL_DEFAULT } from '../../src/core/config.js';
import { lut } from '../../src/core/palette.js';
import { fixture, maxAbsDiff, reference } from '../helpers.js';

const COMPONENT = fileURLToPath(new URL('../../src/components/LiveSpectrogram.svelte', import.meta.url));
const CORE = fileURLToPath(new URL('../../src/core/index.ts', import.meta.url));
const ENGINE = fileURLToPath(new URL('../../src/worker/engine.ts', import.meta.url));
const SOURCE = readFileSync(COMPONENT, 'utf8');

/* eslint-disable @typescript-eslint/no-explicit-any */
let M: Record<string, any>;
let render: (component: any, options: { props: Record<string, unknown> }) => { body: string };
let serverWarnings: string[] = [];
let clientWarnings: string[] = [];
let clientCode = '';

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
	const client = compile(SOURCE, { filename: COMPONENT, generate: 'client', runes: true });
	clientWarnings = client.warnings.map((warning) => `${warning.code}: ${warning.message}`);
	clientCode = client.js.code;
	const server = compile(SOURCE, { filename: COMPONENT, generate: 'server', runes: true });
	serverWarnings = server.warnings.map((warning) => `${warning.code}: ${warning.message}`);
	const base = process.env.TEST_TMPDIR ?? tmpdir();
	mkdirSync(base, { recursive: true });
	const dir = mkdtempSync(join(base, 'live-spectrogram-'));
	const stub = join(dir, 'client-stub.js');
	writeFileSync(
		stub,
		`import { DspEngine } from ${JSON.stringify(ENGINE)};\nexport const createDspClient = ({ compute = 'main' } = {}) => new DspEngine(null, compute);\n`,
	);
	const code = server.js.code.replace(/from\s+['"]([^'"]+)['"]/g, (_match, specifier: string) => {
		if (specifier === '../core/index.js') return `from ${JSON.stringify(CORE)}`;
		if (specifier === '../worker/client.svelte.js') return `from ${JSON.stringify(stub)}`;
		if (specifier === 'svelte' || specifier.startsWith('svelte/'))
			return `from ${JSON.stringify(resolveSvelte(specifier))}`;
		throw new Error(`unexpected import ${specifier}`);
	});
	const file = join(dir, 'LiveSpectrogram.server.js');
	writeFileSync(file, code);
	M = await import(/* @vite-ignore */ file);
	({ render } = await import(/* @vite-ignore */ resolveSvelte('svelte/server')));
}, 60_000);

const logmel = fixture('logmel-reference16k');
const pcenFixture = fixture('pcen-reference16k');
const samples = () => Float32Array.from(reference());
const buffer = () => ({ kind: 'buffer', samples: samples(), sampleRate: 16_000 });

function ssr(props: Record<string, unknown>) {
	return render(M.default, { props }).body;
}

describe('LiveSpectrogram compiles cleanly and stays off document/window', () => {
	it('compiles for client and server with no warnings', () => {
		expect(clientWarnings).toEqual([]);
		expect(serverWarnings).toEqual([]);
	});

	it('registers no document or window listener', () => {
		expect(SOURCE).not.toMatch(/addEventListener/);
		expect(SOURCE).not.toMatch(/<svelte:(window|document|body)/);
		expect(clientCode).not.toMatch(/\$\.event\([^)]*\$\.(window|document)/);
		expect(clientCode).not.toMatch(/(window|document)\.addEventListener/);
	});
});

describe('keyboard', () => {
	const key = (k: string, extra: Record<string, unknown> = {}) => ({
		key: k,
		preventDefault: vi.fn(),
		stopPropagation: vi.fn(),
		...extra,
	});

	it('maps Space, 1–6, [ ] and . and clamps at the ends', () => {
		expect(M.keyOutcome({ key: ' ' }, 'logmel')).toEqual({ kind: 'pause' });
		M.STAGES.forEach((stage: string, i: number) =>
			expect(M.keyOutcome({ key: String(i + 1) }, 'logmel')).toEqual({ kind: 'stage', stage }),
		);
		expect(M.keyOutcome({ key: '[' }, 'logmel')).toEqual({ kind: 'stage', stage: 'mel' });
		expect(M.keyOutcome({ key: ']' }, 'logmel')).toEqual({ kind: 'stage', stage: 'pcen' });
		expect(M.keyOutcome({ key: '[' }, 'waveform')).toEqual({ kind: 'stage', stage: 'waveform' });
		expect(M.keyOutcome({ key: ']' }, 'pcen')).toEqual({ kind: 'stage', stage: 'pcen' });
		expect(M.keyOutcome({ key: '.' }, 'logmel')).toEqual({ kind: 'step' });
	});

	it('changes the bound values and claims only its own keys', () => {
		const space = key(' ');
		expect(M.handleDemoKey(space, { stage: 'logmel', paused: false })).toEqual({
			stage: 'logmel',
			paused: true,
			step: false,
		});
		expect(space.preventDefault).toHaveBeenCalledOnce();
		expect(space.stopPropagation).toHaveBeenCalledOnce();
		expect(M.handleDemoKey(key('6'), { stage: 'logmel', paused: false })).toMatchObject({ stage: 'pcen' });
		expect(M.handleDemoKey(key('.'), { stage: 'mel', paused: true })).toMatchObject({ step: true });
		expect(M.handleDemoKey(key('.'), { stage: 'mel', paused: false })).toMatchObject({ step: false });
	});

	it('never touches Escape, Reveal navigation or modified keys', () => {
		for (const event of [
			key('Escape'),
			key('ArrowRight'),
			key('ArrowLeft'),
			key('PageDown'),
			key('n'),
			key('1', { ctrlKey: true }),
			key(' ', { metaKey: true }),
			key('2', { isComposing: true }),
		]) {
			expect(M.handleDemoKey(event, { stage: 'logmel', paused: false })).toBeNull();
			expect(event.preventDefault).not.toHaveBeenCalled();
			expect(event.stopPropagation).not.toHaveBeenCalled();
		}
	});
});

describe('mode', () => {
	const mic = { kind: 'mic', stream: {} };
	it('auto: static for print-pdf, ?static, no browser, no source, or audio without AudioContext', () => {
		const env = { search: '', source: buffer(), hasAudioContext: true };
		expect(M.decideMode('auto', env)).toBe('live');
		expect(M.decideMode('auto', { ...env, search: '?print-pdf' })).toBe('static');
		expect(M.decideMode('auto', { ...env, search: '?static' })).toBe('static');
		expect(M.decideMode('auto', { ...env, search: null })).toBe('static');
		expect(M.decideMode('auto', { ...env, source: undefined })).toBe('static');
		expect(M.decideMode('auto', { ...env, source: mic, hasAudioContext: false })).toBe('static');
		expect(M.decideMode('auto', { ...env, hasAudioContext: false })).toBe('live');
		expect(M.decideMode('live', { ...env, search: '?print-pdf' })).toBe('live');
		expect(M.decideMode('auto', { ...env, staticFlag: true })).toBe('static');
	});
});

describe('helpers against Ruby (LiveLab::Signal)', () => {
	it('analyse() matches Ruby log-mel within 1e-6 dB and PCEN within 1e-9', () => {
		const analysis = M.analyse(samples(), SIGNAL_DEFAULT, PCEN_DEFAULT);
		expect(analysis.melDb).toHaveLength(98);
		expect(M.maxDeltaDb(analysis.melDb, logmel.spectrogram.values)).toBeLessThanOrEqual(1e-6);
		const ruby = pcenFixture.sets.find((set: { name: string }) => set.name === 'default').pcen as number[][];
		ruby.forEach((row, t) => {
			const scale = Math.max(...row.map(Math.abs), PCEN_DEFAULT.bias ** PCEN_DEFAULT.power);
			expect(maxAbsDiff(analysis.pcen[t], row) / scale).toBeLessThanOrEqual(1e-9);
		});
	});

	it('normalises a fixture, a Ruby panel and a power payload to band-major dB', () => {
		const fromFixture = M.normaliseReference(logmel);
		expect(fromFixture).toMatchObject({ engine: 'ruby', sha16: logmel.input.sha256.slice(0, 16) });
		expect(fromFixture.values).toEqual(logmel.spectrogram.values);
		const panel = M.normaliseReference({
			input: { sha256: 'ab'.repeat(32) },
			frequencies_hz: [100, 200],
			values_db: [
				[-10, -20],
				[-30, -40],
			],
		});
		expect(panel).toMatchObject({ sha16: 'ab'.repeat(8), values: [[-10, -20], [-30, -40]], engine: 'ruby' });
		const power = M.normaliseReference({ compression: 'power', engine: 'browser', values: [[1, 1e-3, 0]] });
		expect(power).toMatchObject({ engine: 'browser', sha16: null });
		expect(power.values[0]).toEqual([0, -30, -100]);
		expect(() => M.normaliseReference({})).toThrow(TypeError);
	});

	it('maxDeltaDb is null on a shape mismatch', () => {
		expect(M.maxDeltaDb([Float64Array.of(1, 2)], [[1], [2], [3]])).toBeNull();
		expect(M.maxDeltaDb([Float64Array.of(1, 2)], [[1.5], [2]])).toBe(0.5);
	});

	it('heatPixels puts the lowest band at the bottom and the newest frame at the right', () => {
		const table = lut('grayscale');
		const data = new Uint8ClampedArray(3 * 2 * 4);
		M.heatPixels([Float64Array.of(0, -100)], 2, 3, [-100, 0], table, data);
		const px = (x: number, y: number) => data[(y * 3 + x) * 4];
		expect(px(2, 1)).toBe(table[255 * 4]); // band 0 = 0 dB, bottom row, right column
		expect(px(2, 0)).toBe(table[0]); // band 1 = −100 dB, top row
		expect(px(0, 0)).toBe(table[0]); // empty history
		expect(px(0, 1)).toBe(table[0]);
	});

	it('the legacy analyser bank spans fftSize/2 bins with unit-sum rows', () => {
		const bank = M.analyserBank(48_000, 2048, SIGNAL_DEFAULT);
		expect(bank).toHaveLength(40);
		for (const band of bank) {
			expect(band.first + band.weights.length).toBeLessThanOrEqual(1024);
			expect(band.weights.reduce((sum: number, w: number) => sum + w, 0)).toBeCloseTo(1, 12);
		}
		expect(M.analyserPower(Float32Array.of(-Infinity, 0))[1]).toBeCloseTo(1 / 0.42 ** 2, 12);
	});

	it('labels every stage with units', () => {
		const text = M.STAGES.map((stage: string) => M.stageUnits(stage, SIGNAL_DEFAULT, PCEN_DEFAULT, [-100, 0]));
		expect(text[1]).toBe('window 400 samples = 25 ms · hop 160 = 10 ms · periodic Hann');
		expect(text[2]).toContain('257 bins');
		expect(text[2]).toContain('31.25 Hz per bin');
		expect(text[3]).toContain('40 mel bands (HTK) · 20–7600 Hz');
		expect(text[4]).toContain('-100…0 dB');
		expect(text[5]).toContain('PCEN T 0.4 s');
	});
});

describe('static mode (server render)', () => {
	it('renders deterministically from a buffer and labels the Ruby comparison', () => {
		const props = { source: buffer(), reference: logmel, static: true };
		const html = ssr(props);
		expect(ssr(props)).toBe(html);
		expect(html).toContain('data-mode="static"');
		expect(html).toContain('tabindex="0"');
		expect(html).toContain('data-frames="98"');
		expect(html).toContain(`Static: measured in Ruby (LiveLab::Signal), ${logmel.input.sha256.slice(0, 16)}`);
		expect(html).toContain('browser (main thread) · 16 kHz · 98 frames · Δ vs Ruby');
		const delta = Number(/data-delta-db="([^"]+)"/.exec(html)![1]);
		expect(delta).toBeGreaterThanOrEqual(0);
		expect(delta).toBeLessThanOrEqual(1e-6);
		expect(html).toContain('40 mel bands · 10·log10 · -100…0 dB');
		expect(html).toMatch(/kHz<\/span>/);
		expect(html).toContain('Keys: Space pause/resume');
	});

	it('reports the peak of the loudest frame from Ruby band centres', () => {
		const html = ssr({ source: buffer(), reference: logmel, mode: 'static' });
		const values: number[][] = logmel.spectrogram.values;
		let loudest = 0;
		let best = -Infinity;
		for (let t = 0; t < values[0].length; t += 1) {
			const sum = values.reduce((acc, band) => acc + 10 ** (band[t] / 10), 0);
			if (sum > best) [loudest, best] = [t, sum];
		}
		let peak = 0;
		values.forEach((band, b) => {
			if (band[loudest] > values[peak][loudest]) peak = b;
		});
		const hz = Math.round(logmel.spectrogram.frequencies_hz[peak]);
		expect(html).toContain(`data-peak-hz="${hz}"`);
	});

	it('every stage renders from the same Ruby run; sample stages ask for the audio', () => {
		for (const stage of ['mel', 'logmel', 'pcen']) {
			const html = ssr({ reference: logmel, static: true, stage });
			expect(html).toContain(`data-stage="${stage}"`);
			expect(html).toContain('data-engine="ruby"');
			expect(html).not.toContain('carries log-mel only');
		}
		const waveform = ssr({ reference: logmel, static: true, stage: 'waveform' });
		expect(waveform).toContain('carries log-mel only');
		const frames = ssr({ source: buffer(), static: true, stage: 'frames' });
		expect(frames).toContain('window 400 samples = 25 ms · hop 160 = 10 ms');
		expect(frames).toContain('Static: computed in the browser from the provided buffer');
		expect(frames).not.toContain('Δ vs Ruby');
		const power = ssr({ source: buffer(), static: true, stage: 'power' });
		expect(power).toContain('257 bins');
		expect(power).toContain('8.0 kHz');
	});

	it('resamples a 48 kHz buffer in the browser before analysis', () => {
		const n = 48_000;
		const tone = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / n));
		const html = ssr({ source: { kind: 'buffer', samples: tone, sampleRate: 48_000 }, static: true });
		expect(html).toContain('data-frames="98"');
		const peak = Number(/data-peak-hz="(\d+)"/.exec(html)![1]);
		expect(Math.abs(peak - 1000)).toBeLessThan(80);
	});

	it('does not fire onReady during a server render (it fires after the first client paint)', () => {
		const onReady = vi.fn();
		ssr({ source: buffer(), static: true, onReady });
		expect(onReady).not.toHaveBeenCalled();
	});
});
