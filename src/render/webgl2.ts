/**
 * WebGL2 ring renderer (1.1.0). Raw WebGL2, no scene graph: one program, one empty
 * vertex array, one 256×1 palette texture and a handful of uniforms. Per draw it uploads
 * two preallocated Float32Arrays and three scalars and issues one three-vertex draw, so a
 * frame allocates nothing. DPR-aware, recovers from context loss, paints a single static
 * frame under reduced motion, and steps its backing store down when draws run over the
 * frame-time budget.
 */
import { FrameBudget } from './budget.js';
import { backingSize, defaultNow, motionQuery, paletteTable } from './common.js';
import { BandFeatures } from './features.js';
import { createRingResources, deleteRingResources, releaseContext, type RingResources } from './gl.js';
import type { MotionQuery, RendererStats, RingRendererOptions, SpectrumRenderer } from './types.js';

/** The canvas surface the renderer listens on (HTMLCanvasElement or OffscreenCanvas). */
interface GLCanvas {
	width: number;
	height: number;
	addEventListener?(type: string, listener: (event: Event) => void, options?: boolean | AddEventListenerOptions): void;
	removeEventListener?(type: string, listener: (event: Event) => void): void;
}

export class WebGL2RingRenderer implements SpectrumRenderer {
	readonly kind = 'webgl2';
	readonly bins: number;
	readonly features: BandFeatures;
	readonly #gl: WebGL2RenderingContext;
	readonly #canvas: GLCanvas;
	readonly #table: Uint8Array;
	readonly #budget: FrameBudget;
	readonly #now: () => number;
	readonly #maxDpr: number;
	readonly #motion: MotionQuery;
	#resources: RingResources | null = null;
	#cssWidth = 0;
	#cssHeight = 0;
	#dpr = 1;
	#dirty = true;
	#static: boolean;
	#lost = false;
	#failed = false;
	#destroyed = false;
	#draws = 0;

	constructor(gl: WebGL2RenderingContext, options: RingRendererOptions) {
		this.#gl = gl;
		this.#canvas = gl.canvas as GLCanvas;
		this.bins = options.bins;
		this.features = new BandFeatures(options.bins, options.bands);
		this.#table = paletteTable(options.palette);
		this.#budget = new FrameBudget({ budgetMs: options.budgetMs });
		this.#now = options.now ?? defaultNow;
		this.#maxDpr = options.maxDpr ?? 2;
		this.#motion = motionQuery(options.reducedMotion);
		this.#static = this.#motion.matches;
		if (this.#static) this.features.rest();
		this.#resources = createRingResources(gl, this.#table, this.features.bands);
		this.#canvas.addEventListener?.('webglcontextlost', this.#onLost, false);
		this.#canvas.addEventListener?.('webglcontextrestored', this.#onRestored, false);
		this.#motion.addEventListener?.('change', this.#onMotion);
	}

	get stats(): RendererStats {
		return {
			kind: 'webgl2',
			frames: this.features.frames,
			draws: this.#draws,
			drawMs: this.#budget.averageMs,
			scale: this.#budget.scale,
			staticFrame: this.#static,
			lost: this.#lost,
		};
	}

	readonly #onLost = (event: Event) => {
		// preventDefault is what allows the browser to restore the context later.
		event.preventDefault();
		this.#lost = true;
		this.#resources = null;
	};

	readonly #onRestored = () => {
		if (this.#destroyed) return;
		this.#lost = false;
		try {
			this.#resources = createRingResources(this.#gl, this.#table, this.features.bands);
			this.#failed = false;
		} catch {
			this.#failed = true;
			return;
		}
		this.#applySize();
		this.#dirty = true;
		this.draw();
	};

	readonly #onMotion = () => {
		const reduce = this.#motion.matches;
		if (reduce === this.#static) return;
		this.#static = reduce;
		if (reduce) this.features.rest();
		else this.features.reset();
		this.#dirty = true;
		this.draw();
	};

	#applySize() {
		const size = backingSize(this.#cssWidth, this.#cssHeight, this.#dpr, this.#maxDpr, this.#budget.scale);
		const canvas = this.#canvas;
		if (canvas.width !== size.width || canvas.height !== size.height) {
			canvas.width = size.width;
			canvas.height = size.height;
		}
		if (!this.#lost) this.#gl.viewport(0, 0, size.width, size.height);
	}

	resize(cssWidth: number, cssHeight: number, dpr: number): void {
		if (this.#destroyed) return;
		this.#cssWidth = cssWidth;
		this.#cssHeight = cssHeight;
		this.#dpr = dpr;
		this.#applySize();
		this.#dirty = true;
		// A resize clears the drawing buffer, so repaint now rather than leave it blank.
		this.draw();
	}

	pushFrame(frame: ArrayLike<number>): void {
		if (this.#destroyed || this.#static) return;
		this.features.update(frame);
		this.#dirty = true;
	}

	draw(): void {
		const resources = this.#resources;
		if (!this.#dirty || !resources || this.#lost || this.#failed || this.#destroyed) return;
		const gl = this.#gl;
		if (gl.isContextLost()) return;
		const start = this.#now();
		const { uniforms } = resources;
		const features = this.features;
		gl.useProgram(resources.program);
		gl.bindVertexArray(resources.vao);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, resources.palette);
		gl.uniform2f(uniforms.u_resolution, this.#canvas.width, this.#canvas.height);
		gl.uniform1fv(uniforms.u_bands, features.levels);
		gl.uniform1fv(uniforms.u_peaks, features.peaks);
		gl.uniform1f(uniforms.u_flux, features.flux);
		gl.uniform1f(uniforms.u_energy, features.energy);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		this.#draws += 1;
		// The static frame stays until something changes it; an animated one stays dirty
		// only while frames arrive.
		this.#dirty = false;
		if (!this.#static && this.#budget.record(this.#now() - start)) {
			this.#applySize();
			this.#dirty = true;
		}
	}

	clear(): void {
		if (this.#destroyed) return;
		if (this.#static) this.features.rest();
		else this.features.reset();
		this.#dirty = true;
		this.draw();
	}

	destroy(): void {
		if (this.#destroyed) return;
		this.#destroyed = true;
		this.#canvas.removeEventListener?.('webglcontextlost', this.#onLost);
		this.#canvas.removeEventListener?.('webglcontextrestored', this.#onRestored);
		this.#motion.removeEventListener?.('change', this.#onMotion);
		if (this.#resources && !this.#gl.isContextLost()) deleteRingResources(this.#gl, this.#resources);
		this.#resources = null;
		// Release the context itself (the restore listener is already gone), so a host that
		// remounts does not pile up live contexts against the browser's cap. The canvas is
		// spent for WebGL2 after this; a remount should bring a fresh canvas.
		releaseContext(this.#gl);
	}
}
