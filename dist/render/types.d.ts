import type { PaletteName } from '../core/palette.js';
/**
 * The renderer seam (1.1.0). A consumer's loop pushes PCEN (or mel) frames and calls
 * `draw` once on every animation frame while animating (not only on frames where new
 * data arrived), and stops calling it when paused; the renderer owns the canvas backing
 * store.
 * Structurally the same as the seam roachbait.band's player codes against (RB-028), so
 * a renderer from this module drops in without an adapter.
 */
export interface SpectrumRenderer {
    readonly kind: RendererKind | (string & {});
    /** Size the backing store for a CSS box at a device pixel ratio. */
    resize(cssWidth: number, cssHeight: number, dpr: number): void;
    /** Fold one frame (`bins` values, newest last) into the picture. */
    pushFrame(frame: ArrayLike<number>): void;
    /**
     * Paint anything pending; cheap when idle. Call it once on every animation frame while
     * animating, including frames with nothing new pushed, and stop calling it when paused.
     * The recommended loop is `requestAnimationFrame((t) => renderer.draw(t))`.
     *
     * `time` is the `requestAnimationFrame` timestamp. Only when it is given (a finite
     * number) does the frame-time budget measure frame lateness: the interval between two
     * timestamped draws is the frame interval, so GPU-bound frames (GPU work runs after
     * `draw` returns) show as late and step the backing store down. A host that passes it
     * must draw on every animation frame, or its gaps read as late frames. Without `time`
     * the budget uses the paint's CPU time alone: a draw that starts late is never
     * mistaken for a late frame, and a GPU-bound device is not detected.
     */
    draw(time?: number): void;
    /** Back to the resting picture (track change, seek). */
    clear(): void;
    destroy(): void;
}
export type RendererKind = 'webgl2' | 'canvas2d';
/**
 * What this module's factories return: the seam plus the ring's live `stats`. Assignable
 * to `SpectrumRenderer`, so a host that stores the seam type needs no adapter.
 */
export interface RingRenderer extends SpectrumRenderer {
    readonly kind: RendererKind;
    readonly stats: RendererStats;
}
/** Visual modes. `ring`: a mirrored radial band ring that breathes with spectral flux. */
export type VisualizerMode = 'ring';
/** The slice of MediaQueryList the renderers read (a fake in tests). */
export interface MotionQuery {
    readonly matches: boolean;
    addEventListener?(type: 'change', listener: () => void): void;
    removeEventListener?(type: 'change', listener: () => void): void;
}
export interface RingRendererOptions {
    /** Values per pushed frame (the SignalConfig's nMels). */
    bins: number;
    /** Ring segments, 1..MAX_BANDS (default min(bins, MAX_BANDS)); bins are averaged into them. */
    bands?: number;
    mode?: VisualizerMode;
    /**
     * A palette name (default `xoxd`, the xoxd_theme token ramp) or a 256-entry RGBA
     * lookup table (1024 bytes, index 0 = background) built from the host's own tokens.
     */
    palette?: PaletteName | Uint8Array | Uint8ClampedArray;
    /**
     * true: render one static frame and never animate. A MotionQuery is followed live.
     * Default: `matchMedia('(prefers-reduced-motion: reduce)')` where it exists, else false.
     */
    reducedMotion?: boolean | MotionQuery;
    /** Device pixel ratio cap (default 2). */
    maxDpr?: number;
    /**
     * Milliseconds a frame may cost on average before the backing store steps down
     * (default 4). A frame's cost is its paint's CPU time; when `draw(time)` gets the rAF
     * timestamp, it is the larger of that and how late the next animation frame came (see
     * `PaintCost` in budget.ts), so GPU-bound frames count.
     */
    budgetMs?: number;
    /** Clock for a paint's CPU time in the frame-time budget (default performance.now). */
    now?: () => number;
}
export interface RendererStats {
    readonly kind: RendererKind;
    /** Frames folded in since the last clear. */
    readonly frames: number;
    /** Draws that reached the GPU or canvas. */
    readonly draws: number;
    /**
     * Exponential average of a frame's cost in ms: CPU time, or with rAF timestamps the
     * larger of CPU time and lateness.
     */
    readonly drawMs: number;
    /** Backing-store scale chosen by the frame-time budget (1, 0.75 or 0.5). */
    readonly scale: number;
    /** Showing the reduced-motion static frame. */
    readonly staticFrame: boolean;
    /** The WebGL context is lost and not yet restored (always false for canvas2d). */
    readonly lost: boolean;
    /**
     * The WebGL context came back but the ring could not be rebuilt on it, so the renderer
     * paints nothing from now on (always false for canvas2d). Destroy it and bring a fresh
     * canvas: `createSpectrumRenderer` there, or `createCanvas2DRingRenderer`.
     */
    readonly failed: boolean;
}
