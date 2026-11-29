/** Periodic Hann, 0.5 - 0.5 cos(2 pi i / n): np.hanning(n + 1)[:-1], LiveLab::Signal.window. */
export function hannPeriodic(length) {
    const out = new Float64Array(length);
    for (let index = 0; index < length; index += 1)
        out[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / length);
    return out;
}
/** Kahan-Babuska compensated sum, the algorithm Ruby's Array#sum uses for Floats. */
export function compensatedSum(window) {
    // Mirrored so sum(window)^2, the power scale, is the same double Ruby divides by.
    let sum = 0;
    let compensation = 0;
    for (let index = 0; index < window.length; index += 1) {
        const value = window[index];
        const t = sum + value;
        if (Math.abs(sum) >= Math.abs(value))
            compensation += sum - t + value;
        else
            compensation += value - t + sum;
        sum = t;
    }
    return sum + compensation;
}
/** sum(window), compensated as Ruby sums it. */
export const windowSum = compensatedSum;
