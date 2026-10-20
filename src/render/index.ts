/**
 * Svelte-free visualizer renderers (1.1.0): a raw WebGL2 ring driven by spectral flux and
 * PCEN bands, with a Canvas2D fallback, behind one SpectrumRenderer seam. Its own subpath,
 * `@xoxd/spectrogram/render`, and deliberately not re-exported by `/core` or the root: a
 * host that statically imports the root (for `createDspClient`) and dynamic-imports this
 * entry gets the renderer code in its own lazy chunk instead of in the root's chunk.
 */
export * from './types.js';
export { BandFeatures, MAX_BANDS, bandEdges, type FeatureOptions } from './features.js';
export { BUDGET_SCALES, FrameBudget, type BudgetOptions } from './budget.js';
export { REDUCED_MOTION_QUERY, backingSize as rendererBackingSize, paletteTable } from './common.js';
export { RING_FRAGMENT_SHADER, RING_UNIFORMS, RING_VERTEX_SHADER, type RingUniform } from './shaders.js';
export { GL_ATTRIBUTES, createRingResources, linkRingProgram, type RingResources } from './gl.js';
export { WebGL2RingRenderer } from './webgl2.js';
export { Canvas2DRingRenderer, type RingCanvas2D } from './canvas2d.js';
export {
	RENDER_API_VERSION,
	createCanvas2DRingRenderer,
	createSpectrumRenderer,
	createWebGL2RingRenderer,
	webgl2Supported,
	type ContextSource,
	type CreateRendererOptions,
} from './create.js';
