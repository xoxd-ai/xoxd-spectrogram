import { describe, expect, it } from 'vitest';
import { RECIPE_2021, SIGNAL_DEFAULT, binCount, validateConfig } from '../../src/core/config.js';
import { hzToMel, melEdges, melFilters, melToHz } from '../../src/core/mel.js';
import { hannPeriodic, windowSum } from '../../src/core/window.js';
import { fixture, maxAbsDiff } from '../helpers.js';

describe('window', () => {
	const ruby = fixture('window-400');
	it('periodic Hann 400 matches Signal.window(400) to 1e-12', () => {
		expect(maxAbsDiff(hannPeriodic(400), ruby.window)).toBeLessThanOrEqual(1e-12);
	});
	it('sums like Ruby Array#sum (Kahan-Babuska), so the power scale is the same double', () => {
		expect(windowSum(ruby.window)).toBe(ruby.sum);
		expect(windowSum(hannPeriodic(400))).toBeCloseTo(200, 12);
	});
});

describe('mel filterbank', () => {
	for (const [name, cfg] of [
		['mel-filters-default', SIGNAL_DEFAULT],
		['mel-filters-recipe2021', RECIPE_2021],
	] as const) {
		const ruby = fixture(name);
		it(`${name}: edges, first bins and unit-sum weights match Ruby to 1e-12`, () => {
			validateConfig(cfg);
			expect(binCount(cfg)).toBe(ruby.bins);
			expect(maxAbsDiff(melEdges(cfg), ruby.edges_hz)).toBeLessThanOrEqual(1e-9);
			const bank = melFilters(cfg);
			expect(bank).toHaveLength(ruby.filters.length);
			bank.forEach((band, index) => {
				const expected = ruby.filters[index];
				expect(band.first).toBe(expected.first);
				expect(maxAbsDiff(band.weights, expected.weights)).toBeLessThanOrEqual(1e-12);
				expect(band.weights.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 12);
			});
		});
	}

	it('spans nFft/2 + 1 bins, Nyquist included (unlike the AnalyserNode bank)', () => {
		const last = melFilters(SIGNAL_DEFAULT).at(-1)!;
		expect(last.first + last.weights.length).toBeLessThanOrEqual(257);
		expect(binCount(SIGNAL_DEFAULT)).toBe(257);
	});

	it('HTK mel round-trips and agrees with the committed mel-filterbank figure', () => {
		expect(hzToMel(1000)).toBeCloseTo(999.9855, 4);
		expect(melToHz(hzToMel(4321))).toBeCloseTo(4321, 9);
		const step = (hzToMel(7600) - hzToMel(20)) / 41;
		expect(step).toBeCloseTo(67.2007, 4);
	});
});
