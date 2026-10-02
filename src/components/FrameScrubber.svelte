<script module lang="ts">
	/*
	 * FrameScrubber (design §5.2): one frame at a time through
	 * sample -> frame -> Hann window -> |FFT|^2 / sum(w)^2 in dB.
	 *
	 * The pure helpers below are exported so tests (and the fallback renderer) can hold
	 * them to the committed Ruby fixtures without a DOM. They are local to this file on
	 * purpose: shared parts (parts/Axis, parts/StaticNote) are other lanes' files.
	 *
	 * Plots are SVG, not canvas: three line/stem panels of at most 512 points, so server
	 * rendering and PDF capture produce the same picture with no paint step.
	 */
	import {
		SIGNAL_DEFAULT,
		binCount,
		decibel,
		frameAt,
		frameCount,
		frameTime,
		plan,
		resample,
		rfftPower,
		type SignalConfig,
		staticQuery,
	} from '../core/index.js';

	/** docs/research/dft-frame-2026-09-30.json (scripts/signal/ruby_figures.rb), or the same shape. */
	export interface FrameReference {
		frame_index: number;
		values_db: number[];
		offset_samples?: number;
		centre_seconds?: number;
		input?: { sha256?: string };
		peaks_above_minus_40_db?: { bin: number; hz: number; db: number }[];
	}

	export interface FramePeak {
		bin: number;
		hz: number;
		db: number;
	}

	export interface FrameView {
		index: number;
		count: number;
		offset: number;
		startMs: number;
		endMs: number;
		centreSeconds: number;
		windowed: boolean;
		/** frameLength raw samples. */
		raw: Float64Array;
		/** The window applied (Hann, or ones when rectangular). */
		taper: Float64Array;
		/** nFft samples: raw x taper, zero-padded at the end. */
		frame: Float64Array;
		/** nFft/2+1 bins of |X|^2 / sum(Hann)^2. */
		power: Float64Array;
		/** 10 log10(max(power, floor)). */
		db: Float64Array;
		peaks: FramePeak[];
		floorBins: number;
	}

	export interface FrameScrubberStatus {
		engine: 'main';
		mode: 'live' | 'static';
		frame: number;
		frames: number;
		sampleRateHz: number;
		resampledFromHz: number | null;
		maxDeltaDb: number | null;
	}

	export const PEAK_THRESHOLD_DB = -40;

	export const clampFrame = (index: number, count: number) =>
		count <= 0 ? 0 : Math.max(0, Math.min(count - 1, Math.trunc(Number.isFinite(index) ? index : 0)));

	/** Local maxima above `threshold` dB (>= left neighbour, > right neighbour; edges compare one side). */
	export function localPeaks(db: ArrayLike<number>, binHz: number, threshold = PEAK_THRESHOLD_DB): FramePeak[] {
		const peaks: FramePeak[] = [];
		for (let bin = 0; bin < db.length; bin += 1) {
			const value = db[bin];
			if (!(value > threshold)) continue;
			const left = bin > 0 ? db[bin - 1] : -Infinity;
			const right = bin < db.length - 1 ? db[bin + 1] : -Infinity;
			if (value >= left && value > right) peaks.push({ bin, hz: bin * binHz, db: value });
		}
		return peaks;
	}

	/** Everything the three panels draw, for frame `index` of `samples` (already at cfg.sampleRate). */
	export function frameView(
		samples: ArrayLike<number>,
		cfg: SignalConfig,
		index: number,
		windowed = true,
	): FrameView | null {
		const count = frameCount(samples.length, cfg);
		if (count === 0) return null;
		const at = clampFrame(index, count);
		const offset = at * cfg.hop;
		const raw = Float64Array.from({ length: cfg.frameLength }, (_, n) => Number(samples[offset + n] ?? 0));
		const taper = windowed ? Float64Array.from(plan(cfg).window) : new Float64Array(cfg.frameLength).fill(1);
		const frame = frameAt(samples, offset, cfg, { window: windowed });
		// Same scale either way (sum(Hann)^2), so switching the window off shows leakage, not a level jump.
		const power = rfftPower(frame, cfg, new Float64Array(binCount(cfg)));
		const db = Float64Array.from(power, (value) => decibel(value, cfg.floor));
		let floorBins = 0;
		for (const value of power) if (value <= cfg.floor) floorBins += 1;
		return {
			index: at,
			count,
			offset,
			startMs: (offset / cfg.sampleRate) * 1000,
			endMs: ((offset + cfg.frameLength) / cfg.sampleRate) * 1000,
			centreSeconds: frameTime(offset, cfg),
			windowed,
			raw,
			taper,
			frame,
			power,
			db,
			peaks: localPeaks(db, cfg.sampleRate / cfg.nFft),
			floorBins,
		};
	}

	/** Largest |ours - Ruby| in dB over the bins, or null when lengths differ. */
	export function maxDeltaDb(db: ArrayLike<number>, reference: ArrayLike<number>): number | null {
		if (db.length !== reference.length) return null;
		let worst = 0;
		for (let bin = 0; bin < db.length; bin += 1) worst = Math.max(worst, Math.abs(db[bin] - reference[bin]));
		return worst;
	}

	export type ScrubAction =
		| { kind: 'frame'; frame: number }
		| { kind: 'toggle-window' }
		| { kind: 'toggle-play' }
		| null;

	/** Key -> action (design §5.2 keys). Escape is never handled: it must reach the deck. */
	export function scrubKey(key: string, shift: boolean, frame: number, count: number): ScrubAction {
		const step = shift ? 10 : 1;
		switch (key) {
			case 'ArrowLeft':
				return { kind: 'frame', frame: clampFrame(frame - step, count) };
			case 'ArrowRight':
				return { kind: 'frame', frame: clampFrame(frame + step, count) };
			case 'Home':
				return { kind: 'frame', frame: 0 };
			case 'End':
				return { kind: 'frame', frame: clampFrame(count - 1, count) };
			case 'w':
			case 'W':
				return { kind: 'toggle-window' };
			case ' ':
			case 'Spacebar':
				return { kind: 'toggle-play' };
			default:
				return null;
		}
	}

	export function parseReference(value: unknown): FrameReference | null {
		if (!value || typeof value !== 'object') return null;
		const candidate = value as Partial<FrameReference>;
		if (!Number.isInteger(candidate.frame_index) || !Array.isArray(candidate.values_db)) return null;
		if (!candidate.values_db.every((entry) => typeof entry === 'number' && Number.isFinite(entry))) return null;
		return candidate as FrameReference;
	}

	// ---- SVG geometry (viewBox units; the figure is about 1:1 with Reveal's 1440 design px) ----
	export const PLOT = { width: 1200, height: 170, left: 120, right: 24, top: 14, bottom: 124 } as const;
	const fx = (value: number) => (Math.round(value * 100) / 100).toString();
	const xAt = (index: number, length: number) =>
		PLOT.left + (length <= 1 ? 0 : (index / (length - 1)) * (PLOT.width - PLOT.left - PLOT.right));
	const yAt = (value: number, low: number, high: number) => {
		const t = high === low ? 0.5 : (value - low) / (high - low);
		return PLOT.bottom - Math.max(0, Math.min(1, t)) * (PLOT.bottom - PLOT.top);
	};

	/** Polyline path of `values` over [low, high], x spread across `length` slots. */
	export function linePath(values: ArrayLike<number>, low: number, high: number, length = values.length): string {
		let d = '';
		for (let index = 0; index < values.length; index += 1)
			d += `${index === 0 ? 'M' : 'L'}${fx(xAt(index, length))} ${fx(yAt(values[index], low, high))}`;
		return d;
	}

	/** One stem per bin from `low` up to the value. */
	export function stemPath(values: ArrayLike<number>, low: number, high: number): string {
		let d = '';
		const base = fx(yAt(low, low, high));
		for (let index = 0; index < values.length; index += 1)
			d += `M${fx(xAt(index, values.length))} ${base}V${fx(yAt(values[index], low, high))}`;
		return d;
	}

	export const xFor = xAt;
	export const yFor = yAt;

	export const fmtMs = (ms: number) => ms.toFixed(1);
	export const fmtDb = (db: number) => (db < 0 ? `−${Math.abs(db).toFixed(1)}` : db.toFixed(1));
	export const fmtDelta = (delta: number) => (delta === 0 ? '0' : delta.toExponential(1).replace('-', '−'));
	export const fmtKhz = (hz: number) => (hz % 1000 === 0 ? `${hz / 1000}` : (hz / 1000).toFixed(1));
