import { describe, expect, it } from 'vitest';
import { BUDGET_SCALES, FrameBudget } from '../../src/render/budget.js';
import { BandFeatures, MAX_BANDS, bandEdges } from '../../src/render/features.js';
import { backingSize, paletteCss, paletteTable } from '../../src/render/common.js';
import { lut } from '../../src/core/palette.js';
import { PCEN_DEFAULT, SIGNAL_DEFAULT } from '../../src/core/config.js';
import { createState, handle } from '../../src/worker/handle.js';
import type { FramesResult } from '../../src/worker/protocol.js';

describe('band features (1.1.0)', () => {
	it('groups bins into contiguous, non-empty bands', () => {
		expect([...bandEdges(8, 4)]).toEqual([0, 2, 4, 6, 8]);
		expect([...bandEdges(5, 2)]).toEqual([0, 3, 5]);
		expect([...bandEdges(3, 10)]).toEqual([0, 1, 2, 3]);
		const edges = bandEdges(128, 64);
		for (let band = 0; band < 64; band += 1) expect(edges[band + 1]).toBeGreaterThan(edges[band]);
		expect(new BandFeatures(200).bands).toBe(MAX_BANDS);
		expect(new BandFeatures(40, 0).bands).toBe(1);
		expect(() => new BandFeatures(0)).toThrow(RangeError);
	});

	it('normalises against a decaying ceiling and smooths with attack and release', () => {
		const features = new BandFeatures(2, 2, { minCeiling: 1, decay: 0.5, attack: 1, release: 1 });
		features.update([0.5, 2]);
		expect(features.ceiling).toBe(2);
		expect([...features.levels]).toEqual([0.25, 1]);
		features.update([0, 0]);
		expect(features.ceiling).toBe(1);
		expect([...features.levels]).toEqual([0, 0]);
		features.update([-1, Number.NaN]);
		expect([...features.levels]).toEqual([0, 0]);
	});

	it('flux is zero for a stationary spectrum and rises on an onset', () => {
		const features = new BandFeatures(4, 4, { attack: 1, release: 1 });
		for (let frame = 0; frame < 5; frame += 1) features.update([0.3, 0.3, 0.3, 0.3]);
		expect(features.flux).toBe(0);
		features.update([0.3, 2, 2, 0.3]);
		expect(features.flux).toBeGreaterThan(0.9);
		features.update([0.3, 2, 2, 0.3]);
		expect(features.flux).toBe(0);
		// A fall is not an onset (half-wave rectified).
		features.update([0, 0, 0, 0]);
		expect(features.flux).toBe(0);
	});

	it('holds peaks and lets them fall slowly', () => {
		const features = new BandFeatures(1, 1, { minCeiling: 1, attack: 1, release: 1, peakFall: 0.25 });
		features.update([1]);
		features.update([0]);
		expect(features.levels[0]).toBe(0);
		expect(features.peaks[0]).toBe(0.75);
		features.update([0]);
		features.update([0]);
		features.update([0]);
		expect(features.peaks[0]).toBe(0);
	});

	it('updates in place: the band arrays keep their identity across frames', () => {
		const features = new BandFeatures(40);
		const { levels, peaks } = features;
		const frame = new Float64Array(40).fill(0.5);
		for (let index = 0; index < 100; index += 1) features.update(frame);
		expect(features.levels).toBe(levels);
		expect(features.peaks).toBe(peaks);
		expect(features.frames).toBe(100);
	});

	it('rest() is a flat pose and reset() returns to silence', () => {
		const features = new BandFeatures(8, 4);
		features.rest(0.2);
		expect([...features.levels]).toEqual([0.2, 0.2, 0.2, 0.2].map(Math.fround));
		expect(features.energy).toBe(0.2);
		features.update([1, 1, 1, 1, 1, 1, 1, 1]);
		features.reset();
		expect(features.energy).toBe(0);
		expect(features.frames).toBe(0);
		expect([...features.peaks]).toEqual([0, 0, 0, 0]);
	});

	it("reads the worker's PCEN frames: an onset after silence lights flux", () => {
		const state = createState(SIGNAL_DEFAULT, PCEN_DEFAULT);
		const onset = SIGNAL_DEFAULT.hop * 6;
		const samples = Float32Array.from({ length: SIGNAL_DEFAULT.hop * 12 + SIGNAL_DEFAULT.frameLength }, (_, i) =>
			i < onset ? 0 : 0.5 * Math.sin((2 * Math.PI * 1000 * i) / SIGNAL_DEFAULT.sampleRate),
		);
		const reply = handle({ id: 1, type: 'frames', payload: { samples, withPcen: true } }, state);
		const frames = (reply.data as FramesResult).pcen!;
		const features = new BandFeatures(SIGNAL_DEFAULT.nMels);
		const flux: number[] = [];
		for (const frame of frames) {
			features.update(frame);
			flux.push(features.flux);
		}
		expect(Math.max(...flux.slice(0, 3))).toBe(0);
		expect(Math.max(...flux)).toBeGreaterThan(0.5);
		expect(features.energy).toBeGreaterThan(0);
	});
});

