/**
 * WebGL2 plumbing for the ring: compile and link once, look every uniform up once, and
 * create the (empty) vertex array and the palette texture. `createRingResources` runs at
 * construction and again after `webglcontextrestored`; draws only bind and upload.
 */
import { type RingUniform } from './shaders.js';
/** Context attributes: opaque, no depth/stencil/MSAA, and no software fallback. */
export declare const GL_ATTRIBUTES: WebGLContextAttributes;
export interface RingResources {
    readonly program: WebGLProgram;
    readonly vao: WebGLVertexArrayObject;
    readonly palette: WebGLTexture;
    readonly uniforms: Readonly<Record<RingUniform, WebGLUniformLocation | null>>;
}
export declare function linkRingProgram(gl: WebGL2RenderingContext): WebGLProgram;
export declare function createRingResources(gl: WebGL2RenderingContext, table: Uint8Array, bands: number): RingResources;
export declare function deleteRingResources(gl: WebGL2RenderingContext, resources: RingResources): void;
/** Drop the context now rather than waiting for GC (no-op where the extension is absent). */
export declare function releaseContext(gl: WebGL2RenderingContext): void;
