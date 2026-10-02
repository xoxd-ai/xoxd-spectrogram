import { describe, expect, it } from 'vitest';
import { PCEN_DEFAULT, SIGNAL_DEFAULT, type PcenParams } from '../../src/core/config.js';
import { applyMel } from '../../src/core/mel.js';
import {
	SplitMix64,
	backgroundMix,
	backgroundWeight,
	blend,
	mixupWeight,
	stream,
	unionLabels,
} from '../../src/core/mixup.js';
import { PcenState, pcen, pcenSmoothing } from '../../src/core/pcen.js';
import { powerFrames } from '../../src/core/stft.js';
import { fixture, maxAbsDiff, maxRelDiff, reference } from '../helpers.js';

const toParams = (p: Record<string, number>): PcenParams => ({
	timeConstant: p.time_constant,
	gain: p.gain,
	bias: p.bias,
	power: p.power,
	eps: p.eps,
	inputScale: p.input_scale,
});

describe('PCEN', () => {
	const ruby = fixture('pcen-reference16k');
	const melPower = applyMel(powerFrames(reference(), SIGNAL_DEFAULT), SIGNAL_DEFAULT);

	const names: string[] = ruby.sets.map((set: { name: string }) => set.name);
	it.each(names)('%s parameters: Pcen.apply within 1e-9 relative', (name: string) => {
		const set = ruby.sets.find((candidate: { name: string }) => candidate.name === name);
		const params = toParams(set.params);
		expect(pcenSmoothing(SIGNAL_DEFAULT, params)).toBeCloseTo(set.params.smoothing, 15);
		const ours = pcen(melPower, SIGNAL_DEFAULT, params);
		expect(ours).toHaveLength(set.pcen.length);
		// PCEN ends in x^r - bias^r: near silence that subtraction cancels, so error is relative to bias^r.
		const offset = params.bias ** params.power;
		let worst = 0;
		ours.forEach((row, frame) => (worst = Math.max(worst, maxRelDiff(row, set.pcen[frame], offset))));
		expect(worst).toBeLessThanOrEqual(1e-9);
	});

	it('librosa defaults; s = 0.024689453 (pcen-step figure)', () => {
		expect(PCEN_DEFAULT).toEqual(toParams(ruby.sets[0].params));
		expect(pcenSmoothing(SIGNAL_DEFAULT, PCEN_DEFAULT)).toBeCloseTo(0.024689453, 9);
	});

	it('the streaming state gives the same rows as the batch form', () => {
		const state = new PcenState(SIGNAL_DEFAULT, PCEN_DEFAULT);
		const batch = pcen(melPower, SIGNAL_DEFAULT, PCEN_DEFAULT);
		melPower.forEach((row, frame) => expect(maxAbsDiff(state.step(row), batch[frame])).toBe(0));
	});

	it('reproduces the pcen-step marks on the synthetic one-band burst', () => {
		// 200 frames at 1e-6, frames 100-109 at 1e-4 (docs/research/pcen-step-2026-09-30.json).
		const rows = Array.from({ length: 200 }, (_, t) => [t >= 100 && t < 110 ? 1e-4 : 1e-6]);
		const out = pcen(rows, SIGNAL_DEFAULT, PCEN_DEFAULT).map((row) => row[0]);
		expect(out[99]).toBeCloseTo(0.365067, 6);
		expect(out[100]).toBeCloseTo(4.643546, 6);
		expect(out[109]).toBeCloseTo(1.309831, 6);
		expect(Math.min(...out.slice(110))).toBeCloseTo(0.019484, 6);
	});
});

describe('mixup', () => {
	const ruby = fixture('mixup');

	it('blend is w a + (1 - w) b, exactly as Ruby', () => {
		for (const { weight, mixed } of ruby.blends) {
			const ours = blend(ruby.a, ruby.b, weight);
			ours.forEach((row, t) => expect(maxRelDiff(row, mixed[t], 1e-300)).toBe(0));
		}
	});

	it('labels: union is the clipped sum; background keeps the foreground only', () => {
		expect(unionLabels(ruby.labels_a, ruby.labels_b)).toEqual(ruby.union_labels);
		expect(backgroundMix(ruby.a, ruby.b, 0.8, ruby.labels_a).labels).toEqual(ruby.background_labels);
	});

	it('SplitMix64 reproduces Ruby draw for draw (exact)', () => {
		// One stream: 16 raw draws, then the next 16 as uniforms.
		const raw = new SplitMix64(ruby.stream_seed);
		expect(Array.from({ length: 16 }, () => raw.nextU64().toString())).toEqual(ruby.stream_u64);
		expect(Array.from({ length: 16 }, () => raw.uniform())).toEqual(ruby.stream_uniform);
	});

	it('per-purpose streams, Beta(2,2) mixup weights, background weights and Fisher-Yates are exact', () => {
		expect(stream(ruby.purpose_seed, 'mixup').state.toString()).toBe(ruby.purpose_state.mixup);
		expect(stream(ruby.purpose_seed, 'background').state.toString()).toBe(ruby.purpose_state.background);
		const mix = stream(ruby.purpose_seed, 'mixup');
		expect(Array.from({ length: 8 }, () => mixupWeight(mix, 2))).toEqual(ruby.mixup_weights);
		const back = stream(ruby.purpose_seed, 'background');
		expect(Array.from({ length: 8 }, () => backgroundWeight(back, 0.4))).toEqual(ruby.background_weights);
		expect(new SplitMix64(ruby.permutation_seed).permutation(10)).toEqual(ruby.permutation_10);
	});
});
