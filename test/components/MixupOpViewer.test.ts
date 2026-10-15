/**
 * MixupOpViewer (TIN-5116 L4). Rails (LiveLab::MixupOpLive) computes every mix, checksum and
 * target row; test/mixup_op_live_test.rb holds those numbers to the committed Ruby fixture.
 * Here the viewer must draw a server payload verbatim: the stop it shows, that stop's
 * checksum, and the target row of the chosen rule, with no blend of its own.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { colour } from '../../src/core/palette.js';

const COMPONENT = fileURLToPath(new URL('../../src/components/MixupOpViewer.svelte', import.meta.url));
const SOURCE = readFileSync(COMPONENT, 'utf8');
const FALLBACK = { src: '/slides-media/mixup-op-live.svg', alt: 'committed mixup figure' };

/* eslint-disable @typescript-eslint/no-explicit-any */
let M: any;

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
	const file = path.join(mkdtempSync(path.join(base, 'mixup-viewer-')), 'MixupOpViewer.server.js');
	writeFileSync(file, code);
	return import(/* @vite-ignore */ file);
}

/**
 * A server-shaped payload, 2 bands × 3 frames. The values are deliberately not a blend
 * of the inputs, so a viewer that blended for itself would disagree with what it prints.
 */
function payload() {
	const stops = [0, 0.25, 0.5, 0.75, 1];
	return {
		schema_version: 1,
		op: 'background_mix',
		formula: 'mixed = Mixup.blend(fg_power, bg_power, w)   # w * fg + (1 - w) * bg, elementwise, on POWER',
		code: 'app/services/live_lab/signal/mixup.rb',
		bands: 2,
		frames: 3,
		display_range_db: [-100, 0],
		classes: ['speech_present', 'guitar_present'],
		inputs_db: {
			foreground: [
				[-10, -20, -30],
				[-40, -50, -60],
			],
			background: [
				[-90, -80, -70],
				[-60, -50, -40],
			],
		},
		input_sha256: { foreground: 'a'.repeat(64), background: 'b'.repeat(64) },
		mixes: stops.map((w, index) => ({
			w,
			rest: [1, 0.75, 0.5, 0.25, 0][index],
			values_db: [
				[-1 - index, -2, -3],
				[-4, -5, -6],
			],
			sha256: `${index}`.repeat(64),
		})),
		targets: { then: [1, 0], now: [1, 1] },
		clips: {
			foreground: { id: 'speech-clip', sha256: 'c'.repeat(64), kind: 'speech_only', labels: [1, 0] },
			background: { id: 'guitar-clip', sha256: 'd'.repeat(64), kind: 'guitar_only', labels: [0, 1] },
		},
		corpus_id: 'xoruby-guitar-presence-v1',
		measurement: { evidence: 'measured in Ruby' },
	};
}

