import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pcm16Wav } from '../src/core/wav.js';

/** A committed Ruby fixture (scripts/ruby-fixtures.rb), parsed. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fixture<T = any>(name: string): T {
	return JSON.parse(readFileSync(new URL(`./fixtures/ruby/${name}.json`, import.meta.url), 'utf8')) as T;
}

/** Largest |a - b|. */
export function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
	if (a.length !== b.length) throw new Error(`length ${a.length} != ${b.length}`);
	let worst = 0;
	for (let index = 0; index < a.length; index += 1) worst = Math.max(worst, Math.abs(a[index] - b[index]));
	return worst;
}

/** Largest |a - b| / max(|b|, tiny), with `tiny` guarding values at or below the floor. */
export function maxRelDiff(a: ArrayLike<number>, b: ArrayLike<number>, tiny = 1e-300): number {
	if (a.length !== b.length) throw new Error(`length ${a.length} != ${b.length}`);
	let worst = 0;
	for (let index = 0; index < a.length; index += 1)
		worst = Math.max(worst, Math.abs(a[index] - b[index]) / Math.max(Math.abs(b[index]), tiny));
	return worst;
}

/** public/signal/reference-16000.wav (byte copy), checked against the SHA-256 the fixtures record. */
export function reference(): Float64Array {
	const bytes = readFileSync(new URL('./fixtures/reference-16000.wav', import.meta.url));
	const expected = fixture('power-frames-reference16k').input.sha256;
	const actual = createHash('sha256').update(bytes).digest('hex');
	if (actual !== expected) throw new Error(`reference-16000.wav sha256 ${actual} != ${expected}`);
	const samples = pcm16Wav(new Uint8Array(bytes), 16_000);
	if (!samples) throw new Error('reference-16000.wav is not mono PCM16 at 16 kHz');
	return samples;
}
