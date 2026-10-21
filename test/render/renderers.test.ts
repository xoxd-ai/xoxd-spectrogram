import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import * as core from '../../src/core/index.js';
import * as render from '../../src/render/index.js';
import { Canvas2DRingRenderer, type RingCanvas2D } from '../../src/render/canvas2d.js';
import {
	createCanvas2DRingRenderer,
	createSpectrumRenderer,
	createWebGL2RingRenderer,
	webgl2Supported,
	type ContextSource,
} from '../../src/render/create.js';
import { MAX_BANDS } from '../../src/render/features.js';
import { RING_FRAGMENT_SHADER, RING_UNIFORMS, RING_VERTEX_SHADER } from '../../src/render/shaders.js';
import { WebGL2RingRenderer } from '../../src/render/webgl2.js';
import { FakeCanvas, FakeContext2D, FakeGL, FakeMotion } from './gl-mock.js';

const asGL = (gl: FakeGL) => gl as unknown as WebGL2RenderingContext;

/** A seeded uniform [0, 1) source, so the jitter patterns are the same on every run. */
function lcg(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

function setup(options: { bins?: number; reducedMotion?: boolean | FakeMotion; now?: () => number } = {}) {
	const canvas = new FakeCanvas();
	const gl = canvas.getContext('webgl2') as FakeGL;
	const renderer = new WebGL2RingRenderer(asGL(gl), {
		bins: options.bins ?? 8,
		reducedMotion: options.reducedMotion ?? false,
		now: options.now,
	});
	return { canvas, gl, renderer };
}

describe('ring shaders (1.1.0)', () => {
	it('are GLSL ES 3.00 and declare exactly the uniforms the plumbing looks up', () => {
		expect(RING_VERTEX_SHADER.startsWith('#version 300 es\n')).toBe(true);
		expect(RING_FRAGMENT_SHADER.startsWith('#version 300 es\n')).toBe(true);
		expect(RING_VERTEX_SHADER).toContain('gl_VertexID');
		const declared = [...RING_FRAGMENT_SHADER.matchAll(/^uniform \w+ (\w+)/gm)].map((match) => match[1]);
		expect(declared.sort()).toEqual([...RING_UNIFORMS].sort());
		expect(RING_FRAGMENT_SHADER).toContain(`#define MAX_BANDS ${MAX_BANDS}`);
		// smoothstep(e0, e1, x) is undefined for e0 >= e1 in GLSL; every edge pair here rises.
		for (const match of RING_FRAGMENT_SHADER.matchAll(/smoothstep\(([^,]+),/g))
			expect(match[1].trim().startsWith('-')).toBe(false);
	});
});

describe('WebGL2 ring renderer (1.1.0)', () => {
	it('compiles, links and looks every uniform up once, at construction', () => {
		const { gl } = setup();
		const sources = [...gl.sources.values()];
		expect(sources).toEqual([RING_VERTEX_SHADER, RING_FRAGMENT_SHADER]);
		expect(gl.named('getUniformLocation').map((call) => call.args[1])).toEqual([...RING_UNIFORMS]);
		expect(gl.named('texImage2D')[0].args.slice(3, 5)).toEqual([256, 1]);
		expect(gl.named('uniform1i').map((call) => call.args)).toEqual([
			[{ uniform: 'u_palette' }, 0],
			[{ uniform: 'u_count' }, 8],
		]);
	});

	it('draws one full-screen triangle per frame from preallocated arrays, with no lookups', () => {
		const { gl, renderer } = setup();
		renderer.resize(200, 100, 1);
		gl.reset();
		const frame = new Float64Array(8).fill(0.4);
		const uploads: unknown[] = [];
		for (let index = 0; index < 20; index += 1) {
			renderer.pushFrame(frame);
			renderer.draw();
			for (const call of gl.named('uniform1fv')) uploads.push(call.args[1]);
			gl.reset();
		}
		expect(renderer.stats.draws).toBe(21);
		expect(new Set(uploads)).toEqual(new Set([renderer.features.levels, renderer.features.peaks]));
		renderer.pushFrame(frame);
		renderer.draw();
		expect(gl.named('drawArrays').map((call) => call.args)).toEqual([[asGL(gl).TRIANGLES, 0, 3]]);
		expect(gl.named('getUniformLocation')).toEqual([]);
		expect(gl.named('createShader')).toEqual([]);
		expect(gl.named('uniform2f')[0].args.slice(1)).toEqual([200, 100]);
	});

	it('skips idle draws: nothing new, nothing sent', () => {
		const { gl, renderer } = setup();
		renderer.draw();
		gl.reset();
		renderer.draw();
		renderer.draw();
		expect(gl.calls).toEqual([]);
	});

	it('is DPR-aware: backing store and viewport follow the ratio, capped at maxDpr', () => {
		const { canvas, gl, renderer } = setup();
		renderer.resize(150, 40, 2);
		expect([canvas.width, canvas.height]).toEqual([300, 80]);
		expect(gl.named('viewport').at(-1)!.args).toEqual([0, 0, 300, 80]);
		renderer.resize(150, 40, 4);
		expect([canvas.width, canvas.height]).toEqual([300, 80]);
	});

	it('recovers from context loss: no GL while lost, resources rebuilt on restore', () => {
		const { gl, renderer } = setup();
		renderer.resize(100, 100, 1);
		const { prevented } = gl.loseContext();
		expect(prevented).toBe(true);
		expect(renderer.stats.lost).toBe(true);
		gl.reset();
		renderer.pushFrame(new Float64Array(8).fill(1));
		renderer.draw();
		expect(gl.named('drawArrays')).toEqual([]);
		gl.restoreContext();
		expect(renderer.stats.lost).toBe(false);
		expect(gl.named('createProgram')).toHaveLength(1);
		expect(gl.named('getUniformLocation')).toHaveLength(RING_UNIFORMS.length);
		expect(gl.named('viewport').at(-1)!.args).toEqual([0, 0, 100, 100]);
		expect(gl.named('drawArrays')).toHaveLength(1);
		expect(renderer.stats.failed).toBe(false);
	});

	it('reports a failed rebuild after restore as stats.failed, and paints nothing after it', () => {
		const { gl, renderer } = setup();
		renderer.resize(100, 100, 1);
		gl.loseContext();
		gl.failLink = true;
		gl.restoreContext();
		expect(renderer.stats).toMatchObject({ lost: false, failed: true });
		gl.reset();
		renderer.pushFrame(new Float64Array(8).fill(1));
		renderer.draw();
		expect(gl.named('drawArrays')).toEqual([]);
	});

	it('reduced motion paints one static frame and ignores frames until motion is allowed', () => {
		const motion = new FakeMotion(true);
		const { gl, renderer } = setup({ reducedMotion: motion });
		renderer.resize(100, 100, 1);
		expect(renderer.stats.staticFrame).toBe(true);
		const resting = [...renderer.features.levels];
		gl.reset();
		for (let index = 0; index < 30; index += 1) {
			renderer.pushFrame(new Float64Array(8).fill(Math.random() * 3));
			renderer.draw();
		}
		expect(gl.named('drawArrays')).toEqual([]);
		expect([...renderer.features.levels]).toEqual(resting);
		motion.set(false);
		expect(renderer.stats.staticFrame).toBe(false);
		renderer.pushFrame(new Float64Array(8).fill(1));
		renderer.draw();
		expect(gl.named('drawArrays').length).toBeGreaterThanOrEqual(1);
		motion.set(true);
		expect(renderer.features.levels[0]).toBeCloseTo(resting[0]);
		renderer.destroy();
		expect(motion.listeners.size).toBe(0);
	});

	it('steps its backing store down when draws overrun the frame-time budget', () => {
		let clock = 0;
		const { canvas, renderer } = setup({ now: () => (clock += 6) });
		renderer.resize(400, 200, 1);
		const frame = new Float64Array(8).fill(0.5);
		for (let index = 0; index < 40; index += 1) {
			renderer.pushFrame(frame);
			renderer.draw();
		}
		expect(renderer.stats.scale).toBe(0.75);
		expect([canvas.width, canvas.height]).toEqual([300, 150]);
	});

	it('with rAF timestamps, feeds the budget frame intervals, so GPU-bound (late) frames step it down with no CPU cost', () => {
		// The clock only moves between frames: every paint costs 0 ms of CPU, as a real
		// WebGL2 submission nearly does, and only the frame interval can show the GPU.
		// draw(time) gets the rAF timestamp (here the clock): lateness needs it.
		const clock = { t: 0 };
		const { canvas, gl, renderer } = setup({ now: () => clock.t });
		renderer.resize(400, 200, 1);
		const frame = new Float64Array(8).fill(0.5);
		const run = (frames: number, interval: (index: number) => number) => {
			for (let index = 0; index < frames; index += 1) {
				clock.t += interval(index);
				renderer.pushFrame(frame);
				gl.reset();
				const before = renderer.stats.scale;
				renderer.draw(clock.t);
				if (renderer.stats.scale !== before) {
					// The step resizes before it paints: the frame on screen is never the cleared buffer.
					const order = gl.calls.map((call) => call.name);
					expect(order.indexOf('viewport')).toBeGreaterThanOrEqual(0);
					expect(order.indexOf('viewport')).toBeLessThan(order.indexOf('drawArrays'));
					expect(gl.named('uniform2f')[0].args.slice(1)).toEqual([canvas.width, canvas.height]);
				}
			}
		};
		// 60 Hz with scheduling jitter (14 / 19.4 ms), then a pause: nothing counts as late.
		run(300, (index) => (index % 2 ? 19.4 : 14));
		run(1, () => 2000);
		expect(renderer.stats).toMatchObject({ scale: 1 });
		expect(renderer.stats.drawMs).toBe(0);
		// Every frame now takes two refreshes: 14+ ms late each, so it steps down.
		run(40, () => 33.4);
		expect(renderer.stats.scale).toBe(0.75);
		expect([canvas.width, canvas.height]).toEqual([300, 150]);
		// Back on time: a long calm steps it back up.
		run(300, () => 16.7);
		expect(renderer.stats.scale).toBe(1);
		expect([canvas.width, canvas.height]).toEqual([400, 200]);
		// Idle draws (nothing pushed) do not feed the budget.
		const { draws } = renderer.stats;
		for (let index = 0; index < 50; index += 1) {
			clock.t += 100;
			renderer.draw();
		}
		expect(renderer.stats.draws).toBe(draws);
	});

	it('a steady rate from the first frame reads as a slower display and is not stepped down', () => {
		const clock = { t: 0 };
		const { renderer } = setup({ now: () => clock.t });
		renderer.resize(400, 200, 1);
		for (let index = 0; index < 200; index += 1) {
			clock.t += 33.4;
			renderer.pushFrame(new Float64Array(8).fill(0.5));
			renderer.draw(clock.t);
		}
		expect(renderer.stats.scale).toBe(1);
	});

	it('a lasting rate change (60 Hz, then a 30 fps cap) is learnt as the new refresh and recovers', () => {
		// Each paint costs 0.3 ms of CPU, so only the interval can read as over budget.
		const clock = { t: 0 };
		let paintStart = -1;
		const { renderer } = setup({
			now: () => {
				// draw() reads the clock at start and end of a paint: 0.3 ms apart.
				if (paintStart < 0) {
					paintStart = clock.t;
					return clock.t;
				}
				paintStart = -1;
				return clock.t + 0.3;
			},
		});
		renderer.resize(400, 200, 1);
		const frame = new Float64Array(8).fill(0.5);
		const run = (frames: number, interval: number) => {
			for (let index = 0; index < frames; index += 1) {
				clock.t += interval;
				paintStart = -1;
				renderer.pushFrame(frame);
				renderer.draw(clock.t);
			}
		};
		run(600, 16.67);
		expect(renderer.stats.scale).toBe(1);
		run(900, 33.33);
		expect(renderer.stats.scale).toBe(1);
		expect(renderer.stats.drawMs).toBeLessThan(1);
		// The same holds for a variable-refresh display dropping from 120 to 60 Hz.
		run(600, 8.33);
		run(900, 16.67);
		expect(renderer.stats.scale).toBe(1);
	});

	it('one late-starting draw does not become the refresh: 60 Hz with a 7 ms-late draw every 2 s holds scale 1', () => {
		// No rAF timestamp: the clock is read at draw start, which runs 7 ms after its vsync
		// once every 120 frames. That frame's interval is 23.67 ms and the next one 9.67 ms;
		// neither may make on-time frames read as late (with no timestamp, lateness is not
		// measured at all).
		const clock = { t: 0 };
		const { renderer } = setup({ now: () => clock.t });
		renderer.resize(400, 200, 1);
		const frame = new Float64Array(8).fill(0.5);
		for (let index = 0; index < 1800; index += 1) {
			clock.t = index * (1000 / 60) + (index % 120 === 60 ? 7 : 0);
			renderer.pushFrame(frame);
			renderer.draw();
			expect(renderer.stats.scale).toBe(1);
		}
		expect(renderer.stats.drawMs).toBe(0);
	});

	it('without rAF timestamps the budget is CPU time only: recurring late starts and jitter hold scale 1', () => {
		const vsync = 1000 / 60;
		const frame = new Float64Array(8).fill(0.5);
		const random = lcg(65);
		// Recurring late starts: a draw 6 to 10 ms after its vsync every 4 to 15 frames.
		let lateAt = 4;
		const recurring = (index: number) => {
			if (index < lateAt) return 0;
			lateAt = index + 4 + Math.floor(random() * 12);
			return 6 + random() * 4;
		};
		// Uniform jitter: every draw starts 0 to 10 ms after its vsync.
		const jitter = () => random() * 10;
		for (const offset of [recurring, jitter]) {
			const clock = { t: 0 };
			const { renderer } = setup({ now: () => clock.t });
			renderer.resize(400, 200, 1);
			for (let index = 0; index < 3000; index += 1) {
				clock.t = index * vsync + offset(index);
				renderer.pushFrame(frame);
				renderer.draw();
				expect(renderer.stats.scale).toBe(1);
			}
			expect(renderer.stats.drawMs).toBe(0);
		}
		// The cost of that: GPU-bound frames (two refreshes each, 0 ms of CPU) go unseen.
		const clock = { t: 0 };
		const { renderer } = setup({ now: () => clock.t });
		renderer.resize(400, 200, 1);
		for (let index = 0; index < 600; index += 1) {
			clock.t += index < 200 ? vsync : 2 * vsync;
			renderer.pushFrame(frame);
			renderer.draw();
		}
		expect(renderer.stats.scale).toBe(1);
	});

	it('with exact rAF timestamps the same recurring late starts and jitter hold scale 1', () => {
		const vsync = 1000 / 60;
		const frame = new Float64Array(8).fill(0.5);
		const random = lcg(66);
		let lateAt = 4;
		const recurring = (index: number) => {
			if (index < lateAt) return 0;
			lateAt = index + 4 + Math.floor(random() * 12);
			return 6 + random() * 4;
		};
		const jitter = () => random() * 10;
		for (const offset of [recurring, jitter]) {
			const clock = { t: 0 };
			const { renderer } = setup({ now: () => clock.t });
			renderer.resize(400, 200, 1);
			for (let index = 0; index < 3000; index += 1) {
				clock.t = index * vsync + offset(index);
				renderer.pushFrame(frame);
				renderer.draw(index * vsync);
				expect(renderer.stats.scale).toBe(1);
			}
			expect(renderer.stats.drawMs).toBe(0);
		}
	});

	it('GPU-bound from the first frame, with occasional fast frames, steps down and stays down (resets are rate-limited)', () => {
		// The verifier's pattern, timestamped: 33 ms frames at full size with one 16.7 ms
		// frame every 13 to 17 (and, sparser, every 15 to 19), and 60 fps once stepped down
		// to 0.75 or below. The sparser one never stepped down on fc8c3f6: each time a fast
		// frame left the ring the estimate rose 1.5 times, and the reset that followed kept
		// the budget from ever seeing 30 frames over.
		const vsync = 1000 / 60;
		const frame = new Float64Array(8).fill(0.5);
		const frames = 6000;
		for (const every of [13, 15]) {
			const random = lcg(67);
			const { renderer } = setup({ now: () => 0 });
			renderer.resize(400, 200, 1);
			let time = 0;
			let fastAt = every;
			let below = 0;
			let rises = 0;
			for (let index = 0; index < frames; index += 1) {
				let interval = vsync;
				if (renderer.stats.scale === 1) {
					if (index >= fastAt) fastAt = index + every + Math.floor(random() * 5);
					else interval = 33;
				}
				time += interval;
				const before = renderer.stats.scale;
				renderer.pushFrame(frame);
				renderer.draw(time);
				if (renderer.stats.scale > before) rises += 1;
				if (renderer.stats.scale < 1) below += 1;
			}
			expect(below / frames).toBeGreaterThan(0.7);
			// Each return to full size is the calm recovery (240 frames), not reset churn.
			expect(rises).toBeLessThan(frames / 240 + 2);
		}
	});

	it('a throttled or hidden tab (200 ms intervals) is a gap, not lateness', () => {
		const vsync = 1000 / 60;
		const { renderer } = setup({ now: () => 0 });
		renderer.resize(400, 200, 1);
		const frame = new Float64Array(8).fill(0.5);
		let time = 0;
		const run = (frames: number, interval: (index: number) => number) => {
			for (let index = 0; index < frames; index += 1) {
				time += interval(index);
				renderer.pushFrame(frame);
				renderer.draw(time);
				expect(renderer.stats.scale).toBe(1);
			}
		};
		run(300, () => vsync);
		// A background tab throttled to 5 fps, then on and off at 200 ms.
		run(60, () => 200);
		run(300, (index) => (index % 3 ? vsync : 200));
		run(300, () => vsync);
		expect(renderer.stats.drawMs).toBe(0);
	});

	it('a start-up burst of short intervals does not set the refresh estimate', () => {
		const vsync = 1000 / 60;
		const { renderer } = setup({ now: () => 0 });
		renderer.resize(400, 200, 1);
		const frame = new Float64Array(8).fill(0.5);
		let time = 0;
		// 20 first frames 5 to 8 ms apart (the first callbacks after a mount), then 60 Hz.
		for (let index = 0; index < 600; index += 1) {
			time += index < 20 ? 5 + (index % 4) : vsync;
			renderer.pushFrame(frame);
			renderer.draw(time);
			expect(renderer.stats.scale).toBe(1);
		}
		expect(renderer.stats.drawMs).toBe(0);
	});

	it('draw(time) measures intervals from the rAF timestamp, not from the clock at draw start', () => {
		const vsync = 1000 / 60;
		const frame = new Float64Array(8).fill(0.5);
		// Draw starts wander 0 to 9 ms after vsync; the timestamps are exact: never late.
		const jitter = { t: 0 };
		const { renderer: steady } = setup({ now: () => jitter.t });
		steady.resize(400, 200, 1);
		for (let index = 0; index < 1200; index += 1) {
			jitter.t = index * vsync + ((index * 7) % 10);
			steady.pushFrame(frame);
			steady.draw(index * vsync);
			expect(steady.stats.scale).toBe(1);
		}
		// The clock never moves (an interval of 0 to it); the timestamps show every frame
		// taking two refreshes, so the GPU-bound frames still step the store down.
		const frozen = setup({ now: () => 0 });
		frozen.renderer.resize(400, 200, 1);
		let time = 0;
		for (let index = 0; index < 200; index += 1) {
			time += vsync;
			frozen.renderer.pushFrame(frame);
			frozen.renderer.draw(time);
		}
		expect(frozen.renderer.stats.scale).toBe(1);
		for (let index = 0; index < 40; index += 1) {
			time += 2 * vsync;
			frozen.renderer.pushFrame(frame);
			frozen.renderer.draw(time);
		}
		expect(frozen.renderer.stats.scale).toBe(0.75);
		expect([frozen.canvas.width, frozen.canvas.height]).toEqual([300, 150]);
	});

	it('a learnt rate change returns the store to full size at once, and a GPU-bound burst after it still steps down', () => {
		const clock = { t: 0 };
		const { canvas, renderer } = setup({ now: () => clock.t });
		renderer.resize(400, 200, 1);
		const frame = new Float64Array(8).fill(0.5);
		const scales: number[] = [];
		const run = (frames: number, interval: number) => {
			for (let index = 0; index < frames; index += 1) {
				clock.t += interval;
				renderer.pushFrame(frame);
				renderer.draw(clock.t);
				scales.push(renderer.stats.scale);
			}
		};
		run(600, 16.67);
		scales.length = 0;
		// A 30 fps cap: read as lateness (stepping down) until it is learnt, about 120
		// frames in, and then back to full size in the same draw, not 480+ calm frames later.
		run(130, 33.33);
		expect(Math.min(...scales)).toBeLessThan(1);
		expect(renderer.stats.scale).toBe(1);
		expect([canvas.width, canvas.height]).toEqual([400, 200]);
		scales.length = 0;
		run(300, 33.33);
		expect(Math.min(...scales)).toBe(1);
		// Against the learnt 30 fps refresh, frames taking two of its refreshes step down.
		run(40, 66.67);
		expect(renderer.stats.scale).toBeLessThan(1);
	});

	it('viewport and u_resolution follow the drawing buffer when the browser clamps it', () => {
		const { canvas, gl, renderer } = setup();
		gl.maxDrawingBuffer = 4096;
		renderer.resize(3000, 1000, 2);
		expect([canvas.width, canvas.height]).toEqual([6000, 2000]);
		expect(gl.named('viewport').at(-1)!.args).toEqual([0, 0, 4096, 2000]);
		expect(gl.named('uniform2f').at(-1)!.args.slice(1)).toEqual([4096, 2000]);
	});

	it('clear() returns to silence and repaints at once; destroy() frees GL and unhooks', () => {
		const { canvas, gl, renderer } = setup();
		renderer.resize(10, 10, 1);
		renderer.pushFrame(new Float64Array(8).fill(1));
		gl.reset();
		renderer.clear();
		expect(renderer.features.energy).toBe(0);
		expect(gl.named('drawArrays')).toHaveLength(1);
		renderer.destroy();
		expect(gl.named('deleteProgram')).toHaveLength(1);
		expect(gl.named('deleteTexture')).toHaveLength(1);
		expect(canvas.listeners.get('webglcontextlost')!.size).toBe(0);
		expect(canvas.listeners.get('webglcontextrestored')!.size).toBe(0);
		// The context itself is released, after the GL objects, so remounts do not pile up.
		expect(gl.named('loseContext')).toHaveLength(1);
		expect(gl.calls.findIndex((call) => call.name === 'loseContext')).toBeGreaterThan(
			gl.calls.findIndex((call) => call.name === 'deleteTexture'),
		);
		gl.reset();
		renderer.pushFrame(new Float64Array(8));
		renderer.draw();
		renderer.resize(20, 20, 1);
		expect(gl.calls).toEqual([]);
	});

	it('a scripted compile failure throws from the constructor (the factory turns it into null)', () => {
		const canvas = new FakeCanvas();
		const gl = canvas.getContext('webgl2') as FakeGL;
		gl.failCompile = true;
		expect(() => new WebGL2RingRenderer(asGL(gl), { bins: 4, reducedMotion: false })).toThrow(/compile/);
		const other = new FakeCanvas();
		const otherGl = other.getContext('webgl2') as FakeGL;
		otherGl.failLink = true;
		expect(createWebGL2RingRenderer(other as unknown as ContextSource, { bins: 4, reducedMotion: false })).toBeNull();
		// The half-built context is released rather than left live on the host canvas.
		expect(otherGl.named('loseContext')).toHaveLength(1);
	});
});

describe('Canvas2D ring renderer (1.1.0)', () => {
	const make = (reducedMotion = false) => {
		const ctx = new FakeContext2D({ width: 100, height: 50 });
		const renderer = new Canvas2DRingRenderer(ctx as unknown as RingCanvas2D, {
			bins: 4,
			palette: 'grayscale',
			reducedMotion,
		});
		return { ctx, renderer };
	};

	it('fills the background and strokes two mirrored rings (peaks, then levels)', () => {
		const { ctx, renderer } = make();
		renderer.resize(100, 50, 1);
		expect(ctx.ops[0]).toBe('fill rgb(12 12 12) 0,0 100x50');
		expect(ctx.ops.filter((op) => op === 'begin')).toHaveLength(2);
		expect(ctx.ops.filter((op) => op.startsWith('stroke'))).toHaveLength(2);
		// 4 bands mirrored: 1 move + 3 lines + 4 mirrored lines per ring.
		const firstRing = ctx.ops.slice(1, ctx.ops.indexOf('close'));
		expect(firstRing.filter((op) => op.startsWith('line'))).toHaveLength(7);
		// The bottom point sits straight below the centre (low bands at the bottom).
		expect(firstRing[1]).toBe('move 50.0,35.0');
	});

	it('paints only when something changed, and only once under reduced motion', () => {
		const { ctx, renderer } = make(true);
		renderer.resize(100, 50, 2);
		expect([ctx.canvas.width, ctx.canvas.height]).toEqual([200, 100]);
		ctx.ops.length = 0;
		renderer.pushFrame([1, 1, 1, 1]);
		renderer.draw();
		expect(ctx.ops).toEqual([]);
		expect(renderer.stats).toMatchObject({ kind: 'canvas2d', staticFrame: true, lost: false, failed: false });
	});

	it('steps its backing store down on late frames and repaints at the new size in the same draw', () => {
		const clock = { t: 0 };
		const ctx = new FakeContext2D({ width: 100, height: 50 });
		const renderer = new Canvas2DRingRenderer(ctx as unknown as RingCanvas2D, {
			bins: 4,
			palette: 'grayscale',
			reducedMotion: false,
			now: () => clock.t,
		});
		renderer.resize(400, 200, 1);
		// Past the 30-interval warm-up and the 30 intervals lateness waits for.
		for (let index = 0; index < 70; index += 1) {
			clock.t += 16.7;
			renderer.pushFrame([0.5, 0.5, 0.5, 0.5]);
			renderer.draw(clock.t);
		}
		let stepped: string[] = [];
		for (let index = 0; index < 40 && renderer.stats.scale === 1; index += 1) {
			clock.t += 50;
			renderer.pushFrame([0.5, 0.5, 0.5, 0.5]);
			ctx.ops.length = 0;
			renderer.draw(clock.t);
			stepped = [...ctx.ops];
		}
		expect(renderer.stats.scale).toBe(0.75);
		expect([ctx.canvas.width, ctx.canvas.height]).toEqual([300, 150]);
		expect(stepped[0]).toBe('fill rgb(12 12 12) 0,0 300x150');
	});

	it('follows reduced motion live, and destroy() unhooks and stops painting', () => {
		const motion = new FakeMotion(false);
		const ctx = new FakeContext2D({ width: 100, height: 50 });
		const renderer = new Canvas2DRingRenderer(ctx as unknown as RingCanvas2D, {
			bins: 4,
			palette: 'grayscale',
			reducedMotion: motion,
		});
		renderer.resize(100, 50, 1);
		renderer.pushFrame([1, 1, 1, 1]);
		renderer.draw();
		expect(renderer.stats.staticFrame).toBe(false);
		const resting = new Canvas2DRingRenderer(new FakeContext2D({ width: 1, height: 1 }) as unknown as RingCanvas2D, {
			bins: 4,
			reducedMotion: true,
		}).features.levels;
		ctx.ops.length = 0;
		motion.set(true);
		// The switch repaints the resting frame at once and ignores frames from then on.
		expect(renderer.stats.staticFrame).toBe(true);
		expect(ctx.ops[0]).toMatch(/^fill /);
		expect([...renderer.features.levels]).toEqual([...resting]);
		ctx.ops.length = 0;
		renderer.pushFrame([1, 1, 1, 1]);
		renderer.draw();
		expect(ctx.ops).toEqual([]);
		motion.set(false);
		expect(renderer.stats.staticFrame).toBe(false);
		renderer.destroy();
		expect(motion.listeners.size).toBe(0);
		ctx.ops.length = 0;
		renderer.pushFrame([1, 1, 1, 1]);
		renderer.draw();
		renderer.resize(200, 100, 1);
		renderer.clear();
		expect(ctx.ops).toEqual([]);
	});
});

describe('renderer selection (1.1.0)', () => {
	it('prefers WebGL2 when supported and leaves the canvas free for Canvas2D when not', () => {
		const glCanvas = new FakeCanvas();
		const webgl = createSpectrumRenderer(glCanvas as unknown as ContextSource, {
			bins: 4,
			reducedMotion: false,
			supported: () => true,
		});
		expect(webgl?.kind).toBe('webgl2');

		const plain = new FakeCanvas();
		plain.ctx2d = new FakeContext2D(plain);
		const fallback = createSpectrumRenderer(plain as unknown as ContextSource, {
			bins: 4,
			reducedMotion: false,
			supported: () => false,
		});
		expect(fallback?.kind).toBe('canvas2d');
		expect(plain.contexts).toEqual(['2d']);

		const forced = new FakeCanvas();
		forced.ctx2d = new FakeContext2D(forced);
		expect(
			createSpectrumRenderer(forced as unknown as ContextSource, {
				bins: 4,
				prefer: 'canvas2d',
				reducedMotion: false,
				supported: () => true,
			})?.kind,
		).toBe('canvas2d');
		expect(createCanvas2DRingRenderer(new FakeCanvas() as unknown as ContextSource, { bins: 4 })).toBeNull();
	});

	it('returns null when WebGL2 construction fails on a probed host canvas; a fresh canvas takes Canvas2D', () => {
		const host = new FakeCanvas();
		(host.getContext('webgl2') as FakeGL).failLink = true;
		host.contexts.length = 0;
		const renderer = createSpectrumRenderer(host as unknown as ContextSource, {
			bins: 4,
			reducedMotion: false,
			supported: () => true,
		});
		// The host canvas is bound to WebGL2 now, so it cannot give the 2D fallback.
		expect(renderer).toBeNull();
		expect(host.contexts).toEqual(['webgl2', '2d']);
		expect(host.gl!.named('loseContext')).toHaveLength(1);
		const fresh = new FakeCanvas();
		fresh.ctx2d = new FakeContext2D(fresh);
		const fallback = createCanvas2DRingRenderer(fresh as unknown as ContextSource, { bins: 4, reducedMotion: false });
		expect(fallback?.kind).toBe('canvas2d');
		// The factories' return type carries stats, with no cast.
		expect(fallback?.stats.kind).toBe('canvas2d');
	});

	it('webgl2Supported probes a throwaway canvas: compile and link, then release it', () => {
		const probe = new FakeCanvas();
		expect(webgl2Supported(() => probe as unknown as ContextSource)).toBe(true);
		expect(probe.gl!.named('linkProgram')).toHaveLength(1);
		expect(probe.gl!.named('loseContext')).toHaveLength(1);
		const none = new FakeCanvas();
		none.webgl2 = false;
		expect(webgl2Supported(() => none as unknown as ContextSource)).toBe(false);
		const broken = new FakeCanvas();
		(broken.getContext('webgl2') as FakeGL).failCompile = true;
		expect(webgl2Supported(() => broken as unknown as ContextSource)).toBe(false);
		expect(webgl2Supported(() => null)).toBe(false);
		// Node has neither document nor OffscreenCanvas.
		expect(webgl2Supported()).toBe(false);
	});

	it('webgl2Supported memoises a default-probe success and retries a failure', async () => {
		vi.resetModules();
		const fresh = await import('../../src/render/create.js');
		let working = false;
		const createElement = vi.fn(() => {
			const canvas = new FakeCanvas();
			canvas.webgl2 = working;
			return canvas;
		});
		vi.stubGlobal('document', { createElement });
		try {
			expect(fresh.webgl2Supported()).toBe(false);
			expect(fresh.webgl2Supported()).toBe(false);
			// A failure is not memoised: each call probes again.
			expect(createElement).toHaveBeenCalledTimes(2);
			working = true;
			expect(fresh.webgl2Supported()).toBe(true);
			expect(createElement).toHaveBeenCalledTimes(3);
			// A success is: no further throwaway canvases.
			working = false;
			expect(fresh.webgl2Supported()).toBe(true);
			expect(fresh.webgl2Supported()).toBe(true);
			expect(createElement).toHaveBeenCalledTimes(3);
			// An injected probe bypasses the memo.
			const none = new FakeCanvas();
			none.webgl2 = false;
			expect(fresh.webgl2Supported(() => none as unknown as ContextSource)).toBe(false);
		} finally {
			vi.unstubAllGlobals();
			vi.resetModules();
		}
	});

	it('ships on its own @xoxd/spectrogram/render subpath, not through /core or the root', () => {
		const entry = render as Record<string, unknown>;
		expect(typeof entry.createWebGL2RingRenderer).toBe('function');
		expect(typeof entry.createSpectrumRenderer).toBe('function');
		expect(typeof entry.webgl2Supported).toBe('function');
		expect(entry.RENDER_API_VERSION).toBe(1);
		// WebGL plumbing stays internal (not semver-frozen public API).
		for (const internal of ['GL_ATTRIBUTES', 'createRingResources', 'linkRingProgram', 'PaintCost'])
			expect(entry[internal]).toBeUndefined();
		// A host that imports the root statically and this entry dynamically must get the
		// renderer in its own lazy chunk, so neither /core nor the root may re-export it.
		const coreEntry = core as Record<string, unknown>;
		expect(coreEntry.createWebGL2RingRenderer).toBeUndefined();
		expect(coreEntry.RENDER_API_VERSION).toBeUndefined();
		// The root entry imports .svelte files (no Svelte plugin under this vitest), so it is
		// checked as text.
		const index = readFileSync(new URL('../../src/index.ts', import.meta.url), 'utf8');
		expect(index).toMatch(/^export \* from '\.\/core\/index\.js';$/m);
		expect(index).not.toMatch(/\.\/render\//);
		const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
		expect(pkg.exports['./render']).toEqual({
			types: './dist/render/index.d.ts',
			default: './dist/render/index.js',
		});
	});
});
