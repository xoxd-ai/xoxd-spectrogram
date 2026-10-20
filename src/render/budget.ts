/**
 * Frame-time budget. The renderers time each draw's CPU cost and keep an exponential
 * average; a sustained average over budget steps the backing store down (1 → 0.75 → 0.5)
 * and a long stretch well under budget steps it back up. Hysteresis keeps it from
 * oscillating, and nothing here allocates.
 */
export const BUDGET_SCALES: readonly number[] = Object.freeze([1, 0.75, 0.5]);

export interface BudgetOptions {
	/** Average CPU ms a draw may cost (default 4: a quarter of a 60 Hz frame). */
	budgetMs?: number;
	/** Consecutive over-budget draws before stepping down (default 30). */
	window?: number;
	/** Consecutive draws under half the budget before stepping back up (default 240). */
	recover?: number;
	scales?: readonly number[];
}

export class FrameBudget {
	readonly budgetMs: number;
	readonly scales: readonly number[];
	readonly #window: number;
	readonly #recover: number;
	#average = 0;
	#samples = 0;
	#over = 0;
	#under = 0;
	#index = 0;

	constructor(options: BudgetOptions = {}) {
		this.budgetMs = options.budgetMs && options.budgetMs > 0 ? options.budgetMs : 4;
		this.scales = options.scales?.length ? options.scales : BUDGET_SCALES;
		this.#window = Math.max(1, options.window ?? 30);
		this.#recover = Math.max(1, options.recover ?? 240);
	}

	get averageMs(): number {
		return this.#average;
	}

	get scale(): number {
		return this.scales[this.#index];
	}

	/** Record one draw's cost; true when the scale changed (the caller resizes its backing store). */
	record(ms: number): boolean {
		const cost = ms > 0 && ms < Infinity ? ms : 0;
		this.#average = this.#samples === 0 ? cost : this.#average * 0.9 + cost * 0.1;
		this.#samples += 1;
		if (this.#average > this.budgetMs) {
			this.#under = 0;
			this.#over += 1;
			if (this.#over >= this.#window && this.#index < this.scales.length - 1) {
				this.#index += 1;
				this.#over = 0;
				return true;
			}
		} else if (this.#average < this.budgetMs / 2) {
			this.#over = 0;
			this.#under += 1;
			if (this.#under >= this.#recover && this.#index > 0) {
				this.#index -= 1;
				this.#under = 0;
				return true;
			}
		} else {
			this.#over = 0;
			this.#under = 0;
		}
		return false;
	}

	reset(): void {
		this.#average = 0;
		this.#samples = 0;
		this.#over = 0;
		this.#under = 0;
		this.#index = 0;
	}
}
