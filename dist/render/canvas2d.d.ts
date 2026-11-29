import { BandFeatures } from './features.js';
import type { RendererStats, RingRenderer, RingRendererOptions } from './types.js';
/** The slice of CanvasRenderingContext2D this renderer uses (a fake in tests). */
export interface RingCanvas2D {
    readonly canvas: {
        width: number;
        height: number;
    };
    fillStyle: string | CanvasGradient | CanvasPattern;
    strokeStyle: string | CanvasGradient | CanvasPattern;
    lineWidth: number;
    fillRect(x: number, y: number, w: number, h: number): void;
    beginPath(): void;
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    closePath(): void;
    stroke(): void;
}
export declare class Canvas2DRingRenderer implements RingRenderer {
    #private;
    readonly kind = "canvas2d";
    readonly bins: number;
    readonly features: BandFeatures;
    constructor(ctx: RingCanvas2D, options: RingRendererOptions);
    get stats(): RendererStats;
    resize(cssWidth: number, cssHeight: number, dpr: number): void;
    pushFrame(frame: ArrayLike<number>): void;
    /**
     * The per-animation-frame entry point. It first settles the previous frame's cost into
     * the budget, and when that changes the scale it resizes before painting, so a scale
     * step never leaves a cleared (blank) canvas on screen. `time` is the optional
     * `requestAnimationFrame` timestamp; only when it is given is frame lateness measured
     * (from it), else the budget sees the paint's CPU time alone (see
     * `SpectrumRenderer.draw`).
     */
    draw(time?: number): void;
    clear(): void;
    destroy(): void;
}
