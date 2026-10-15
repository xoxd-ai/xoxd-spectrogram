/**
 * RecordToTensorViewer (TIN-5116 L2). The fixture is the Rails tensor route's response for
 * the committed 4000–12000 interval, recorded from the real ML worker op
 * (test/fixtures/live_lab/frontend-tensor-train-speech-4000-12000.json in the deck). The viewer
 * must print the server's shape and caption fields verbatim, never derive them.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { colour } from '../../src/core/palette.js';

const COMPONENT = fileURLToPath(new URL('../../src/components/RecordToTensorViewer.svelte', import.meta.url));
const SOURCE = readFileSync(COMPONENT, 'utf8');
const FIXTURE = JSON.parse(
	readFileSync(new URL('../fixtures/server-tensor-train-speech-4000-12000.json', import.meta.url), 'utf8'),
);
const FALLBACK = { src: '/slides-media/annotation-tensor-fixture.svg', alt: 'fixture tensor' };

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
	const file = path.join(mkdtempSync(path.join(base, 'r2tv-')), 'RecordToTensorViewer.server.js');
	writeFileSync(file, code);
	return import(/* @vite-ignore */ file);
}

const html = (props: Record<string, unknown>) => render(M.default, { props }).body;
const fixture = () => structuredClone(FIXTURE);

beforeAll(async () => {
	M = await loadComponent();
}, 60_000);

describe('RecordToTensorViewer draws the server tensor verbatim', () => {
	it('renders the shape string and caption exactly as the server sent them', () => {
		const body = html({ tensor: fixture() });
		expect(body).toContain('data-state="live"');
		expect(body).toContain('data-shape="[1, 1, 128, 50]"');
		expect(body).toContain(
			'Float32[1, 1, 128, 50] · crop 4000–12000 @ 16 kHz → 16000 @ 32 kHz · sha256 7f72a3a6845d889f',
		);
		expect(body).toContain('model input: EfficientAT frontend, 128 bands, 32 kHz');
		expect(body).toContain('→ frozen EfficientAT mn10 → 960 numbers');
	});

	it('prints whatever shape the server returns; it does not recompute T from the crop', () => {
		// Same bytes, a different server shape: the viewer must echo it, not 1 + floor((2n − 1) / 320).
		const tensor = { ...fixture(), shape: [1, 1, 64, 100] };
		const body = html({ tensor });
		expect(M.shapeText(tensor.shape)).toBe('[1, 1, 64, 100]');
		expect(body).toContain('Float32[1, 1, 64, 100] · crop 4000–12000');
		expect(body).not.toContain('[1, 1, 128, 50]');
	});

	it('decodes the little-endian float32 bytes whose sha256 the server reported', () => {
		const tensor = fixture();
		const values: Float32Array = M.decodeValues(tensor);
		expect(values.length).toBe(128 * 50);
		const bytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength);
		expect(createHash('sha256').update(bytes).digest('hex')).toBe(tensor.values_sha256);
		expect([Math.min(...values), Math.max(...values)]).toEqual(tensor.value_range);
	});

	it('paints band 0 on the bottom row over the server value range', () => {
		const values = new Float32Array([0, 1, 2, 3, 4, 5]); // 2 bands × 3 frames, band-major
		const pixels: Uint8ClampedArray = M.heatPixels(values, 2, 3, [0, 5], 'grayscale');
		const at = (row: number, frame: number) =>
			Array.from(pixels.slice((row * 3 + frame) * 4, (row * 3 + frame) * 4 + 3));
		expect(at(1, 0)).toEqual(colour(0, 'grayscale'));
		expect(at(0, 2)).toEqual(colour(1, 'grayscale'));
	});

	it('refuses a payload whose byte count disagrees with its shape and shows the fallback with a reason', () => {
		const tensor = { ...fixture(), shape: [1, 1, 128, 51] };
		expect(() => M.decodeValues(tensor)).toThrow(/needs 26112/);
		const body = html({ tensor, fallback: FALLBACK });
		expect(body).toContain('data-state="fallback"');
		expect(body).toContain(FALLBACK.src);
		expect(body).toContain('live-fallback-line');
		expect(body).toContain('tensor holds 25600 bytes; shape [1, 1, 128, 51] needs 26112');
	});

	it('shows the committed figure and the visible reason when there is no live tensor', () => {
		const body = html({ tensor: null, fallback: FALLBACK, reason: 'operator token absent; static figure' });
		expect(body).toContain('data-state="fallback"');
		expect(body).toContain('alt="fixture tensor"');
		expect(body).toMatch(/class="live-fallback-line[^"]*"[^>]*>operator token absent; static figure</);
	});

	it('keeps the previous tensor, greyed, while a request is in flight', () => {
		const body = html({ tensor: fixture(), pending: true });
		expect(body).toContain('data-state="pending"');
		expect(body).toContain('aria-busy="true"');
		expect(body).toContain('xoxd-r2tv-stale');
		expect(body).toContain('[1, 1, 128, 50]');
	});

	it('binds no keys and has no save path, so Ctrl/⌘+S and Reveal keys pass through', () => {
		expect(SOURCE).not.toMatch(/keydown|keyup|keypress|tabindex|onSave|createRevision|svelte:window|svelte:document/);
		expect(html({ tensor: fixture() })).not.toMatch(/tabindex|<button/);
	});
});
