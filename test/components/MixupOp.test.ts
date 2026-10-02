/**
 * MixupOp (design §5.5). The module's vitest runs in node without a Svelte Vite
 * plugin, so this test compiles the component itself (svelte/compiler, server
 * output), loads it from a temp file, and server-renders the static mode. The pure
 * helpers in its module script are held to the committed Ruby mixup fixture.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { SIGNAL_DEFAULT } from '../../src/core/config.js';
import { decibel } from '../../src/core/log.js';
import { toPayload, transpose, type SpectrogramData } from '../../src/core/payload.js';
import { fixture } from '../helpers.js';

const COMPONENT = fileURLToPath(new URL('../../src/components/MixupOp.svelte', import.meta.url));
const SOURCE = readFileSync(COMPONENT, 'utf8');
const ruby = fixture('mixup');
const SHA = 'f00dfacecafe0123456789abcdef0123456789abcdef0123456789abcdef0123';

/* eslint-disable @typescript-eslint/no-explicit-any */
let M: any;

/** Compile for the server and rewrite imports to absolute paths so the temp copy resolves. */
async function loadComponent() {
	const { js, warnings } = compile(SOURCE, { filename: COMPONENT, generate: 'server', runes: true });
	expect(warnings.map((warning) => warning.code)).toEqual([]);
	const require = createRequire(import.meta.url);
	const code = js.code.replace(/from\s+(['"])([^'"]+)\1/g, (_match, quote: string, spec: string) => {
		let target: string;
		if (spec.startsWith('.')) {
			target = path.resolve(path.dirname(COMPONENT), spec);
			const ts = target.replace(/\.js$/, '.ts');
			if (existsSync(ts)) target = ts;
		} else target = require.resolve(spec);
		return `from ${quote}${target}${quote}`;
	});
	const base = process.env.TEST_TMPDIR ?? tmpdir();
	mkdirSync(base, { recursive: true });
	const file = path.join(mkdtempSync(path.join(base, 'mixup-op-')), 'MixupOp.server.js');
	writeFileSync(file, code);
	return import(/* @vite-ignore */ file);
}

/** Frame-major fixture rows → a Ruby-labelled band-major mel-power payload. */
function payload(rows: number[][]): SpectrogramData {
	return { ...toPayload(rows, SIGNAL_DEFAULT, { compression: 'power' }), engine: 'ruby', source_sha256: SHA };
}

const CLASSES = ['song', 'call', 'drum', 'noise'];
const A = () => ({ name: 'reference 0–3', data: payload(ruby.a), labels: ruby.labels_a as number[] });
const B = () => ({ name: 'reference 94–97', data: payload(ruby.b), labels: ruby.labels_b as number[] });

beforeAll(async () => {
	M = await loadComponent();
}, 60_000);

describe('MixupOp helpers against Ruby (signal/mixup.rb)', () => {
	it('mixes in mel power exactly as Mixup.blend, under both rules', () => {
		const set = ruby.blends.find((entry: { weight: number }) => entry.weight > 0.5);
		for (const rule of ['mixup', 'background'] as const) {
			const result = M.mixOp(A(), B(), rule, M.clampLambda(rule, set.weight));
			expect(transpose(result.mixed.values)).toEqual(set.mixed);
			expect(result.mixed).toMatchObject({ compression: 'power', unit: 'power', engine: 'browser', bands: 40 });
			expect(result.mixed.source_sha256).toBeUndefined();
		}
	});

	it('targets: mixup = clipped union, background = foreground labels', () => {
		expect(M.mixOp(A(), B(), 'mixup', 0.8).targets).toEqual(ruby.union_labels);
		expect(M.mixOp(A(), B(), 'background', 0.8).targets).toEqual(ruby.background_labels);
		const soft: number[] = M.mixOp(A(), B(), 'background', 0.8).soft;
		soft.forEach((value, i) => expect(value).toBeCloseTo(0.8 * ruby.labels_a[i] + 0.2 * ruby.labels_b[i], 12));
	});

	it('λ follows Ruby: mixup keeps the dominant side, background clamps to [0.6, 1]', () => {
		expect(M.clampLambda('mixup', 0.3)).toBeCloseTo(0.7, 15);
		expect(M.clampLambda('mixup', 0.9)).toBe(0.9);
		expect(M.clampLambda('background', 0.3)).toBeCloseTo(0.6, 15);
		expect(M.clampLambda('background', 1.4)).toBe(1);
		expect(M.lambdaBounds('background')[0]).toBeCloseTo(0.6, 15);
		expect(M.lambdaBounds('mixup')).toEqual([0.5, 1]);
	});

	it('the "mix in dB (wrong)" view averages dB and reports how far it is from the power mix', () => {
		const right = M.mixOp(A(), B(), 'background', 0.7, 'power');
		const wrong = M.mixOp(A(), B(), 'background', 0.7, 'db');
		const band = 10;
		const frame = 2;
		const expected = 0.7 * decibel(ruby.a[frame][band], 1e-10) + 0.3 * decibel(ruby.b[frame][band], 1e-10);
		expect(wrong.mixedDb[band][frame]).toBeCloseTo(expected, 10);
		expect(right.mixedDb[band][frame]).toBeCloseTo(decibel(right.mixed.values[band][frame], 1e-10), 12);
		expect(wrong.mixed.values).toEqual(right.mixed.values);
		expect(wrong.dbDomainErrorDb).toBeGreaterThan(1);
	});

	it('crops to the shorter clip and refuses dB inputs and band mismatches', () => {
		const short = { ...B(), data: payload(ruby.b.slice(0, 3)) };
		const result = M.mixOp(A(), short, 'mixup', 0.7);
		expect([result.frames, result.cropped, result.mixed.values[0].length]).toEqual([3, true, 3]);
		const db = { ...B(), data: { ...B().data, compression: 'db', unit: 'dB' } };
		expect(() => M.mixOp(A(), db, 'mixup', 0.7)).toThrow(/mel power/);
		const narrow = { ...B(), data: { ...B().data, bands: 39 } };
		expect(() => M.mixOp(A(), narrow, 'mixup', 0.7)).toThrow(/band mismatch/);
	});

	it('Δ vs Ruby is zero against Ruby’s own blend and null on a shape mismatch', () => {
		const set = ruby.blends.find((entry: { weight: number }) => entry.weight > 0.5);
		const result = M.mixOp(A(), B(), 'mixup', set.weight);
		expect(M.deltaVsRuby(result.mixed, payload(set.mixed))).toBe(0);
		expect(M.deltaVsRuby(result.mixed, { ...payload(set.mixed), bands: 12 })).toBeNull();
	});
});

describe('MixupOp heat pixels', () => {
	it('is deterministic, highest band on the top row, fixed dB range', () => {
		const db = [
			[-100, -50],
			[0, 10],
		];
		const pixels = M.heatPixels(db, 'grayscale');
		expect(pixels).toHaveLength(2 * 2 * 4);
		expect(Array.from(pixels.slice(0, 4))).toEqual([255, 255, 255, 255]); // top-left: band 1, 0 dB
		expect(Array.from(pixels.slice(4, 8))).toEqual([255, 255, 255, 255]); // +10 dB clips
		expect(Array.from(pixels.slice(8, 12))).toEqual([12, 12, 12, 255]); // bottom-left: band 0, -100 dB
		expect(M.heatPixels(db, 'ember')).toEqual(M.heatPixels(db, 'ember'));
	});
});

describe('MixupOp keyboard (only while focused; never Escape)', () => {
	const state = { rule: 'background', lambda: 0.8, domain: 'power', showSoftLabels: false };

	it('arrows move λ by 0.05, Shift by 0.01, clamped to the rule', () => {
		expect(M.routeKey({ key: 'ArrowRight' }, state).lambda).toBeCloseTo(0.85, 12);
		expect(M.routeKey({ key: 'ArrowLeft', shiftKey: true }, state).lambda).toBeCloseTo(0.79, 12);
		expect(M.routeKey({ key: 'ArrowRight' }, { ...state, lambda: 1 }).lambda).toBe(1);
		expect(M.routeKey({ key: 'ArrowLeft' }, { ...state, lambda: 0.62 }).lambda).toBeCloseTo(0.6, 12);
	});

	it('B and M switch the rule; D the domain; S soft labels', () => {
		expect(M.routeKey({ key: 'm' }, state)).toMatchObject({ rule: 'mixup', lambda: 0.8 });
		expect(M.routeKey({ key: 'B' }, { ...state, rule: 'mixup', lambda: 0.5 })).toMatchObject({ rule: 'background' });
		expect(M.routeKey({ key: 'B' }, { ...state, rule: 'mixup', lambda: 0.5 }).lambda).toBeCloseTo(0.6, 12);
		expect(M.routeKey({ key: 'd' }, state).domain).toBe('db');
		expect(M.routeKey({ key: 's' }, state).showSoftLabels).toBe(true);
	});

	it('leaves Escape, Reveal keys, modified keys and slider arrows alone', () => {
		for (const key of ['Escape', ' ', 'PageDown', 'n', 'p', 'ArrowUp', 'ArrowDown', 'f', 'o'])
			expect(M.routeKey({ key }, state)).toBeNull();
		expect(M.routeKey({ key: 'ArrowRight', ctrlKey: true }, state)).toBeNull();
		expect(M.routeKey({ key: 'b', metaKey: true }, state)).toBeNull();
		expect(M.routeKey({ key: 'm', isComposing: true }, state)).toBeNull();
		expect(M.routeKey({ key: 'ArrowRight', target: { tagName: 'INPUT' } }, state)).toBeNull();
	});

	it('listens on its own root only and stops propagation of the keys it takes', () => {
		expect(SOURCE).not.toMatch(/<svelte:(window|document|body)/);
		expect(SOURCE).not.toMatch(/addEventListener/);
		expect(SOURCE).toMatch(/tabindex="0"/);
		expect(SOURCE).toMatch(/event\.stopPropagation\(\)/);
		expect(SOURCE).not.toMatch(/'Escape'/);
	});
});

describe('MixupOp static render (SSR, deterministic)', () => {
	const props = (extra: Record<string, unknown> = {}) => ({
		a: A(),
		b: B(),
		classes: CLASSES,
		static: true,
		...extra,
	});

	it('resolves static mode from the prop, mode and URL', () => {
		expect(M.resolveStatic('auto', true)).toBe(true);
		expect(M.resolveStatic('static', false)).toBe(true);
		expect(M.resolveStatic('live', false, '?static')).toBe(false);
		expect(M.resolveStatic('auto', false, '?print-pdf')).toBe(true);
		expect(M.resolveStatic('auto', false, '?static')).toBe(true);
		expect(M.resolveStatic('auto', false, '', true)).toBe(true);
		expect(M.resolveStatic('auto', false, '')).toBe(false);
	});

	it('renders three labelled grids, units, the targets table and the Ruby provenance note', () => {
		const { body } = render(M.default, { props: props() });
		expect(body).toContain('data-static="true"');
		expect(body).toContain('data-rule="background"');
		expect(body.match(/<canvas/g)).toHaveLength(3);
		expect(body).toMatch(/x = <strong>0\.80<\/strong>·a \+ <strong>0\.20<\/strong>·b/);
		expect(body).toMatch(/40 mel bands, \d+ Hz–7\.\d\d kHz/);
		expect(body).toMatch(/4 frames, 13–43 ms/);
		expect(body).toContain('dB, -100 to 0');
		expect(body).toContain(`Static: measured in Ruby (LiveLab::Signal), ${SHA.slice(0, 16)}`);
		expect(body).toContain("a's labels; b's are discarded");
		for (const name of CLASSES) expect(body).toContain(`data-class="${name}"`);
		expect(body).not.toContain('not the recipe');
		expect(body.match(/ disabled/g)?.length).toBeGreaterThanOrEqual(4);
		expect(render(M.default, { props: props() }).body).toBe(body);
	});

	it('mixup rule: union targets, dominant-side λ, optional soft labels marked "not the recipe"', () => {
		const { body } = render(M.default, { props: props({ rule: 'mixup', lambda: 0.3, showSoftLabels: true }) });
		expect(body).toMatch(/x = <strong>0\.70<\/strong>·a/);
		expect(body).toContain('union of a and b, clipped at 1');
		expect(body).toContain('λ-weighted (not the recipe)');
		const row = body.replace(/<!--[\s\S]*?-->/g, '').match(/data-class="song"[\s\S]*?<\/tr>/)![0];
		// Scoped styles add a hash class next to "target".
		expect(row).toMatch(new RegExp(`<td class="target[^"]*">${ruby.union_labels[0].toFixed(2)}</td>`));
	});

	it('browser-computed inputs are never labelled as measured in Ruby; errors render in place', () => {
		const browser = { ...A(), data: { ...A().data, engine: 'browser' } };
		expect(render(M.default, { props: props({ a: browser }) }).body).toContain(
			'Static: computed in the browser from the provided buffers',
		);
		const narrow = { ...B(), data: { ...B().data, bands: 39 } };
		expect(render(M.default, { props: props({ b: narrow }) }).body).toMatch(/role="alert">band mismatch/);
	});
});
