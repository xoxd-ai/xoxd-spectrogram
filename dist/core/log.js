/** 10 log10(max(x, floor)) per value (Signal.decibels). */
export function decibels(rows, floor) {
    return rows.map((row) => Float64Array.from(row, (value) => 10 * Math.log10(value > floor ? value : floor)));
}
export const decibel = (value, floor) => 10 * Math.log10(value > floor ? value : floor);
