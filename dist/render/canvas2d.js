/**
 * Canvas2D ring renderer (1.1.0): the fallback where WebGL2 is absent or refused. The same
 * features and the same mirrored ring as the WebGL2 renderer, drawn as two stroked
 * polylines over a background fill. Unit vectors and colour strings are built once, so a
 * draw allocates nothing. Chromium rasterises Canvas2D on the GPU after `draw()` returns,
 * so when the host passes the rAF timestamp to `draw(time)` the frame-time budget is fed
 * each frame's lateness as well as its CPU time; without it, CPU time alone.
 */
import { FrameBudget, PaintCost } from './budget.js';
import { backingSize, defaultNow, isFrameTime, motionQuery, paletteCss, paletteTable } from './common.js';
import { BandFeatures } from './features.js';
export class Canvas2DRingRenderer {
    kind = 'canvas2d';
    bins;
    features;
    #ctx;
    #css;
    #budget;
    #cost;
    #now;
    #maxDpr;
    #motion;
    /** sin/cos of each band's angle from the bottom (0) to the top (π). */
    #sin;
    #cos;
    #cssWidth = 0;
    #cssHeight = 0;
    #dpr = 1;
    #ratio = 1;
    #dirty = true;
    #static;
    #destroyed = false;
    #draws = 0;
    constructor(ctx, options) {
        this.#ctx = ctx;
        this.bins = options.bins;
        this.features = new BandFeatures(options.bins, options.bands);
        this.#css = paletteCss(paletteTable(options.palette));
        this.#budget = new FrameBudget({ budgetMs: options.budgetMs });
        this.#cost = new PaintCost(this.#budget);
        this.#now = options.now ?? defaultNow;
        this.#maxDpr = options.maxDpr ?? 2;
        this.#motion = motionQuery(options.reducedMotion);
        this.#static = this.#motion.matches;
        if (this.#static)
            this.features.rest();
        const bands = this.features.bands;
        this.#sin = new Float32Array(bands);
        this.#cos = new Float32Array(bands);
        for (let band = 0; band < bands; band += 1) {
            const angle = bands === 1 ? 0 : (band / (bands - 1)) * Math.PI;
            this.#sin[band] = Math.sin(angle);
            this.#cos[band] = Math.cos(angle);
        }
        this.#motion.addEventListener?.('change', this.#onMotion);
    }
    get stats() {
        return {
            kind: 'canvas2d',
            frames: this.features.frames,
            draws: this.#draws,
            drawMs: this.#budget.averageMs,
            scale: this.#budget.scale,
            staticFrame: this.#static,
            lost: false,
            failed: false,
        };
    }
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
        const canvas = this.#ctx.canvas;
        if (canvas.width !== size.width || canvas.height !== size.height) {
            canvas.width = size.width;
            canvas.height = size.height;
        }
        this.#ratio = size.ratio * this.#budget.scale;
    }
    resize(cssWidth, cssHeight, dpr) {
        if (this.#destroyed)
            return;
        this.#cssWidth = cssWidth;
        this.#cssHeight = cssHeight;
        this.#dpr = dpr;
        this.#applySize();
        this.#dirty = true;
        // A resize clears the canvas, so repaint now rather than leave it blank.
        this.#paint();
    }
    pushFrame(frame) {
        if (this.#destroyed || this.#static)
            return;
        this.features.update(frame);
        this.#dirty = true;
    }
    /** One mirrored ring at radius base + reach * values[band], in device pixels. */
    #ring(values, cx, cy, base, reach) {
        const ctx = this.#ctx;
        const bands = values.length;
        ctx.beginPath();
        // Right side bottom → top, then left side top → bottom (y grows downward).
        for (let band = 0; band < bands; band += 1) {
            const r = base + reach * values[band];
            const x = cx + r * this.#sin[band];
            const y = cy + r * this.#cos[band];
            if (band === 0)
                ctx.moveTo(x, y);
            else
                ctx.lineTo(x, y);
        }
        for (let band = bands - 1; band >= 0; band -= 1) {
            const r = base + reach * values[band];
            ctx.lineTo(cx - r * this.#sin[band], cy + r * this.#cos[band]);
        }
        ctx.closePath();
        ctx.stroke();
    }
    /**
     * The per-animation-frame entry point. It first settles the previous frame's cost into
     * the budget, and when that changes the scale it resizes before painting, so a scale
     * step never leaves a cleared (blank) canvas on screen. `time` is the optional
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
    /** Paint anything pending; true when it painted. Not timed for the budget. */
    #paint() {
        if (!this.#dirty || this.#destroyed)
            return false;
        const ctx = this.#ctx;
        const { width, height } = ctx.canvas;
        const features = this.features;
        const side = Math.min(width, height);
        const cx = width / 2;
        const cy = height / 2;
        const base = side * (0.2 + 0.035 * features.flux);
        const reach = side * 0.2;
        const css = this.#css;
        ctx.fillStyle = css[0];
        ctx.fillRect(0, 0, width, height);
        ctx.lineWidth = Math.max(1, this.#ratio);
        ctx.strokeStyle = css[Math.min(255, Math.round(255 * (0.35 + 0.4 * features.energy)))];
        this.#ring(features.peaks, cx, cy, base, reach);
        ctx.lineWidth = Math.max(1, this.#ratio * (1.5 + 2 * features.flux));
        ctx.strokeStyle = css[Math.min(255, Math.round(255 * (0.6 + 0.4 * Math.max(features.energy, features.flux))))];
        this.#ring(features.levels, cx, cy, base, reach);
        this.#draws += 1;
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
        this.#motion.removeEventListener?.('change', this.#onMotion);
    }
}