describe('frame-time budget (1.1.0)', () => {
	it('steps the scale down after a sustained overrun and back up after a long calm', () => {
		const budget = new FrameBudget({ budgetMs: 4, window: 3, recover: 5 });
		expect(budget.scale).toBe(1);
		const changes: number[] = [];
		for (let draw = 0; draw < 3; draw += 1) if (budget.record(10)) changes.push(budget.scale);
		expect(changes).toEqual([0.75]);
		for (let draw = 0; draw < 3; draw += 1) budget.record(10);
		expect(budget.scale).toBe(0.5);
		for (let draw = 0; draw < 10; draw += 1) budget.record(10);
		expect(budget.scale).toBe(BUDGET_SCALES.at(-1));
		// The average has to fall under half the budget, then stay there.
		let draws = 0;
		while (budget.scale === 0.5 && draws < 200) {
			budget.record(0.1);
			draws += 1;
		}
		expect(budget.scale).toBe(0.75);
		expect(draws).toBeGreaterThan(5);
		budget.reset();
		expect(budget.scale).toBe(1);
		expect(budget.averageMs).toBe(0);
	});

	it('ignores non-finite costs', () => {
		const budget = new FrameBudget({ window: 1 });
		expect(budget.record(Number.NaN)).toBe(false);
		expect(budget.record(Infinity)).toBe(false);
		expect(budget.averageMs).toBe(0);
	});
});

describe('renderer helpers (1.1.0)', () => {
	it('sizes the backing store for DPR (capped) and the budget scale', () => {
		expect(backingSize(300, 100, 1)).toEqual({ width: 300, height: 100, ratio: 1 });
		expect(backingSize(300, 100, 2)).toEqual({ width: 600, height: 200, ratio: 2 });
		expect(backingSize(300, 100, 3).ratio).toBe(2);
		expect(backingSize(300, 100, 3, 3)).toMatchObject({ width: 900, ratio: 3 });
		expect(backingSize(300, 100, 2, 2, 0.5)).toMatchObject({ width: 300, height: 100 });
		expect(backingSize(0, Number.NaN, Number.NaN)).toEqual({ width: 1, height: 1, ratio: 1 });
	});

	it('builds palette tables from names or host tables, and CSS strings from them', () => {
		expect([...paletteTable('ember')]).toEqual([...lut('ember')]);
		expect(paletteTable().slice(0, 4)).toEqual(Uint8Array.from([7, 5, 10, 255]));
		const host = new Uint8Array(1024).fill(9);
		const table = paletteTable(host);
		expect(table).not.toBe(host);
		expect(() => paletteTable(new Uint8Array(12))).toThrow(RangeError);
		const css = paletteCss(paletteTable('grayscale'));
		expect(css).toHaveLength(256);
		expect(css[0]).toBe('rgb(12 12 12)');
	});
});
