/**
 * Frame-time budget. The renderers feed it one cost per painted frame (see `PaintCost`:
 * the paint's CPU time or how late the next animation frame came, whichever is larger)
 * and it keeps an exponential average; a sustained average over budget steps the backing
 * store down (1 → 0.75 → 0.5) and a long stretch well under budget steps it back up.
 * Hysteresis keeps it from oscillating, and nothing here allocates.
 */
export const BUDGET_SCALES: readonly number[] = Object.freeze([1, 0.75, 0.5]);

export interface BudgetOptions {
	/** Average ms a frame may cost (default 4: a quarter of a 60 Hz frame). */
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

	/** Record one frame's cost; true when the scale changed (the caller resizes its backing store). */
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

/** Intervals outside this window are not frame-to-frame (a burst, a pause, a hidden tab). */
const MIN_FRAME_MS = 4;
const MAX_FRAME_MS = 250;
/** A frame counts as late once its interval passes this multiple of the refresh estimate. */
const LATE_FACTOR = 1.5;
/**
 * In-window intervals the refresh estimate looks back over. Longer than the budget's
 * default step-down window (30), so lateness against a known refresh still steps the
 * store down; short enough (2 to 4 s) that a lasting rate change is learnt as the new
 * refresh rather than read as permanent lateness.
 */
const REFRESH_WINDOW = 120;
/**
 * The refresh estimate is this rank (1 = fastest) among the remembered intervals. A
 * draw that starts late also makes the next interval short; with the plain minimum one
 * such short interval would stand as the refresh for a whole window and make every
 * on-time frame after it read as late. The 8th-fastest ignores up to 7 of them.
 */
const REFRESH_RANK = 8;

/**
 * What a painted frame cost, for the budget. GPU work (WebGL2 draws, and Chromium's
 * deferred Canvas2D rasterisation) runs after `draw()` returns, so the CPU time of the
 * paint alone misses a fill-rate-bound device. The renderer is drawn once per animation
 * frame, so the interval from one painted draw to the next draw is the frame interval,
 * and a GPU that cannot keep up shows as late frames. Each draw is stamped with the
 * `requestAnimationFrame` timestamp when the host passes it to `draw(time)`, else with
 * the clock at the start of `draw()`. The cost recorded is the larger of the paint's CPU
 * time and the lateness: the interval minus the refresh estimate, counted only once the
 * interval passes 1.5 times that, so scheduling jitter does not count. The refresh
 * estimate is the 8th-fastest of the last 120 in-window intervals: a few short
 * intervals (a draw that started late, then one on time) do not move it, and it follows
 * a lasting rate change (a 30 fps power-saving cap, a variable-refresh display dropping
 * from 120 to 60 Hz). When the estimate rises past 1.5 times its previous value, the
 * lateness that stepped the store down during the change is known to have been the new
 * rate, so the budget is reset and the store returns to full size at once, about 120
 * frames (2 to 4 s) into the change. The cost of that: a device still fill-rate bound
 * after it has stepped down also comes to read as a slower display once its slow frames
 * fill the window, and so does a device that is fill-rate bound at a steady rate from
 * its very first frame. Lateness from other main-thread work on the page counts too.
 * Nothing here allocates per frame.
 */
export class PaintCost {
	readonly #budget: FrameBudget;
	#paintedAt = -1;
	#cpu = 0;
	#refresh = Infinity;
	readonly #intervals = new Float64Array(REFRESH_WINDOW);
	/** Scratch for the rank: a sorted copy of the ring, unfilled slots as Infinity. */
	readonly #sorted = new Float64Array(REFRESH_WINDOW);
	#next = 0;
	#filled = 0;

	constructor(budget: FrameBudget) {
		this.#budget = budget;
	}

	/** The 8th-fastest of the recent frame intervals, in ms (Infinity until there are 8). */
	get refreshMs(): number {
		return this.#refresh;
	}

	/**
	 * At the top of a per-frame `draw()`, before painting: settle the previous paint's cost
	 * into the budget. `at` is this draw's frame time (the rAF timestamp, or the clock).
	 * True when the scale changed, so the caller resizes before it paints.
	 */
	settle(at: number): boolean {
		if (this.#paintedAt < 0) return false;
		const interval = at - this.#paintedAt;
		this.#paintedAt = -1;
		let late = 0;
		let rebased = false;
		if (interval >= MIN_FRAME_MS && interval <= MAX_FRAME_MS) {
			const previous = this.#refresh;
			this.#refresh = this.#remember(interval);
			if (this.#refresh > previous * LATE_FACTOR) {
				// A lasting rate change has just been learnt: the step-downs on the way here
				// were the new rate read as lateness, so start the budget over at full size.
				const scale = this.#budget.scale;
				this.#budget.reset();
				rebased = this.#budget.scale !== scale;
			}
			if (interval > this.#refresh * LATE_FACTOR) late = interval - this.#refresh;
		}
		const stepped = this.#budget.record(Math.max(this.#cpu, late));
		return stepped || rebased;
	}

	/** Add an interval to the ring; the REFRESH_RANK-th fastest interval it now holds. */
	#remember(interval: number): number {
		const intervals = this.#intervals;
		const sorted = this.#sorted;
		intervals[this.#next] = interval;
		this.#next = (this.#next + 1) % REFRESH_WINDOW;
		if (this.#filled < REFRESH_WINDOW) this.#filled += 1;
		// The ring fills from index 0, so the slots at and past #filled are unfilled.
		for (let index = 0; index < REFRESH_WINDOW; index += 1)
			sorted[index] = index < this.#filled ? intervals[index] : Infinity;
		sorted.sort(); // numeric and in place for a typed array with no comparator
		return sorted[REFRESH_RANK - 1];
	}

	/**
	 * A per-frame paint ran from `start` to `end` (ms on the renderer's clock); `at` is its
	 * frame time as passed to `settle` (default `start`).
	 */
	painted(start: number, end: number, at: number = start): void {
		this.#paintedAt = at;
		this.#cpu = end - start;
	}

	/** Forget an unsettled paint (a static frame, a clear, a lost context). */
	cancel(): void {
		this.#paintedAt = -1;
	}
}
