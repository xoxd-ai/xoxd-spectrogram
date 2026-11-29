/**
 * WebGL2 ring renderer (1.1.0). Raw WebGL2, no scene graph: one program, one empty
 * vertex array, one 256×1 palette texture and a handful of uniforms. Per draw it uploads
 * two preallocated Float32Arrays and three scalars and issues one three-vertex draw, so a
 * frame allocates nothing. DPR-aware, recovers from context loss, paints a single static
 * frame under reduced motion, and steps its backing store down when frames run over the
 * frame-time budget. GPU work runs after `draw()` returns, so when the host passes the
 * rAF timestamp to `draw(time)` the budget is fed each frame's lateness as well as its
 * CPU time; without it, CPU time alone (see `PaintCost`).
 */
import { FrameBudget, PaintCost } from './budget.js';
import { backingSize, defaultNow, isFrameTime, motionQuery, paletteTable } from './common.js';
import { BandFeatures } from './features.js';
import { createRingResources, deleteRingResources, releaseContext } from './gl.js';
export class WebGL2RingRenderer {
    kind = 'webgl2';
    bins;
    features;
    #gl;
    #canvas;
    #table;
    #budget;
    #cost;
    #now;
    #maxDpr;
    #motion;
    #resources = null;
    #cssWidth = 0;
    #cssHeight = 0;
    #dpr = 1;
    #dirty = true;
    #static;
    #lost = false;
    #failed = false;
    #destroyed = false;
    #draws = 0;
    constructor(gl, options) {
        this.#gl = gl;
        this.#canvas = gl.canvas;
        this.bins = options.bins;
        this.features = new BandFeatures(options.bins, options.bands);
        this.#table = paletteTable(options.palette);
        this.#budget = new FrameBudget({ budgetMs: options.budgetMs });
        this.#cost = new PaintCost(this.#budget);
        this.#now = options.now ?? defaultNow;
        this.#maxDpr = options.maxDpr ?? 2;
        this.#motion = motionQuery(options.reducedMotion);
        this.#static = this.#motion.matches;
        if (this.#static)
            this.features.rest();
        this.#resources = createRingResources(gl, this.#table, this.features.bands);
        this.#canvas.addEventListener?.('webglcontextlost', this.#onLost, false);
        this.#canvas.addEventListener?.('webglcontextrestored', this.#onRestored, false);
        this.#motion.addEventListener?.('change', this.#onMotion);
    }
    get stats() {
        return {
            kind: 'webgl2',
            frames: this.features.frames,
            draws: this.#draws,
            drawMs: this.#budget.averageMs,
            scale: this.#budget.scale,
            staticFrame: this.#static,
            lost: this.#lost,
            failed: this.#failed,
        };
    }
    #onLost = (event) => {
        // preventDefault is what allows the browser to restore the context later.
        event.preventDefault();
        this.#lost = true;
        this.#resources = null;
        this.#cost.cancel();
    };
    #onRestored = () => {
        if (this.#destroyed)
            return;
        this.#lost = false;
        try {
            this.#resources = createRingResources(this.#gl, this.#table, this.features.bands);
            this.#failed = false;
        }
        catch {
            // Reported as stats.failed: the host can swap in a fresh canvas (or Canvas2D).
            this.#failed = true;
            return;
        }
        this.#applySize();
        this.#dirty = true;
        this.#paint();
    };
    #onMotion = () => {
        const reduce = this.#motion.matches;
        if (reduce === this.#static)
            return;
        this.#static = reduce;
        if (reduce)
            this.features.rest();
        else
            this.features.reset();
        this.#cost.cancel();
        this.#dirty = true;
        this.#paint();
    };
    #applySize() {
        const size = backingSize(this.#cssWidth, this.#cssHeight, this.#dpr, this.#maxDpr, this.#budget.scale);
        const canvas = this.#canvas;
        if (canvas.width !== size.width || canvas.height !== size.height) {
            canvas.width = size.width;
            canvas.height = size.height;
        }
        // The browser may clamp an oversized backing store (the max renderbuffer size), so
        // the viewport and u_resolution follow the drawing buffer, not the requested size.
        if (!this.#lost)
            this.#gl.viewport(0, 0, this.#gl.drawingBufferWidth, this.#gl.drawingBufferHeight);
    }
    resize(cssWidth, cssHeight, dpr) {
        if (this.#destroyed)
            return;
        this.#cssWidth = cssWidth;
        this.#cssHeight = cssHeight;
        this.#dpr = dpr;
        this.#applySize();
        this.#dirty = true;
        // A resize clears the drawing buffer, so repaint now rather than leave it blank.
        this.#paint();
    }
    pushFrame(frame) {
        if (this.#destroyed || this.#static)
            return;
        this.features.update(frame);
        this.#dirty = true;
    }
    /**
     * The per-animation-frame entry point. It first settles the previous frame's cost into
     * the budget, and when that changes the scale it resizes before painting, so a scale
     * step never leaves a cleared (blank) buffer on screen. `time` is the optional
     * `requestAnimationFrame` timestamp; only when it is given is frame lateness measured
     * (from it), else the budget sees the paint's CPU time alone (see
     * `SpectrumRenderer.draw`).
     */
    draw(time) {
        if (this.#destroyed)
            return;
        const start = this.#now();
        const stamped = isFrameTime(time);
        const at = stamped ? time : start;
        if (!this.#static && this.#cost.settle(at, stamped)) {
            this.#applySize();
            this.#dirty = true;
        }
        if (this.#paint() && !this.#static)
            this.#cost.painted(start, this.#now(), at, stamped);
    }
    /** Paint anything pending; true when a draw call went out. Not timed for the budget. */
    #paint() {
        const resources = this.#resources;
        if (!this.#dirty || !resources || this.#lost || this.#failed || this.#destroyed)
            return false;
        const gl = this.#gl;
        if (gl.isContextLost())
            return false;
        const { uniforms } = resources;
        const features = this.features;
        gl.useProgram(resources.program);
        gl.bindVertexArray(resources.vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, resources.palette);
        gl.uniform2f(uniforms.u_resolution, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.uniform1fv(uniforms.u_bands, features.levels);
        gl.uniform1fv(uniforms.u_peaks, features.peaks);
        gl.uniform1f(uniforms.u_flux, features.flux);
        gl.uniform1f(uniforms.u_energy, features.energy);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.#draws += 1;
        // The static frame stays until something changes it; an animated one stays dirty
        // only while frames arrive.
        this.#dirty = false;
        return true;
    }
    clear() {
        if (this.#destroyed)
            return;
        if (this.#static)
            this.features.rest();
        else
            this.features.reset();
        this.#dirty = true;
        this.#paint();
    }
    destroy() {
        if (this.#destroyed)
            return;
        this.#destroyed = true;
        this.#canvas.removeEventListener?.('webglcontextlost', this.#onLost);
        this.#canvas.removeEventListener?.('webglcontextrestored', this.#onRestored);
        this.#motion.removeEventListener?.('change', this.#onMotion);
        if (this.#resources && !this.#gl.isContextLost())
            deleteRingResources(this.#gl, this.#resources);
        this.#resources = null;
        // Release the context itself (the restore listener is already gone), so a host that
        // remounts does not pile up live contexts against the browser's cap. The canvas is
        // spent for WebGL2 after this; a remount should bring a fresh canvas.
        releaseContext(this.#gl);
    }
}
