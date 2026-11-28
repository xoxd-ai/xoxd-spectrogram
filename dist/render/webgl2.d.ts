import { BandFeatures } from './features.js';
import type { RendererStats, RingRenderer, RingRendererOptions } from './types.js';
export declare class WebGL2RingRenderer implements RingRenderer {
    #private;
    readonly kind = "webgl2";
    readonly bins: number;
    readonly features: BandFeatures;
    constructor(gl: WebGL2RenderingContext, options: RingRendererOptions);
    get stats(): RendererStats;
    resize(cssWidth: number, cssHeight: number, dpr: number): void;
    pushFrame(frame: ArrayLike<number>): void;
    /**
     * The per-animation-frame entry point. It first settles the previous frame's cost into
     * the budget, and when that changes the scale it resizes before painting, so a scale
     * step never leaves a cleared (blank) buffer on screen. `time` is the optional
     * `requestAnimationFrame` timestamp; only when it is given is frame lateness measured
     * (from it), else the budget sees the paint's CPU time alone (see
     * `SpectrumRenderer.draw`).
     */
    draw(time?: number): void;
    clear(): void;
    destroy(): void;
}
