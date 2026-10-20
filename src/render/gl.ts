/**
 * WebGL2 plumbing for the ring: compile and link once, look every uniform up once, and
 * create the (empty) vertex array and the palette texture. `createRingResources` runs at
 * construction and again after `webglcontextrestored`; draws only bind and upload.
 */
import { RING_FRAGMENT_SHADER, RING_UNIFORMS, RING_VERTEX_SHADER, type RingUniform } from './shaders.js';

/** Context attributes: opaque, no depth/stencil/MSAA, and no software fallback. */
export const GL_ATTRIBUTES: WebGLContextAttributes = Object.freeze({
	alpha: false,
	antialias: false,
	depth: false,
	stencil: false,
	premultipliedAlpha: false,
	preserveDrawingBuffer: false,
	powerPreference: 'low-power',
	failIfMajorPerformanceCaveat: true,
	desynchronized: true,
});

export interface RingResources {
	readonly program: WebGLProgram;
	readonly vao: WebGLVertexArrayObject;
	readonly palette: WebGLTexture;
	readonly uniforms: Readonly<Record<RingUniform, WebGLUniformLocation | null>>;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type);
	if (!shader) throw new Error('webgl2: createShader failed');
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
		const log = gl.getShaderInfoLog(shader) ?? '';
		gl.deleteShader(shader);
		throw new Error(`webgl2: shader compile failed: ${log}`);
	}
	return shader;
}

export function linkRingProgram(gl: WebGL2RenderingContext): WebGLProgram {
	const vertex = compile(gl, gl.VERTEX_SHADER, RING_VERTEX_SHADER);
	const fragment = compile(gl, gl.FRAGMENT_SHADER, RING_FRAGMENT_SHADER);
	const program = gl.createProgram();
	if (!program) throw new Error('webgl2: createProgram failed');
	gl.attachShader(program, vertex);
	gl.attachShader(program, fragment);
	gl.linkProgram(program);
	// Shaders are not needed once linked.
	gl.detachShader(program, vertex);
	gl.detachShader(program, fragment);
	gl.deleteShader(vertex);
	gl.deleteShader(fragment);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
		const log = gl.getProgramInfoLog(program) ?? '';
		gl.deleteProgram(program);
		throw new Error(`webgl2: program link failed: ${log}`);
	}
	return program;
}

export function createRingResources(gl: WebGL2RenderingContext, table: Uint8Array, bands: number): RingResources {
	const program = linkRingProgram(gl);
	const uniforms = {} as Record<RingUniform, WebGLUniformLocation | null>;
	for (const name of RING_UNIFORMS) uniforms[name] = gl.getUniformLocation(program, name);

	const vao = gl.createVertexArray();
	const palette = gl.createTexture();
	if (!vao || !palette) throw new Error('webgl2: resource creation failed');

	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_2D, palette);
	gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, table);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

	// Uniforms that never change for this program are set once.
	gl.useProgram(program);
	gl.uniform1i(uniforms.u_palette, 0);
	gl.uniform1i(uniforms.u_count, bands);
	gl.disable(gl.DEPTH_TEST);
	gl.disable(gl.BLEND);
	return { program, vao, palette, uniforms };
}

export function deleteRingResources(gl: WebGL2RenderingContext, resources: RingResources): void {
	gl.deleteProgram(resources.program);
	gl.deleteVertexArray(resources.vao);
	gl.deleteTexture(resources.palette);
}

/** Drop the context now rather than waiting for GC (no-op where the extension is absent). */
export function releaseContext(gl: WebGL2RenderingContext): void {
	try {
		(gl.getExtension('WEBGL_lose_context') as WEBGL_lose_context | null)?.loseContext();
	} catch {
		// Nothing to release.
	}
}
