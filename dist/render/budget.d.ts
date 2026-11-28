/**
 * Frame-time budget. The renderers feed it one cost per painted frame (see `PaintCost`:
 * the paint's CPU time, or with rAF timestamps the larger of that and how late the next
 * animation frame came) and it keeps an exponential average; a sustained average over
 * budget steps the backing store down (1 → 0.75 → 0.5) and a long stretch well under
 * budget steps it back up. Hysteresis keeps it from oscillating, and nothing here
 * allocates.
 */
export declare const BUDGET_SCALES: readonly number[];
export interface BudgetOptions {
    /** Average ms a frame may cost (default 4: a quarter of a 60 Hz frame). */
    budgetMs?: number;
    /** Consecutive over-budget draws before stepping down (default 30). */
    window?: number;
    /** Consecutive draws under half the budget before stepping back up (default 240). */
    recover?: number;
    scales?: readonly number[];
}
export declare class FrameBudget {
    #private;
    readonly budgetMs: number;
    readonly scales: readonly number[];
    constructor(options?: BudgetOptions);
    get averageMs(): number;
    get scale(): number;
    /** Record one frame's cost; true when the scale changed (the caller resizes its backing store). */
    record(ms: number): boolean;
    reset(): void;
}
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
export declare class PaintCost {
    #private;
    constructor(budget: FrameBudget);
    /** The 8th-fastest of the recent frame intervals, in ms (Infinity until there are 8). */
    get refreshMs(): number;
    /**
     * At the top of a per-frame `draw()`, before painting: settle the previous paint's cost
     * into the budget. `at` is this draw's frame time; `stamped` says it is the rAF
     * timestamp the host passed (else lateness is not measured). True when the scale
     * changed, so the caller resizes before it paints.
     */
    settle(at: number, stamped?: boolean): boolean;
    /**
     * A per-frame paint ran from `start` to `end` (ms on the renderer's clock). `at` is its
     * frame time as passed to `settle`, and `stamped` says it is a rAF timestamp.
     */
    painted(start: number, end: number, at?: number, stamped?: boolean): void;
    /** Forget an unsettled paint (a static frame, a clear, a lost context). */
    cancel(): void;
}
