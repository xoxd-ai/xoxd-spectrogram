/**
 * Renderer selection (1.1.0). A canvas can hold only one context type, so WebGL2 is
 * probed on a throwaway canvas (context creation with the ring's attributes, then a
 * compile and link of the ring program) before the host's canvas is touched. Where the
 * probe fails the host's canvas is still free for Canvas2D.
 */
import { Canvas2DRingRenderer, type RingCanvas2D } from './canvas2d.js';
import { GL_ATTRIBUTES, linkRingProgram, releaseContext } from './gl.js';
import type { RingRenderer, RingRendererOptions } from './types.js';
import { WebGL2RingRenderer } from './webgl2.js';

/** Bumped when the render seam changes shape; consumers may capability-check it. */
export const RENDER_API_VERSION = 1;

/** Anything `getContext` can be asked of: HTMLCanvasElement, OffscreenCanvas or a test fake. */
export interface ContextSource {
	getContext(type: 'webgl2', attributes?: WebGLContextAttributes): unknown;
	getContext(type: '2d', attributes?: CanvasRenderingContext2DSettings): unknown;
}

function probeCanvas(): ContextSource | null {
	if (typeof document !== 'undefined' && typeof document.createElement === 'function')
		return document.createElement('canvas');
	if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(1, 1) as unknown as ContextSource;
	return null;
}

let supportedOnce = false;

/**
 * True when this browser gives a hardware WebGL2 context that compiles the ring program.
 * The probe context is released at once. Only a success is memoised for the page: a
 * failure can be transient (a GPU-process restart, a squeeze on the context cap), so the
 * next call probes again.
 */
export function webgl2Supported(createCanvas: () => ContextSource | null = probeCanvas): boolean {
	if (supportedOnce && createCanvas === probeCanvas) return true;
	let ok = false;
	try {
		const canvas = createCanvas();
		const gl = canvas?.getContext('webgl2', GL_ATTRIBUTES) as WebGL2RenderingContext | null | undefined;
		if (gl) {
			gl.deleteProgram(linkRingProgram(gl));
			ok = !gl.isContextLost();
			releaseContext(gl);
		}
	} catch {
		ok = false;
	}
	if (ok && createCanvas === probeCanvas) supportedOnce = true;
	return ok;
}

/**
 * WebGL2 only: null where WebGL2 is unsupported, so a host can keep its own default renderer.
 * Call `webgl2Supported()` first: once `getContext('webgl2')` has succeeded on `canvas`, a
 * later construction failure (returned as null, with the context released) leaves that
 * canvas unable to give a 2D context, so the host's fallback needs a fresh canvas or a
 * non-canvas fallback.
 */
export function createWebGL2RingRenderer(canvas: ContextSource, options: RingRendererOptions): RingRenderer | null {
	const gl = canvas.getContext('webgl2', GL_ATTRIBUTES) as WebGL2RenderingContext | null;
	if (!gl) return null;
	try {
		return new WebGL2RingRenderer(gl, options);
	} catch {
		releaseContext(gl);
		return null;
	}
}

export function createCanvas2DRingRenderer(
	canvas: ContextSource,
	options: RingRendererOptions,
): RingRenderer | null {
	const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true }) as RingCanvas2D | null;
	return ctx ? new Canvas2DRingRenderer(ctx, options) : null;
}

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
export function createSpectrumRenderer(canvas: ContextSource, options: CreateRendererOptions): RingRenderer | null {
	const { prefer = 'webgl2', supported = () => webgl2Supported(), ...ring } = options;
	if (prefer === 'webgl2' && supported()) {
		const renderer = createWebGL2RingRenderer(canvas, ring);
		if (renderer) return renderer;
	}
	return createCanvas2DRingRenderer(canvas, ring);
}
