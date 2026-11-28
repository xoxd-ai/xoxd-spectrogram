/** SplitMix64 (Steele, Lea and Flood 2014); #uniform is in [0, 1) with 53 bits. */
export declare class SplitMix64 {
    state: bigint;
    constructor(seed: bigint | number);
    nextU64(): bigint;
    uniform(): number;
    uniformRange(low: number, high: number): number;
    below(count: number): number;
    /** Beta(a, a) for integer a: the a-th smallest of 2a - 1 uniforms. */
    betaInteger(alpha: number): number;
    /** Fisher-Yates. */
    permutation(count: number): number[];
}
export declare const STREAM_SALTS: {
    readonly order: 3855n;
    readonly mixup: 7453n;
    readonly background: 11051n;
    readonly masks: 15420n;
};
export type StreamPurpose = keyof typeof STREAM_SALTS;
/** Independent stream per purpose (Mixup.stream). */
export declare function stream(seed: bigint | number, purpose: StreamPurpose): SplitMix64;
export type Matrix = ArrayLike<ArrayLike<number>>;
/** Elementwise w a + (1 - w) b (Mixup.blend). */
export declare function blend(a: Matrix, b: Matrix, weight: number): Float64Array[];
/** [mixed, labels]: the foreground's labels, unchanged; the background's are discarded. */
export declare function backgroundMix(foreground: Matrix, background: Matrix, weight: number, labels: readonly number[]): {
    mixed: Float64Array<ArrayBufferLike>[];
    labels: number[];
};
/** Clipped sum, the multi-label union (Mixup.union_labels). */
export declare const unionLabels: (a: readonly number[], b: readonly number[]) => number[];
/** lam ~ Beta(alpha, alpha), kept on the dominant side. */
export declare function mixupWeight(source: SplitMix64, alpha: number): number;
/** w ~ Uniform(1 - param, 1). */
export declare const backgroundWeight: (source: SplitMix64, param: number) => number;
/** Textbook lambda-weighted soft targets: shown on stage as "not the recipe". */
export declare const softTargets: (a: readonly number[], b: readonly number[], lambda: number) => number[];
