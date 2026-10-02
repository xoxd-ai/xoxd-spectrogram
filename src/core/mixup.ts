/**
 * Mixup and background mixup over frame-major mel-power matrices, and the portable
 * SplitMix64 stream, mirroring LiveLab::Signal::Mixup (signal/mixup.rb) draw for draw.
 */
const MASK64 = (1n << 64n) - 1n;

/** SplitMix64 (Steele, Lea and Flood 2014); #uniform is in [0, 1) with 53 bits. */
export class SplitMix64 {
	state: bigint;

	constructor(seed: bigint | number) {
		this.state = BigInt(seed) & MASK64;
	}

	nextU64(): bigint {
		this.state = (this.state + 0x9e3779b97f4a7c15n) & MASK64;
		let z = this.state;
		z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
		z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
		return z ^ (z >> 31n);
	}

	uniform(): number {
		return Number(this.nextU64() >> 11n) * (1 / 2 ** 53);
	}

	uniformRange(low: number, high: number): number {
		return low + (high - low) * this.uniform();
	}

	below(count: number): number {
		return Math.min(Math.max(Math.floor(this.uniform() * count), 0), count - 1);
	}

	/** Beta(a, a) for integer a: the a-th smallest of 2a - 1 uniforms. */
	betaInteger(alpha: number): number {
		if (!(Number.isInteger(alpha) && alpha >= 1)) throw new RangeError('integer alpha >= 1 required');
		const draws = Array.from({ length: 2 * alpha - 1 }, () => this.uniform());
		draws.sort((x, y) => x - y);
		return draws[alpha - 1];
	}

	/** Fisher-Yates. */
	permutation(count: number): number[] {
		const order = Array.from({ length: count }, (_, index) => index);
		for (let index = count - 1; index >= 1; index -= 1) {
			const other = this.below(index + 1);
			[order[index], order[other]] = [order[other], order[index]];
		}
		return order;
	}
}

export const STREAM_SALTS = { order: 0x0f0fn, mixup: 0x1d1dn, background: 0x2b2bn, masks: 0x3c3cn } as const;
export type StreamPurpose = keyof typeof STREAM_SALTS;

/** Independent stream per purpose (Mixup.stream). */
export function stream(seed: bigint | number, purpose: StreamPurpose): SplitMix64 {
	return new SplitMix64((BigInt(seed) * 0x100000001b3n + STREAM_SALTS[purpose]) & MASK64);
}

export type Matrix = ArrayLike<ArrayLike<number>>;

/** Elementwise w a + (1 - w) b (Mixup.blend). */
export function blend(a: Matrix, b: Matrix, weight: number): Float64Array[] {
	if (a.length !== b.length || a[0]?.length !== b[0]?.length) throw new RangeError('shape mismatch');
	const rest = 1 - weight;
	return Array.from({ length: a.length }, (_, t) => {
		const row = a[t];
		const other = b[t];
		return Float64Array.from({ length: row.length }, (_, f) => weight * row[f] + rest * other[f]);
	});
}

/** [mixed, labels]: the foreground's labels, unchanged; the background's are discarded. */
export function backgroundMix(foreground: Matrix, background: Matrix, weight: number, labels: readonly number[]) {
	return { mixed: blend(foreground, background, weight), labels: [...labels] };
}

/** Clipped sum, the multi-label union (Mixup.union_labels). */
export const unionLabels = (a: readonly number[], b: readonly number[]) =>
	a.map((x, index) => Math.min(x + b[index], 1));

/** lam ~ Beta(alpha, alpha), kept on the dominant side. */
export function mixupWeight(source: SplitMix64, alpha: number): number {
	const lam = source.betaInteger(alpha);
	return Math.max(lam, 1 - lam);
}

/** w ~ Uniform(1 - param, 1). */
export const backgroundWeight = (source: SplitMix64, param: number) => source.uniformRange(1 - param, 1);

/** Textbook lambda-weighted soft targets: shown on stage as "not the recipe". */
export const softTargets = (a: readonly number[], b: readonly number[], lambda: number) =>
	a.map((x, index) => lambda * x + (1 - lambda) * b[index]);