</script>

<script lang="ts">
	import { untrack, type Snippet } from 'svelte';

	interface Props {
		samples: Float32Array;
		sampleRate: number;
		config?: SignalConfig;
		/** $bindable frame index. */
		frame?: number;
		/** $bindable; false shows rectangular-window leakage. */
		window?: boolean;
		/** Ruby frame JSON (dft-frame shape) or a URL to it; overlaid when its frame is selected. */
		reference?: string | FrameReference;
		onFrameChange?: (index: number, power: Float64Array) => void;
		onReady?: () => void;
		onError?: (message: string) => void;
		mode?: 'auto' | 'live' | 'static';
		/** Deterministic render from `samples` and an object `reference`: no playback, no fetch. */
		static?: boolean;
		/** Accepted for the shared contract; one 512-point frame is computed on the main thread. */
		compute?: 'worker' | 'main';
		caption?: Snippet;
		status?: Snippet<[FrameScrubberStatus]>;
	}

	let {
		samples,
		sampleRate,
		config = SIGNAL_DEFAULT,
		frame = $bindable(0),
		window: windowed = $bindable(true),
		reference,
		onFrameChange,
		onReady,
		onError,
		mode = 'auto',
		static: staticProp = false,
		caption,
		status,
	}: Props = $props();

	const cfg = $derived(config);
	let autoStatic = $state(false);
	let reducedMotion = $state(false);
	const isStatic = $derived(staticProp || mode === 'static' || (mode === 'auto' && autoStatic));

	const resampled = $derived(sampleRate !== cfg.sampleRate);
	const input = $derived(resampled ? resample(samples, sampleRate, cfg.sampleRate) : samples);
	const view = $derived(frameView(input, cfg, frame, windowed));
	const count = $derived(view?.count ?? 0);

	let fetched = $state<FrameReference | null>(null);
	const ref = $derived(typeof reference === 'string' ? fetched : (parseReference(reference) ?? null));
	const onReferenceFrame = $derived(Boolean(view && ref && ref.frame_index === view.index));
	const delta = $derived(
		view && ref && onReferenceFrame && windowed ? maxDeltaDb(view.db, ref.values_db) : null,
	);

	const dbLow = $derived(10 * Math.log10(cfg.floor));
	const amplitude = $derived.by(() => {
		let peak = 0;
		if (view) for (const value of view.raw) peak = Math.max(peak, Math.abs(value));
		return peak > 0 ? peak : 1;
	});
	const binHz = $derived(cfg.sampleRate / cfg.nFft);
	const nyquist = $derived(cfg.sampleRate / 2);
	const khzTicks = $derived(Array.from({ length: Math.floor(nyquist / 1000) + 1 }, (_, k) => k * 1000));
	const binTicks = $derived.by(() => {
		const last = binCount(cfg) - 1;
		return [0, 1, 2, 3, 4].map((q) => Math.round((q * last) / 4));
	});

	const statusValue = $derived<FrameScrubberStatus>({
		engine: 'main',
		mode: isStatic ? 'static' : 'live',
		frame: view?.index ?? 0,
		frames: count,
		sampleRateHz: cfg.sampleRate,
		resampledFromHz: resampled ? sampleRate : null,
		maxDeltaDb: delta,
	});

	const summary = $derived(
		view
			? `Frame ${view.index} of ${count}: samples ${view.offset} to ${view.offset + cfg.frameLength - 1}, ` +
					`${view.windowed ? 'Hann' : 'rectangular'} window, ${view.peaks.length} peaks above ${PEAK_THRESHOLD_DB} dB` +
					(view.peaks.length ? `: ${view.peaks.map((p) => `bin ${p.bin} (${Math.round(p.hz)} Hz, ${fmtDb(p.db)} dB)`).join(', ')}` : '') +
					`, ${view.floorBins} of ${binCount(cfg)} bins on the floor.`
			: `Need at least ${cfg.frameLength} samples for one frame.`,
	);

	// --- effects (client only; server render and the 'static' prop draw from props alone) ---
	let readied = false;
	$effect(() => {
		if (mode === 'auto') {
			const query = globalThis.location?.search ?? '';
			autoStatic = staticQuery(query);
		}
		reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
		if (!readied) {
			readied = true;
			onReady?.();
		}
	});

	$effect(() => {
		if (typeof reference !== 'string' || isStatic) return;
		const url = reference;
		let live = true;
		fetch(url)
			.then((response) => {
				if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
				return response.json();
			})
			.then((json) => {
				if (!live) return;
				const parsed = parseReference(json);
				if (!parsed) throw new Error(`${url}: not a frame reference (frame_index, values_db)`);
				fetched = parsed;
			})
			.catch((error: unknown) => live && onError?.(error instanceof Error ? error.message : String(error)));
		return () => {
			live = false;
		};
	});

	$effect(() => {
		if (view) onFrameChange?.(view.index, view.power);
	});

	let playing = $state(false);
	$effect(() => {
		if (!playing || isStatic) return;
		// Only `playing` restarts the clock; frame updates below must not.
		const { from, last, framesPerMs } = untrack(() => ({
			from: view?.index ?? 0,
			last: count - 1,
			framesPerMs: cfg.sampleRate / cfg.hop / 1000,
		}));
		const start = performance.now();
		let handle = 0;
		const tick = (now: number) => {
			const next = Math.min(last, from + Math.floor((now - start) * framesPerMs));
			if (next !== frame) frame = next;
			if (next >= last) playing = false;
			else handle = requestAnimationFrame(tick);
		};
		handle = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(handle);
	});

	function apply(action: ScrubAction) {
		if (!action) return;
		if (action.kind === 'frame') {
			playing = false;
			frame = action.frame;
		} else if (action.kind === 'toggle-window') windowed = !windowed;
		else if (isStatic) return;
		else if (reducedMotion) frame = clampFrame((view?.index ?? 0) + 1, count);
		else playing = !playing;
	}

	const NATIVE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

	function onkeydown(event: KeyboardEvent) {
		if (event.isComposing || event.defaultPrevented || event.key === 'Escape') return;
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const target = event.target as HTMLElement | null;
		const inRange = target?.matches?.('input[type="range"]') ?? false;
		const onButton = target?.matches?.('button') ?? false;
		// Inner controls keep their native keys; we only stop them reaching Reveal.
		if ((inRange && NATIVE_KEYS.has(event.key)) || (onButton && (event.key === ' ' || event.key === 'Enter'))) {
			event.stopPropagation();
			return;
		}
		const action = scrubKey(event.key, event.shiftKey, view?.index ?? 0, count);
		if (!action) return;
		event.preventDefault();
		event.stopPropagation();
		apply(action);
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="frame-scrubber card preset-outlined-surface-200-800 p-4"
	role="group"
	aria-label="Frame scrubber: one frame through window and FFT"
	tabindex="0"
	data-mode={isStatic ? 'static' : 'live'}
	data-frame={view?.index ?? 0}
	data-window={windowed ? 'hann' : 'rectangular'}
	{onkeydown}
>
	{#if !view}
		<p class="fs-text">{summary}</p>
	{:else}
		<div class="fs-controls">
			<label class="fs-text fs-slider">
				<span>frame <strong data-testid="frame-index">{view.index}</strong> / {count - 1}</span>
				<input
					class="input"
					type="range"
					min="0"
					max={count - 1}
					step="1"
					value={view.index}
					aria-label="Frame index"
					aria-valuetext={`frame ${view.index}, centre ${fmtMs(view.centreSeconds * 1000)} ms`}
					oninput={(event) => {
						playing = false;
						frame = Number((event.currentTarget as HTMLInputElement).value);
					}}
				/>
			</label>
			<button
				type="button"
				class="btn {windowed ? 'preset-filled-primary-500' : 'preset-tonal'}"
				aria-pressed={windowed}
				onclick={() => (windowed = !windowed)}
			>
				{windowed ? 'Hann window' : 'rectangular window'}
			</button>
			{#if !isStatic}
				<button type="button" class="btn preset-tonal" aria-pressed={playing} onclick={() => apply({ kind: 'toggle-play' })}>
					{playing ? 'pause' : reducedMotion ? 'step' : 'play'}
				</button>
			{/if}
		</div>

		<p class="fs-text fs-readout" data-testid="frame-readout">
			offset {view.offset} samples · {fmtMs(view.startMs)}–{fmtMs(view.endMs)} ms · centre {fmtMs(
				view.centreSeconds * 1000,
			)} ms · {cfg.frameLength} samples at {cfg.sampleRate} Hz
		</p>

		<svg
			class="fs-plot"
			viewBox="0 0 {PLOT.width} {PLOT.height * 3}"
			role="img"
			aria-label={summary}
			data-testid="frame-plot"
		>
			<!-- 1. the frame's samples, with the window overlaid -->
			<g class="fs-panel" data-panel="samples">
				<line class="fs-axis" x1={PLOT.left} x2={PLOT.width - PLOT.right} y1={yFor(0, -amplitude, amplitude)} y2={yFor(0, -amplitude, amplitude)} />
				<path class="fs-trace" d={linePath(view.raw, -amplitude, amplitude)} />
				<path class="fs-window" d={linePath(Array.from(view.taper, (w) => w * amplitude), -amplitude, amplitude)} />
				<path class="fs-window" d={linePath(Array.from(view.taper, (w) => -w * amplitude), -amplitude, amplitude)} />
				<text class="fs-label" x="8" y={PLOT.top + 22}>±{amplitude.toFixed(2)}</text>
				<text class="fs-label" x={PLOT.left} y={PLOT.height - 12}>
					1 · samples n = 0…{cfg.frameLength - 1} ({fmtMs((cfg.frameLength / cfg.sampleRate) * 1000)} ms), dashed: {windowed ? 'Hann' : 'rectangular'} window
				</text>
			</g>

			<!-- 2. windowed frame, zero-padded to nFft -->
			<g class="fs-panel" data-panel="windowed" transform="translate(0 {PLOT.height})">
				<rect
					class="fs-pad"
					x={xFor(cfg.frameLength, cfg.nFft)}
					y={PLOT.top}
					width={xFor(cfg.nFft - 1, cfg.nFft) - xFor(cfg.frameLength, cfg.nFft)}
					height={PLOT.bottom - PLOT.top}
				/>
				<line class="fs-axis" x1={PLOT.left} x2={PLOT.width - PLOT.right} y1={yFor(0, -amplitude, amplitude)} y2={yFor(0, -amplitude, amplitude)} />
				<path class="fs-trace" d={linePath(view.frame, -amplitude, amplitude)} />
				<text class="fs-label" x={xFor(cfg.frameLength, cfg.nFft) + 8} y={PLOT.top + 22}>zero pad {cfg.nFft - cfg.frameLength}</text>
				<text class="fs-label" x={PLOT.left} y={PLOT.height - 12}>
					2 · {windowed ? 'windowed' : 'unwindowed'} frame, n = 0…{cfg.nFft - 1} (FFT size {cfg.nFft} samples)
				</text>
			</g>

			<!-- 3. power spectrum in dB over nFft/2+1 bins -->
			<g class="fs-panel" data-panel="power" transform="translate(0 {PLOT.height * 2})">
				<line class="fs-floor" x1={PLOT.left} x2={PLOT.width - PLOT.right} y1={yFor(dbLow, dbLow, 0)} y2={yFor(dbLow, dbLow, 0)} />
				<line class="fs-floor" x1={PLOT.left} x2={PLOT.width - PLOT.right} y1={yFor(PEAK_THRESHOLD_DB, dbLow, 0)} y2={yFor(PEAK_THRESHOLD_DB, dbLow, 0)} />
				<path class="fs-stems" d={stemPath(view.db, dbLow, 0)} />
				{#if ref && onReferenceFrame && windowed}
					<path class="fs-ruby" data-testid="ruby-overlay" d={linePath(ref.values_db, dbLow, 0, binCount(cfg))} />
				{/if}
				{#each view.peaks as peak (peak.bin)}
					<circle class="fs-peak" cx={xFor(peak.bin, binCount(cfg))} cy={yFor(peak.db, dbLow, 0)} r="7" />
				{/each}
				<text class="fs-label" x="8" y={PLOT.top + 22}>0 dB</text>
				<text class="fs-label" x="8" y={yFor(PEAK_THRESHOLD_DB, dbLow, 0) + 8}>{fmtDb(PEAK_THRESHOLD_DB)}</text>
				<text class="fs-label" x="8" y={PLOT.bottom}>{fmtDb(dbLow)} dB</text>
				{#each khzTicks as hz (hz)}
					<text class="fs-tick" x={xFor(hz / binHz, binCount(cfg))} y={PLOT.bottom + 22} text-anchor="middle">{fmtKhz(hz)}</text>
				{/each}
				<text class="fs-label" x={PLOT.left} y={PLOT.height - 2}>
					3 · |X|²/Σw² in dB, kHz; bins {binTicks.join(', ')} of {binCount(cfg)}, {binHz} Hz per bin
				</text>
			</g>
		</svg>

		<p class="fs-text" data-testid="peak-readout">
			{#if view.peaks.length}
				peaks above {fmtDb(PEAK_THRESHOLD_DB)} dB:
				{#each view.peaks as peak, i (peak.bin)}{i ? '; ' : ' '}bin {peak.bin} ≈ {Math.round(peak.hz)} Hz, {fmtDb(peak.db)} dB{/each}
			{:else}
				no peaks above {fmtDb(PEAK_THRESHOLD_DB)} dB
			{/if}
			· {view.floorBins} of {binCount(cfg)} bins on the {fmtDb(dbLow)} dB floor
		</p>

		{#if ref && onReferenceFrame}
			<p class="fs-text fs-ruby-text" data-testid="ruby-delta">
				{#if delta !== null}
					Ruby (LiveLab::Signal) frame {ref.frame_index}: max |Δ| {fmtDelta(delta)} dB, browser vs Ruby{ref.input?.sha256
						? `, input ${ref.input.sha256.slice(0, 16)}`
						: ''}
				{:else if !windowed}
					Ruby frame {ref.frame_index} is Hann-windowed; press W to compare.
				{:else}
					Ruby frame {ref.frame_index} has {ref.values_db.length} bins, not {binCount(cfg)}: not compared.
				{/if}
			</p>
		{/if}
	{/if}

	{#if status}
		{@render status(statusValue)}
	{:else}
		<p class="fs-status" data-testid="status">
			browser core (main thread){resampled ? ` · resampled from ${sampleRate} Hz to ${cfg.sampleRate} Hz in the browser` : ''}{isStatic
				? ' · static render from the provided buffer'
				: ''}
		</p>
	{/if}
	<p class="fs-legend">keys: ← → frame · Shift+← → ten frames · Home End · W window{isStatic ? '' : ' · Space play'}</p>
	{#if caption}
		<div class="fs-caption">{@render caption()}</div>
	{/if}
</div>

<style>
	.frame-scrubber {
		display: grid;
		gap: 0.5rem;
		color: var(--color-surface-950, #07050a);
		background: var(--color-surface-50, #fdfcfd);
		outline-offset: 4px;
	}
	.frame-scrubber:focus-visible {
		outline: 3px solid var(--color-primary-500, #cc003b);
	}
	.fs-text,
	.fs-status {
		margin: 0;
		font-size: max(24px, 1rem);
		line-height: 1.25;
		font-variant-numeric: tabular-nums;
	}
	.fs-status {
		opacity: 0.8;
	}
	.fs-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
	}
	.fs-slider {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex: 1 1 24rem;
	}
	.fs-slider input {
		flex: 1;
		accent-color: var(--color-primary-500, #cc003b);
	}
	.fs-controls .btn {
		font-size: 24px;
	}
	.fs-plot {
		width: 100%;
		height: auto;
		display: block;
	}
	.fs-plot path,
	.fs-plot line {
		fill: none;
		vector-effect: non-scaling-stroke;
	}
	.fs-trace {
		stroke: currentColor;
		stroke-width: 3;
	}
	.fs-window {
		stroke: var(--color-primary-500, #cc003b);
		stroke-width: 3;
		stroke-dasharray: 10 6;
	}
	.fs-axis {
		stroke: var(--color-surface-400, #8c8592);
		stroke-width: 1;
	}
	.fs-floor {
		stroke: var(--color-surface-400, #8c8592);
		stroke-width: 2;
		stroke-dasharray: 6 6;
	}
	.fs-pad {
		fill: var(--color-surface-200, #e4e0e6);
		opacity: 0.6;
	}
	.fs-stems {
		stroke: currentColor;
		stroke-width: 3;
	}
	.fs-ruby {
		stroke: var(--color-primary-500, #cc003b);
		stroke-width: 3;
		stroke-dasharray: 4 4;
	}
	.fs-peak {
		fill: none;
		stroke: var(--color-primary-500, #cc003b);
		stroke-width: 3;
	}
	.fs-label,
	.fs-tick {
		fill: currentColor;
		font-size: 24px;
		font-variant-numeric: tabular-nums;
	}
	.fs-legend {
		display: none;
		margin: 0;
		font-size: 20px;
		opacity: 0.75;
	}
	:global([data-presenter]) .fs-legend {
		display: block;
	}
	@media (prefers-color-scheme: dark) {
		.frame-scrubber {
			color: var(--color-surface-50, #fdfcfd);
			background: var(--color-surface-950, #07050a);
		}
		.fs-pad {
			fill: var(--color-surface-800, #2a2430);
		}
	}
</style>