const html = (props: Record<string, unknown>) => render(M.default, { props }).body;
const targetRow = (body: string) => body.match(/<table class="xoxd-mv-targets[\s\S]*?<\/table>/)?.[0] ?? '';

beforeAll(async () => {
	M = await loadComponent();
}, 60_000);

describe('MixupOpViewer draws the server mixes verbatim', () => {
	it('opens on the server stop nearest the teaching value and prints that stop’s w and checksum', () => {
		const body = html({ mixup: payload() });
		expect(body).toContain('data-state="live"');
		expect(body).toContain(`data-checksum="${'3'.repeat(64)}"`);
		expect(body).toContain('mix · w = 0.75 · 1 − w = 0.25');
		expect(body).toContain(`sha256 ${'3'.repeat(12)}`);
		expect(body).toContain('measured in Ruby');
	});

	it('moving the stop changes the right panel’s checksum and leaves the "then" target row unchanged', () => {
		const before = html({ mixup: payload(), stop: 3, rule: 'then' });
		const after = html({ mixup: payload(), stop: 1, rule: 'then' });
		expect(before).toContain(`data-checksum="${'3'.repeat(64)}"`);
		expect(after).toContain(`data-checksum="${'1'.repeat(64)}"`);
		expect(after).toContain('mix · w = 0.25 · 1 − w = 0.75');
		expect(targetRow(after)).toBe(targetRow(before));
	});

	it('"then" strikes the background’s label in text, not only colour; "now" keeps both labels', () => {
		const then = targetRow(html({ mixup: payload(), rule: 'then' }));
		expect(then).toMatch(/speech_present: <strong>1<\/strong>/);
		expect(then).toMatch(/<s[^>]*>guitar_present<\/s> <span class="xoxd-mv-tag[^"]*">label discarded<\/span>/);
		expect(then).toContain('the background’s label is discarded');
		const now = targetRow(html({ mixup: payload(), rule: 'now' }));
		expect(now).toMatch(/speech_present: <strong>1<\/strong>/);
		expect(now).toMatch(/guitar_present: <strong>1<\/strong>/);
		expect(now).not.toMatch(/<s[ >]/);
		expect(now).toContain('min(y_fg + y_bg, 1)');
	});

	it('reads target values from the server, never from a rule of its own', () => {
		const changed = { ...payload(), targets: { then: [1, 0], now: [0, 1] } };
		expect(targetRow(html({ mixup: changed, rule: 'now' }))).toMatch(/speech_present: <strong>0<\/strong>/);
	});

	it('labels the op as background mixing, not Zhang et al.’s mixup, and shows the teaching range only', () => {
		const body = html({ mixup: payload() });
		expect(body).toContain('not Zhang et al.’s mixup: no label is interpolated');
		expect(body).toContain('λ folded to max(λ, 1 − λ), labels min(y_i + y_j, 1)');
		expect(body).toContain('w (teaching range 0 to 1)');
		expect(body).toMatch(/type="range" min="0" max="4" step="1"/);
	});

	it('paints band 0 on the bottom row over the server dB range', () => {
		const pixels: Uint8ClampedArray = M.heatPixels(
			[
				[-100, -50, 0],
				[0, 0, 0],
			],
			[-100, 0],
			'grayscale',
		);
		const at = (row: number, frame: number) =>
			Array.from(pixels.slice((row * 3 + frame) * 4, (row * 3 + frame) * 4 + 3));
		expect(at(1, 0)).toEqual(colour(0, 'grayscale'));
		expect(at(1, 2)).toEqual(colour(1, 'grayscale'));
		expect(at(0, 0)).toEqual(colour(1, 'grayscale'));
	});

	it('shows the committed figure, the "committed figure" chip and the visible reason without a payload', () => {
		const body = html({ mixup: null, fallback: FALLBACK, reason: 'operator token absent; static figure' });
		expect(body).toContain('data-state="fallback"');
		expect(body).toContain('alt="committed mixup figure"');
		expect(body).toContain('data-evidence="committed figure"');
		expect(body).toMatch(/class="live-fallback-line[^"]*"[^>]*>operator token absent; static figure</);
	});
});

describe('MixupOpViewer keys', () => {
	const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
		({ key: k, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

	it('[ and ] move two server stops (0.1 on the 0.05 grid) and clamp at the ends', () => {
		expect(M.stepKey(key(']'), 10, 21)).toBe(12);
		expect(M.stepKey(key('['), 10, 21)).toBe(8);
		expect(M.stepKey(key(']'), 20, 21)).toBe(20);
		expect(M.stepKey(key('['), 1, 21)).toBe(0);
	});

	it('never claims Reveal’s keys or modified keys', () => {
		for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'n', 'p', 'f', 'o', 's', 'b', '.', 'Escape'])
			expect(M.stepKey(key(k), 10, 21)).toBeNull();
		expect(M.stepKey(key(']', { ctrlKey: true }), 10, 21)).toBeNull();
		expect(M.stepKey(key('[', { metaKey: true }), 10, 21)).toBeNull();
		expect(SOURCE).not.toMatch(/svelte:window|svelte:document|addEventListener\(['"]key/);
	});

	it('picks the stop nearest 0.75 when the slot has not chosen one', () => {
		expect(M.initialStop(payload().mixes)).toBe(3);
		expect(M.initialStop([{ w: 0 }, { w: 0.5 }, { w: 1 }])).toBe(1);
	});
});
