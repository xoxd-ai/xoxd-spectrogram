/**
 * A headless WebGL2 stand-in for the renderer tests: it records every call by name,
 * hands out opaque handles, reports compile/link success (or a scripted failure) and
 * simulates context loss and restore through the canvas's event listeners.
 */
export interface Call {
	name: string;
	args: unknown[];
}

export class FakeCanvas {
	width = 300;
	height = 150;
	readonly listeners = new Map<string, Set<(event: Event) => void>>();
	gl: FakeGL | null = null;
	ctx2d: unknown = null;
	contexts: string[] = [];
	webgl2 = true;

	addEventListener(type: string, listener: (event: Event) => void) {
		if (!this.listeners.has(type)) this.listeners.set(type, new Set());
		this.listeners.get(type)!.add(listener);
	}

	removeEventListener(type: string, listener: (event: Event) => void) {
		this.listeners.get(type)?.delete(listener);
	}

	dispatch(type: string): { prevented: boolean } {
		let prevented = false;
		const event = { type, preventDefault: () => (prevented = true) } as unknown as Event;
		for (const listener of this.listeners.get(type) ?? []) listener(event);
		return { prevented };
	}

	getContext(type: string): unknown {
		this.contexts.push(type);
		if (type === 'webgl2') {
			if (!this.webgl2 || this.ctx2d) return null;
			this.gl ??= new FakeGL(this);
			return this.gl;
		}
		if (type === '2d') {
			if (this.gl) return null;
			return this.ctx2d;
		}
		return null;
	}
}

const CONSTANTS = {
	VERTEX_SHADER: 0x8b31,
	FRAGMENT_SHADER: 0x8b30,
	COMPILE_STATUS: 0x8b81,
	LINK_STATUS: 0x8b82,
	TEXTURE0: 0x84c0,
	TEXTURE_2D: 0x0de1,
	RGBA: 0x1908,
	RGBA8: 0x8058,
	UNSIGNED_BYTE: 0x1401,
	TEXTURE_MIN_FILTER: 0x2801,
	TEXTURE_MAG_FILTER: 0x2800,
	TEXTURE_WRAP_S: 0x2802,
	TEXTURE_WRAP_T: 0x2803,
	LINEAR: 0x2601,
	CLAMP_TO_EDGE: 0x812f,
	UNPACK_ALIGNMENT: 0x0cf5,
	DEPTH_TEST: 0x0b71,
	BLEND: 0x0be2,
	TRIANGLES: 0x0004,
} as const;

export class FakeGL {
	readonly calls: Call[] = [];
	readonly sources = new Map<object, string>();
	lost = false;
	failCompile = false;
	failLink = false;
	/** The largest drawing buffer side this fake gives (a browser clamps above its max). */
	maxDrawingBuffer = Infinity;
	next = 0;
	loseExtension = { loseContext: () => this.calls.push({ name: 'loseContext', args: [] }) };

	constructor(readonly canvas: FakeCanvas) {
		Object.assign(this, CONSTANTS);
		return new Proxy(this, {
			get(target, property, receiver) {
				if (property in target) {
					const value = Reflect.get(target, property, receiver);
					return typeof value === 'function' ? value.bind(target) : value;
				}
				if (typeof property !== 'string') return undefined;
				// Any GL entry point not modelled below just records itself.
				return (...args: unknown[]) => {
					target.calls.push({ name: property, args });
					return undefined;
				};
			},
		});
	}

	record(name: string, args: unknown[]) {
		this.calls.push({ name, args });
	}

	handle(kind: string) {
		this.next += 1;
		return { kind, id: this.next };
	}

	named(name: string): Call[] {
		return this.calls.filter((call) => call.name === name);
	}

	reset() {
		this.calls.length = 0;
	}

	isContextLost() {
		return this.lost;
	}

	get drawingBufferWidth() {
		return Math.min(this.canvas.width, this.maxDrawingBuffer);
	}

	get drawingBufferHeight() {
		return Math.min(this.canvas.height, this.maxDrawingBuffer);
	}

	getExtension(name: string) {
		return name === 'WEBGL_lose_context' ? this.loseExtension : null;
	}

	createShader(type: number) {
		this.record('createShader', [type]);
		return this.handle('shader');
	}

	shaderSource(shader: object, source: string) {
		this.record('shaderSource', [shader, source]);
		this.sources.set(shader, source);
	}

	getShaderParameter() {
		return !this.failCompile;
	}

	getShaderInfoLog() {
		return 'scripted compile failure';
	}

	createProgram() {
		this.record('createProgram', []);
		return this.handle('program');
	}

	getProgramParameter() {
		return !this.failLink;
	}

	getProgramInfoLog() {
		return 'scripted link failure';
	}

	getUniformLocation(program: object, name: string) {
		this.record('getUniformLocation', [program, name]);
		return { uniform: name };
	}

	createVertexArray() {
		this.record('createVertexArray', []);
		return this.handle('vao');
	}

	createTexture() {
		this.record('createTexture', []);
		return this.handle('texture');
	}

	/** Simulate the browser losing the context, then (later) restoring it. */
	loseContext(): { prevented: boolean } {
		this.lost = true;
		return this.canvas.dispatch('webglcontextlost');
	}

	restoreContext() {
		this.lost = false;
		this.canvas.dispatch('webglcontextrestored');
	}
}

export class FakeContext2D {
	fillStyle: unknown = '';
	strokeStyle: unknown = '';
	lineWidth = 1;
	readonly ops: string[] = [];
	constructor(readonly canvas: { width: number; height: number }) {}
	fillRect(x: number, y: number, w: number, h: number) {
		this.ops.push(`fill ${String(this.fillStyle)} ${x},${y} ${w}x${h}`);
	}
	beginPath() {
		this.ops.push('begin');
	}
	moveTo(x: number, y: number) {
		this.ops.push(`move ${x.toFixed(1)},${y.toFixed(1)}`);
	}
	lineTo(x: number, y: number) {
		this.ops.push(`line ${x.toFixed(1)},${y.toFixed(1)}`);
	}
	closePath() {
		this.ops.push('close');
	}
	stroke() {
		this.ops.push(`stroke ${String(this.strokeStyle)} ${this.lineWidth}`);
	}
}

export class FakeMotion {
	matches: boolean;
	readonly listeners = new Set<() => void>();
	constructor(matches = false) {
		this.matches = matches;
	}
	addEventListener(_type: 'change', listener: () => void) {
		this.listeners.add(listener);
	}
	removeEventListener(_type: 'change', listener: () => void) {
		this.listeners.delete(listener);
	}
	set(matches: boolean) {
		this.matches = matches;
		for (const listener of this.listeners) listener();
	}
}
