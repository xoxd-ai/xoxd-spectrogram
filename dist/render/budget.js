/**
 * Frame-time budget. The renderers feed it one cost per painted frame (see `PaintCost`:
 * the paint's CPU time, or with rAF timestamps the larger of that and how late the next
 * animation frame came) and it keeps an exponential average; a sustained average over
 * budget steps the backing store down (1 → 0.75 → 0.5) and a long stretch well under
 * budget steps it back up. Hysteresis keeps it from oscillating, and nothing here
 * allocates.
 */
export const BUDGET_SCALES = Object.freeze([1, 0.75, 0.5]);
export class FrameBudget {
    budgetMs;
    scales;
    #window;
    #recover;
    #average = 0;
    #samples = 0;
    #over = 0;
    #under = 0;
    #index = 0;
    constructor(options = {}) {
        this.budgetMs = options.budgetMs && options.budgetMs > 0 ? options.budgetMs : 4;
        this.scales = options.scales?.length ? options.scales : BUDGET_SCALES;
        this.#window = Math.max(1, options.window ?? 30);
        this.#recover = Math.max(1, options.recover ?? 240);
    }
    get averageMs() {
        return this.#average;
    }
    get scale() {
        return this.scales[this.#index];
    }
    /** Record one frame's cost; true when the scale changed (the caller resizes its backing store). */
    record(ms) {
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
        }
        else if (this.#average < this.budgetMs / 2) {
            this.#over = 0;
            this.#under += 1;
            if (this.#under >= this.#recover && this.#index > 0) {
                this.#index -= 1;
                this.#under = 0;
                return true;
            }
        }
        else {
            this.#over = 0;
            this.#under = 0;
        }
        return false;
    }
    reset() {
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
 * An interval past this multiple of the refresh estimate is a gap (a throttled or hidden
 * tab, a stalled main thread), not a late frame: it is remembered but never counted.
 */
const GAP_FACTOR = 4;
/**
 * In-window intervals the refresh estimate looks back over. Longer than the budget's
 * default step-down window (30), so lateness against a known refresh still steps the
 * store down; short enough (2 to 4 s) that a lasting rate change is learnt as the new
 * refresh rather than read as permanent lateness. Also the least number of in-window
 * frames between two budget resets.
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
 * Start-up: the first WARMUP in-window intervals are not remembered (the first animation
 * frames after a page load or mount come in an irregular burst), and lateness stays off
 * until the ring then holds WARMUP intervals, so a start-up burst cannot set the estimate.
 */
const WARMUP = 30;
/**
 * What a painted frame cost, for the budget. GPU work (WebGL2 draws, and Chromium's
 * deferred Canvas2D rasterisation) runs after `draw()` returns, so the CPU time of the
 * paint alone misses a fill-rate-bound device. Frame lateness is measured only when the
 * host passes the `requestAnimationFrame` timestamp to `draw(time)`: the interval between
 * two timestamped paints is then the frame interval, and a GPU that cannot keep up shows
 * as late frames. Without the timestamp the cost is the paint's CPU time alone and a
 * GPU-bound device is not detected: the clock at the start of `draw()` moves with
 * whatever else ran in the frame, so it cannot tell a late frame from a late start.
 *
 * With timestamps, the cost recorded is the larger of the paint's CPU time and the
 * lateness: the interval minus the refresh estimate, counted only once the interval
 * passes 1.5 times that (so scheduling jitter does not count) and not past 4 times it (a
 * throttled or hidden tab, read as a gap). The refresh estimate is the 8th-fastest of the
 * last 120 in-window intervals, after a 30-interval warm-up, and lateness waits until the
 * ring holds 30. It follows a lasting rate change (a 30 fps power-saving cap, a
 * variable-refresh display dropping from 120 to 60 Hz): when, with the store stepped
 * down, the estimate rises past 1.5 times the estimate in force at the first step-down,
 * that lateness is known to have been the new rate, so the budget is reset and the store
 * returns to full size at once, about 120 frames (2 to 4 s) into the change. At most one
 * reset happens per 120 in-window frames. The cost of that: a device still fill-rate
 * bound after it has stepped down comes to read as a slower display once its slow frames
 * fill the window (it then returns to full size at most once per 120 frames), and so
 * does a device that is fill-rate bound at a steady rate from its very first frame with
 * fewer than 8 faster frames in any 120. Lateness from other main-thread work on the
 * page counts too. Nothing here allocates per frame.
 */
export class PaintCost {
    #budget;
    /** A paint is waiting to be settled. */
    #pending = false;
    /** That paint was stamped with a rAF timestamp (and #paintedAt is one). */
    #stamped = false;
    #paintedAt = 0;
    #cpu = 0;
    #refresh = Infinity;
    #intervals = new Float64Array(REFRESH_WINDOW);
    /** Scratch for the rank: a sorted copy of the ring, unfilled slots as Infinity. */
    #sorted = new Float64Array(REFRESH_WINDOW);
    #next = 0;
    #filled = 0;
    /** In-window intervals seen, warm-up included. */
    #seen = 0;
    /** In-window intervals since the last budget reset (starts open). */
    #sinceReset = REFRESH_WINDOW;
    /** The refresh estimate when the store first stepped down from full size (else NaN). */
    #baseline = Number.NaN;
    constructor(budget) {
        this.#budget = budget;
    }
    /** The 8th-fastest of the recent frame intervals, in ms (Infinity until there are 8). */
    get refreshMs() {
        return this.#refresh;
    }
    /**
     * At the top of a per-frame `draw()`, before painting: settle the previous paint's cost
     * into the budget. `at` is this draw's frame time; `stamped` says it is the rAF
     * timestamp the host passed (else lateness is not measured). True when the scale
     * changed, so the caller resizes before it paints.
     */
    settle(at, stamped = false) {
        if (!this.#pending)
            return false;
        this.#pending = false;
        const budget = this.#budget;
        const full = budget.scales[0];
        const scale = budget.scale;
        let late = 0;
        let rebased = false;
        const interval = at - this.#paintedAt;
        if (stamped && this.#stamped && interval >= MIN_FRAME_MS && interval <= MAX_FRAME_MS) {
            this.#seen += 1;
            if (this.#seen > WARMUP) {
                this.#refresh = this.#remember(interval);
                if (this.#sinceReset < REFRESH_WINDOW)
                    this.#sinceReset += 1;
                if (scale !== full &&
                    this.#refresh > this.#baseline * LATE_FACTOR &&
                    this.#sinceReset >= REFRESH_WINDOW) {
                    // A lasting rate change has been learnt: the step-downs since the baseline
                    // were the new rate read as lateness, so start the budget over at full size.
                    budget.reset();
                    this.#baseline = Number.NaN;
                    this.#sinceReset = 0;
                    rebased = true;
                }
                else if (this.#filled >= WARMUP &&
                    interval > this.#refresh * LATE_FACTOR &&
                    interval <= this.#refresh * GAP_FACTOR) {
                    late = interval - this.#refresh;
                }
            }
        }
        const stepped = budget.record(Math.max(this.#cpu, late));
        if (budget.scale === full)
            this.#baseline = Number.NaN;
        else if (scale === full)
            this.#baseline = this.#refresh;
        return stepped || rebased;
    }
    /** Add an interval to the ring; the REFRESH_RANK-th fastest interval it now holds. */
    #remember(interval) {
        const intervals = this.#intervals;
        const sorted = this.#sorted;
        intervals[this.#next] = interval;
        this.#next = (this.#next + 1) % REFRESH_WINDOW;
        if (this.#filled < REFRESH_WINDOW)
            this.#filled += 1;
        // The ring fills from index 0, so the slots at and past #filled are unfilled.
        for (let index = 0; index < REFRESH_WINDOW; index += 1)
            sorted[index] = index < this.#filled ? intervals[index] : Infinity;
        sorted.sort(); // numeric and in place for a typed array with no comparator
        return sorted[REFRESH_RANK - 1];
    }
    /**
     * A per-frame paint ran from `start` to `end` (ms on the renderer's clock). `at` is its
     * frame time as passed to `settle`, and `stamped` says it is a rAF timestamp.
     */
    painted(start, end, at = start, stamped = false) {
        this.#pending = true;
        this.#stamped = stamped;
        this.#paintedAt = at;
        this.#cpu = end - start;
    }
    /** Forget an unsettled paint (a static frame, a clear, a lost context). */
    cancel() {
        this.#pending = false;
    }
}
