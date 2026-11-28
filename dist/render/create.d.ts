import type { RingRenderer, RingRendererOptions } from './types.js';
/** Bumped when the render seam changes shape; consumers may capability-check it. */
export declare const RENDER_API_VERSION = 1;
/** Anything `getContext` can be asked of: HTMLCanvasElement, OffscreenCanvas or a test fake. */
export interface ContextSource {
    getContext(type: 'webgl2', attributes?: WebGLContextAttributes): unknown;
    getContext(type: '2d', attributes?: CanvasRenderingContext2DSettings): unknown;
}
/**
 * True when this browser gives a hardware WebGL2 context that compiles the ring program.
 * The probe context is released at once. Only a success is memoised for the page: a
 * failure can be transient (a GPU-process restart, a squeeze on the context cap), so the
 * next call probes again.
 */
export declare function webgl2Supported(createCanvas?: () => ContextSource | null): boolean;
/**
 * WebGL2 only: null where WebGL2 is unsupported, so a host can keep its own default renderer.
 * Call `webgl2Supported()` first: once `getContext('webgl2')` has succeeded on `canvas`, a
 * later construction failure (returned as null, with the context released) leaves that
 * canvas unable to give a 2D context, so the host's fallback needs a fresh canvas or a
 * non-canvas fallback.
 */
export declare function createWebGL2RingRenderer(canvas: ContextSource, options: RingRendererOptions): RingRenderer | null;
export declare function createCanvas2DRingRenderer(canvas: ContextSource, options: RingRendererOptions): RingRenderer | null;
export interface CreateRendererOptions extends RingRendererOptions {
    /** 'canvas2d' skips WebGL2 entirely (default 'webgl2'). */
    prefer?: 'webgl2' | 'canvas2d';
    /** Override the WebGL2 probe (tests, or a host that already knows). */
    supported?: () => boolean;
}
/**
 * WebGL2 where it is supported, Canvas2D otherwise. Null in two cases: the canvas gives
 * neither context, or the probe passed but the WebGL2 renderer could not be built on
 * `canvas` (a context lost or a GPU process gone between probe and construction). In the
 * second case `canvas` is already bound to WebGL2 and cannot give a 2D context, so the
 * host needs a fresh canvas (`createCanvas2DRingRenderer` on it) or a non-canvas fallback.
 */
export declare function createSpectrumRenderer(canvas: ContextSource, options: CreateRendererOptions): RingRenderer | null;
