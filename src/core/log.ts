/** 10 log10(max(x, floor)) per value (Signal.decibels). */
export function decibels(rows: ArrayLike<number>[], floor: number): Float64Array[] {
	return rows.map((row) =>
		Float64Array.from(row as ArrayLike<number>, (value) => 10 * Math.log10(value > floor ? value : floor)),
	);
}

export const decibel = (value: number, floor: number) => 10 * Math.log10(value > floor ? value : floor);
