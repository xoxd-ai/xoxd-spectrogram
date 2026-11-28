/** Periodic Hann, 0.5 - 0.5 cos(2 pi i / n): np.hanning(n + 1)[:-1], LiveLab::Signal.window. */
export declare function hannPeriodic(length: number): Float64Array;
/** Kahan-Babuska compensated sum, the algorithm Ruby's Array#sum uses for Floats. */
export declare function compensatedSum(window: ArrayLike<number>): number;
/** sum(window), compensated as Ruby sums it. */
export declare const windowSum: typeof compensatedSum;
