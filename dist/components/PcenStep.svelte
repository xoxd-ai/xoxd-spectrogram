<!--
	PcenStep (design §5.4): log-mel and PCEN side by side, with E, M and PCEN traced over time
	for one band. Ruby (LiveLab::Signal::Pcen.apply) is the measured reference; everything this
	component computes runs in the @xoxd/spectrogram core and is labelled "browser".
-->
<script module lang="ts">
	import {
		PCEN_DEFAULT,
		PcenState,
		SIGNAL_DEFAULT,
		decibel,
		lut,
		melEdges,
		pcenSmoothing,
		type PaletteName,
		type PcenParams,
		type SignalConfig,
		type SpectrogramData,
		staticQuery,
	} from '../core/index.js';

	export type PcenStepInput =
		| { kind: 'payload'; melPower: SpectrogramData }
		| { kind: 'synthetic-burst' }
		| { kind: 'url'; url: string };

	/** The default status line's data; a `status` snippet receives it. */
	export interface PcenStepStatus {
		engine: 'main';
		mode: 'live' | 'static';
		sampleRate: number;
		hop: number;
		frames: number;
		bands: number;
		smoothing: number;
		/** Largest |browser − Ruby| for the shown PCEN, or null when no Ruby values apply. */
		deltaVsRuby: number | null;
		/** What the Δ was measured against. */
		deltaAgainst: string | null;
		source: string;
	}

	/**
	 * docs/research/pcen-step-2026-09-30.json `marks` (Ruby, rounded to 6 places): the synthetic
	 * one-band burst through Pcen.apply at librosa's defaults. Shown as reference ticks.
	 */
	export const PCEN_STEP_MARKS = Object.freeze({
		before: 0.365067,
		onset: 4.643546,
		end_of_burst: 1.309831,
		six_after: 0.021877,
		minimum_after: 0.019484,
		minimum_after_frame: 110,
	});

	/** Frame index of each mark on the synthetic burst. */
	export const PCEN_STEP_MARK_FRAMES = Object.freeze({
		before: 99,
		onset: 100,
		end_of_burst: 109,
		six_after: 115,
		minimum_after: 110,
	});

	const MARK_NAMES = ['before', 'onset', 'end_of_burst', 'six_after', 'minimum_after'] as const;

	/** 200 frames at 1e-6 with frames 100–109 at 1e-4: one band of synthetic mel power, not audio. */
	export function syntheticBurst(): Float64Array[] {
		return Array.from({ length: 200 }, (_, t) => Float64Array.of(t >= 100 && t < 110 ? 1e-4 : 1e-6));
	}

	/** Band-major payload → frame-major mel power. A dB payload is converted back with 10^(dB/10). */
	export function melPowerRows(data: SpectrogramData): { rows: Float64Array[]; fromDb: boolean } {
		const fromDb = data.unit === 'dB' || data.compression === 'db';
		const bands = data.values.length;
		const frames = bands ? data.values[0].length : 0;
		const rows = Array.from({ length: frames }, (_, frame) => {
			const row = new Float64Array(bands);
			for (let band = 0; band < bands; band += 1) {
				const value = data.values[band][frame];
				row[band] = fromDb ? 10 ** (value / 10) : value;
			}
			return row;
		});
		return { rows, fromDb };
	}

	export interface PcenView {
		bands: number;
		frames: number;
		band: number;
		smoothing: number;
		/** Frame-major log-mel dB, 10 log10(max(power, floor)). */
		logMelDb: Float64Array[];
		/** Frame-major PCEN. */
		pcen: Float64Array[];
		/** The selected band over time: E and M in dB re mel power, and PCEN. */
		trace: { energyDb: number[]; memoryDb: number[]; pcen: number[] };
		pcenRange: [number, number];
		peak: { frame: number; value: number };
	}

	export const clampBand = (band: number, bands: number) =>
		Math.max(0, Math.min(Math.max(0, bands - 1), Math.round(Number.isFinite(band) ? band : 0)));

	/** Everything the view draws, from frame-major mel power. Pure; the core does the maths. */
	export function computePcenView(
		melPower: ArrayLike<number>[],
		cfg: SignalConfig,
		params: PcenParams,
		band: number,
	): PcenView {
		const frames = melPower.length;
		const bands = frames ? melPower[0].length : 0;
		const selected = clampBand(band, bands);
		const state = new PcenState(cfg, params);
		const logMelDb: Float64Array[] = [];
		const pcen: Float64Array[] = [];
		const energyDb: number[] = [];
		const memoryDb: number[] = [];
		const trace: number[] = [];
		let high = 0;
		let peak = { frame: 0, value: -Infinity };
		for (let frame = 0; frame < frames; frame += 1) {
			const row = melPower[frame];
			const out = state.step(row);
			pcen.push(out);
			logMelDb.push(Float64Array.from(row as ArrayLike<number>, (value) => decibel(value, cfg.floor)));
			for (let index = 0; index < out.length; index += 1) if (out[index] > high) high = out[index];
			if (!bands) continue;
			energyDb.push(decibel(row[selected], cfg.floor));
			memoryDb.push(decibel((state.memory as Float64Array)[selected] / params.inputScale, cfg.floor));
			trace.push(out[selected]);
			if (out[selected] > peak.value) peak = { frame, value: out[selected] };
		}
		return {
			bands,
			frames,
			band: selected,
			smoothing: pcenSmoothing(cfg, params),
			logMelDb,
			pcen,
			trace: { energyDb, memoryDb, pcen: trace },
			pcenRange: [0, high > 0 ? high : 1],
			peak,
		};
	}

	/** Largest |browser − Ruby mark| on a one-band burst trace. */
	export function burstMarksDelta(trace: ArrayLike<number>): number {
		const after = Array.from(trace).slice(110);
		const minimum = Math.min(...after);
		const ours = {
			before: trace[99],
			onset: trace[100],
			end_of_burst: trace[109],
			six_after: trace[115],
			minimum_after: minimum,
		};
		return Math.max(...MARK_NAMES.map((name) => Math.abs(ours[name] - PCEN_STEP_MARKS[name])));
	}

	export const sameParams = (a: PcenParams, b: PcenParams) =>
		(Object.keys(PCEN_DEFAULT) as (keyof PcenParams)[]).every((key) => a[key] === b[key]);

	/** δ uses a log slider over 0.1–10. */
	export const biasToSlider = (bias: number) => Math.log10(bias);
	export const sliderToBias = (position: number) => Number((10 ** position).toPrecision(4));

	export type ResolvedMode = 'live' | 'static';

	/** 'auto' → static under Reveal's ?print-pdf or with ?static; otherwise live. */
	export function resolveMode(mode: 'auto' | 'live' | 'static', search = ''): ResolvedMode {
		if (mode !== 'auto') return mode;
		return staticQuery(search) ? 'static' : 'live';
	}

	export interface KeyLike {
		key: string;
		altKey?: boolean;
		ctrlKey?: boolean;
		metaKey?: boolean;
		isComposing?: boolean;
		preventDefault(): void;
		stopPropagation(): void;
	}

	/**
	 * The root's keydown. Only R (reset) is ours; the sliders keep their own keys. Escape is never
	 * prevented or stopped, so the deck's capture-phase handler returns focus to the slide.
	 */
	export function handlePcenKey(event: KeyLike, enabled: boolean, reset: () => void): boolean {
		if (!enabled || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return false;
		if (event.key !== 'r' && event.key !== 'R') return false;
		event.preventDefault();
		event.stopPropagation();
		reset();
		return true;
	}

	/** A Ruby reference: a PCEN SpectrogramData payload, or the pcen-step figure JSON. */
	export interface PcenReference {
		/** Band-major PCEN. */
		values: number[][];
		sha: string | null;
		label: string;
	}

	export function readReference(json: unknown): PcenReference | null {
		if (!json || typeof json !== 'object') return null;
		const record = json as Record<string, unknown>;
		const shaField = record.source_sha256;
		let sha: string | null = null;
		if (typeof shaField === 'string') sha = shaField;
		else if (shaField && typeof shaField === 'object') {
			const shas = shaField as Record<string, string>;
			sha = shas['app/services/live_lab/signal/pcen.rb'] ?? Object.values(shas)[0] ?? null;
		}
		if (Array.isArray(record.pcen) && record.figure === 'pcen-step')
			return { values: [record.pcen as number[]], sha, label: 'pcen-step figure' };
		if (Array.isArray(record.values) && Array.isArray((record.values as unknown[])[0]))
			return { values: record.values as number[][], sha, label: 'Ruby payload' };
		return null;
	}

	/** Largest |browser − Ruby| when shapes match, else null. Ruby values are band-major. */
	export function referenceDelta(pcen: Float64Array[], reference: PcenReference): number | null {
		const bands = reference.values.length;
		if (!pcen.length || pcen[0].length !== bands || reference.values[0]?.length !== pcen.length) return null;
		let worst = 0;
		for (let frame = 0; frame < pcen.length; frame += 1)
			for (let band = 0; band < bands; band += 1)
				worst = Math.max(worst, Math.abs(pcen[frame][band] - reference.values[band][frame]));
		return worst;
	}

	const fixed = (value: number, digits: number) => (Number.isFinite(value) ? value.toFixed(digits) : '–');
	export const formatSmoothing = (s: number) => (s >= 0.01 ? s.toFixed(4) : s.toPrecision(3));

	/** Polyline points for a series over [0, width] × [0, height], value range [low, high]. */
	export function polyline(series: ArrayLike<number>, width: number, height: number, low: number, high: number) {
		const span = high - low || 1;
		const step = series.length > 1 ? width / (series.length - 1) : 0;
		const points: string[] = [];
		for (let index = 0; index < series.length; index += 1) {
			const v = Math.max(low, Math.min(high, series[index]));
			points.push(`${fixed(index * step, 1)},${fixed(height - ((v - low) / span) * height, 1)}`);
		}
		return points.join(' ');
	}

	/** Paint frame-major rows as a heat grid: time across, ascending band upward. */
	function paintGrid(
		canvas: HTMLCanvasElement,
		rows: Float64Array[],
		range: [number, number],
		table: Uint8ClampedArray,
		band: number,
		outline: string,
	) {
		const frames = rows.length;
		const bands = frames ? rows[0].length : 0;
		const context = canvas.getContext('2d');
		if (!context || !frames || !bands) return;
		const dpr = globalThis.devicePixelRatio || 1;
		const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
		const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
		if (canvas.width !== width) canvas.width = width;
		if (canvas.height !== height) canvas.height = height;
		const source = document.createElement('canvas');
		source.width = frames;
		source.height = bands;
		const sourceContext = source.getContext('2d');
		if (!sourceContext) return;
		const image = sourceContext.createImageData(frames, bands);
		const [low, high] = range;
		const span = high - low || 1;
		for (let frame = 0; frame < frames; frame += 1)
			for (let b = 0; b < bands; b += 1) {
				const level = Math.round(Math.max(0, Math.min(1, (rows[frame][b] - low) / span)) * 255);
				const at = ((bands - 1 - b) * frames + frame) * 4;
				image.data.set(table.subarray(level * 4, level * 4 + 4), at);
			}
		sourceContext.putImageData(image, 0, 0);
		context.imageSmoothingEnabled = false;
		context.clearRect(0, 0, width, height);
		context.drawImage(source, 0, 0, width, height);
		if (bands > 1) {
			const rowHeight = height / bands;
			context.lineWidth = Math.max(3, 3 * dpr);
			context.strokeStyle = outline;
			context.setLineDash([6 * dpr, 4 * dpr]);
			context.strokeRect(1, (bands - 1 - band) * rowHeight, width - 2, rowHeight);
		}
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		input?: PcenStepInput;
		config?: SignalConfig;
		params?: PcenParams;
		band?: number;
		onParamsChange?: (p: PcenParams, s: number) => void;
		onReady?: () => void;
		mode?: 'auto' | 'live' | 'static';
		palette?: PaletteName;
		compute?: 'worker' | 'main';
		reference?: string | SpectrogramData;
		onError?: (message: string) => void;
		caption?: Snippet;
		status?: Snippet<[PcenStepStatus]>;
	}

	let {
		input = { kind: 'synthetic-burst' },
		config = SIGNAL_DEFAULT,
		params = $bindable({ ...PCEN_DEFAULT }),
		band = 12,
		onParamsChange,
		onReady,
		mode = 'auto',
		palette = 'xoxd',
		// The PCEN recurrence is bands × frames multiply-adds (≈ 4k for 40 × 98): main thread by design.
		compute: _compute = 'main',
		reference,
		onError,
		caption,
		status,
	}: Props = $props();

	const uid = $props.id();

	// svelte-ignore state_referenced_locally
	let selectedBand = $state(band);
	// svelte-ignore state_referenced_locally
	let resolvedMode = $state<ResolvedMode>(mode === 'static' ? 'static' : 'live');
	let fetched = $state<{ rows: Float64Array[]; source: string } | null>(null);
	let loadedReference = $state<PcenReference | null>(null);
	let loadError = $state<string | null>(null);
	let readyFired = false;
	let logCanvas = $state<HTMLCanvasElement>();
	let pcenCanvas = $state<HTMLCanvasElement>();
	let root = $state<HTMLElement>();

	const isStatic = $derived(resolvedMode === 'static');

	function report(message: string) {
		loadError = message;
		onError?.(message);
	}

	/** The input as frame-major mel power plus a one-line source label. */
	const data = $derived.by((): { rows: Float64Array[]; source: string; burst: boolean } | null => {
		if (input.kind === 'synthetic-burst')
			return { rows: syntheticBurst(), source: 'synthetic one-band mel power, not audio', burst: true };
		if (input.kind === 'payload') {
			const { rows, fromDb } = melPowerRows(input.melPower);
			const who = input.melPower.engine === 'ruby' ? 'measured in Ruby' : (input.melPower.engine ?? 'payload');
			return { rows, source: `${who} mel power${fromDb ? ' (from dB)' : ''}`, burst: false };
		}
		return fetched ? { ...fetched, burst: false } : null;
	});

	const view = $derived(data ? computePcenView(data.rows, config, params, selectedBand) : null);
	const smoothing = $derived(pcenSmoothing(config, params));
	const atDefaults = $derived(sameParams(params, PCEN_DEFAULT));
	const inlineReference = $derived(typeof reference === 'object' ? readReference(reference) : null);
	const rubyReference = $derived(inlineReference ?? loadedReference);
	const showMarks = $derived(Boolean(data?.burst && atDefaults && view));

	/** Ruby's own PCEN, when it applies to what is shown (static mode, default params, same shape). */
	const rubyPcen = $derived.by((): Float64Array[] | null => {
		if (!isStatic || !atDefaults || !rubyReference || !view) return null;
		if (referenceDelta(view.pcen, rubyReference) === null) return null;
		return Array.from({ length: view.frames }, (_, frame) =>
			Float64Array.from(rubyReference.values, (row) => row[frame]),
		);
	});
	const shownPcen = $derived(rubyPcen ?? view?.pcen ?? []);
	const shownTrace = $derived(
		view ? (rubyPcen ? rubyPcen.map((row) => row[view.band]) : view.trace.pcen) : [],
	);

	const delta = $derived.by((): { value: number; against: string } | null => {
		if (!view || !atDefaults) return null;
		if (rubyReference) {
			const value = referenceDelta(view.pcen, rubyReference);
			if (value !== null) return { value, against: rubyReference.label };
		}
		if (data?.burst) return { value: burstMarksDelta(view.trace.pcen), against: 'pcen-step marks (6 places)' };
		return null;
	});

	const statusData = $derived<PcenStepStatus>({
		engine: 'main',
		mode: resolvedMode,
		sampleRate: config.sampleRate,
		hop: config.hop,
		frames: view?.frames ?? 0,
		bands: view?.bands ?? 0,
		smoothing,
		deltaVsRuby: delta?.value ?? null,
		deltaAgainst: delta?.against ?? null,
		source: data?.source ?? 'loading',
	});

	const hopMs = $derived((1000 * config.hop) / config.sampleRate);
	const timeConstantFrames = $derived((params.timeConstant * config.sampleRate) / config.hop);
	const durationS = $derived(((view?.frames ?? 0) * config.hop) / config.sampleRate);
	const bandHz = $derived.by(() => {
		if (!view || view.bands !== config.nMels) return null;
		const edges = melEdges(config);
		return { left: edges[view.band], centre: edges[view.band + 1], right: edges[view.band + 2] };
	});
	const gridHeight = $derived(
		!view ? 64 : view.bands <= 40 ? Math.max(64, view.bands * 8) : Math.max(384, view.bands * 3),
	);
	const logRange = $derived<[number, number]>(
		input.kind === 'payload' && input.melPower.compression !== 'power'
			? input.melPower.display_range
			: [10 * Math.log10(Math.max(config.floor, 1e-10)), 0],
	);
	const shownRange = $derived<[number, number]>([
		0,
		Math.max(view?.pcenRange[1] ?? 1, ...(rubyPcen ? rubyPcen.map((row) => Math.max(...row)) : [])),
	]);

	// Trace geometry (SVG viewBox units, rendered on the server too, so the PDF has it).
	const TW = 1000;
	const TH = 150;
	const dbAxis = $derived.by((): [number, number] => {
		if (!view || !view.trace.energyDb.length) return [-100, 0];
		const all = [...view.trace.energyDb, ...view.trace.memoryDb];
		const low = Math.floor(Math.min(...all) / 10) * 10 - 10;
		const high = Math.ceil(Math.max(...all) / 10) * 10 + 10;
		return [low, Math.max(high, low + 20)];
	});
	const markTicks = $derived(
		showMarks && view
			? MARK_NAMES.map((name) => ({
					name,
					frame: PCEN_STEP_MARK_FRAMES[name],
					value: PCEN_STEP_MARKS[name],
					x: (PCEN_STEP_MARK_FRAMES[name] / Math.max(1, view.frames - 1)) * TW,
					y: TH - (PCEN_STEP_MARKS[name] / (shownRange[1] || 1)) * TH,
				}))
			: [],
	);

	function setParams(next: PcenParams) {
		if (isStatic) return;
		params = next;
		onParamsChange?.(next, pcenSmoothing(config, next));
	}

	function setParam(key: 'timeConstant' | 'gain' | 'bias' | 'power', value: number) {
		if (!Number.isFinite(value)) return;
		setParams({ ...params, [key]: value });
	}

	function reset() {
		setParams({ ...PCEN_DEFAULT });
	}

	const onkeydown = (event: KeyboardEvent) => handlePcenKey(event, !isStatic, reset);

	// Resolve 'auto' on the client (Reveal's ?print-pdf, ?static).
	$effect(() => {
		resolvedMode = resolveMode(mode, typeof location === 'undefined' ? '' : location.search);
	});

	$effect(() => {
		selectedBand = band;
	});

	// URL input.
	$effect(() => {
		if (input.kind !== 'url') return;
		const url = input.url;
		let live = true;
		fetched = null;
		fetch(url)
			.then((response) => {
				if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
				return response.json();
			})
			.then((json: unknown) => {
				if (!live) return;
				const record = json as Record<string, unknown>;
				if (Array.isArray(record.energy))
					fetched = {
						rows: (record.energy as number[]).map((value) => Float64Array.of(value)),
						source: `${url} (one band)`,
					};
				else if (Array.isArray(record.values))
					fetched = { rows: melPowerRows(json as SpectrogramData).rows, source: url };
				else throw new Error(`${url}: neither mel power values nor an energy series`);
				const own = readReference(json);
				if (own && !reference && record.figure === 'pcen-step') loadedReference = own;
			})
			.catch((error: unknown) => live && report(error instanceof Error ? error.message : String(error)));
		return () => {
			live = false;
		};
	});

	// Reference URL.
	$effect(() => {
		if (typeof reference !== 'string') return;
		const url = reference;
		let live = true;
		fetch(url)
			.then((response) => {
				if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
				return response.json();
			})
			.then((json: unknown) => {
				if (!live) return;
				loadedReference = readReference(json);
				if (!loadedReference) report(`${url}: not a PCEN reference`);
			})
			.catch((error: unknown) => live && report(error instanceof Error ? error.message : String(error)));
		return () => {
			live = false;
		};
	});

	// Canvases: theme colours read once per paint from the root's custom properties.
	$effect(() => {
		if (!view || !logCanvas || !pcenCanvas || !root) return;
		const style = getComputedStyle(root);
		const outline = style.getPropertyValue('--color-surface-50').trim() || '#fff1f1';
		const table = lut(palette);
		paintGrid(logCanvas, view.logMelDb, logRange, table, view.band, outline);
		paintGrid(pcenCanvas, shownPcen, shownRange, table, view.band, outline);
		if (!readyFired) {
			readyFired = true;
			onReady?.();
		}
	});
</script>

<!-- The focus root: Reveal hands it keys while focused (slideOwnsKeyboard); R is handled here. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	bind:this={root}
	class="pcen-step card"
	role="group"
	data-mode={resolvedMode}
	data-band={view?.band ?? null}
	tabindex="0"
	aria-labelledby="{uid}-title"
	{onkeydown}
>
<figure class="frame">
	<header class="head">
		<h3 id="{uid}-title">Log-mel and PCEN, side by side</h3>
		<p class="note">
			{config.sampleRate / 1000} kHz · hop {config.hop} samples ({hopMs} ms) · {view?.frames ?? 0} frames ({durationS.toFixed(
				2,
			)} s) · {view?.bands ?? 0}
			{view?.bands === 1 ? 'band' : 'mel bands'} · {data?.source ?? 'loading'}
		</p>
	</header>

	{#if loadError}
		<p class="error" role="alert">{loadError}</p>
	{/if}

	<div class="grids">
		<div class="panel">
			<p class="label">
				Log-mel: 10·log₁₀(E), dB, range {logRange[0].toFixed(0)} to {logRange[1].toFixed(0)} dB
			</p>
			<canvas
				bind:this={logCanvas}
				style:height="{gridHeight}px"
			>Log-mel heat grid, {view?.bands ?? 0} bands by {view?.frames ?? 0} frames, dB</canvas>
			<p class="axis"><span>0 s</span><span>time (s), {hopMs} ms per frame</span><span>{durationS.toFixed(2)} s</span></p>
		</div>
		<div class="panel">
			<p class="label">
				PCEN: (E/(ε+M)^α + δ)^r − δ^r, unitless, range 0 to {shownRange[1].toFixed(2)}
				{#if rubyPcen}(Ruby values){/if}
			</p>
			<canvas
				bind:this={pcenCanvas}
				style:height="{gridHeight}px"
			>PCEN heat grid, {view?.bands ?? 0} bands by {view?.frames ?? 0} frames, unitless</canvas>
			<p class="axis"><span>0 s</span><span>time (s), {hopMs} ms per frame</span><span>{durationS.toFixed(2)} s</span></p>
		</div>
	</div>

	<div class="lower">
		<div class="trace">
			<p class="label">
				Band {view ? view.band : '–'}{#if bandHz}
					&nbsp;(mel band centred at {bandHz.centre.toFixed(0)} Hz, {bandHz.left.toFixed(0)}–{bandHz.right.toFixed(0)} Hz){/if}
				over time
			</p>
			{#if view}
				<svg viewBox="0 0 {TW} {TH}" class="plot" role="img" aria-label="E and M in dB over time for band {view.band}">
					<polyline class="line energy" points={polyline(view.trace.energyDb, TW, TH, dbAxis[0], dbAxis[1])} />
					<polyline class="line memory" points={polyline(view.trace.memoryDb, TW, TH, dbAxis[0], dbAxis[1])} />
				</svg>
				<p class="legend">
					<span class="key-energy">solid: E, dB re mel power</span> ·
					<span class="key-memory">dashed: M, the smoother (dB)</span> · axis {dbAxis[0]} to {dbAxis[1]} dB
				</p>
				<svg viewBox="0 0 {TW} {TH}" class="plot" role="img" aria-label="PCEN over time for band {view.band}">
					<polyline class="line pcen" points={polyline(shownTrace, TW, TH, 0, shownRange[1])} />
					{#each markTicks as tick (tick.name)}
						<line class="tick" x1={tick.x} x2={tick.x} y1={tick.y - 14} y2={tick.y + 14} />
					{/each}
				</svg>
				<p class="legend">
					PCEN, unitless, 0 to {shownRange[1].toFixed(2)} · peak {view.peak.value.toFixed(3)} at frame
					{view.peak.frame} ({((view.peak.frame * hopMs) / 1000).toFixed(2)} s)
				</p>
				{#if showMarks}
					<ul class="marks" aria-label="Ruby reference marks">
						{#each markTicks as tick (tick.name)}
							<li data-mark={tick.name}>
								{tick.name.replaceAll('_', ' ')}: frame {tick.frame}, Ruby {tick.value.toFixed(6)}, browser {shownTrace[
									tick.frame
								].toFixed(6)}
							</li>
						{/each}
					</ul>
				{/if}
			{/if}
		</div>

		<fieldset class="controls" disabled={isStatic}>
			<legend>PCEN parameters (Ruby names)</legend>
			<label>
				<span>s ← time constant {params.timeConstant.toFixed(2)} s ({timeConstantFrames.toFixed(0)} frames)</span>
				<input
					type="range"
					min="0.05"
					max="2"
					step="0.01"
					value={params.timeConstant}
					oninput={(event) => setParam('timeConstant', event.currentTarget.valueAsNumber)}
				/>
			</label>
			<p class="derived">s = {formatSmoothing(smoothing)} (derived)</p>
			<label>
				<span>α gain {params.gain.toFixed(2)}</span>
				<input
					type="range"
					min="0"
					max="1"
					step="0.01"
					value={params.gain}
					oninput={(event) => setParam('gain', event.currentTarget.valueAsNumber)}
				/>
			</label>
			<label>
				<span>δ bias {params.bias.toPrecision(3)} (log scale)</span>
				<input
					type="range"
					min="-1"
					max="1"
					step="0.01"
					value={biasToSlider(params.bias)}
					aria-valuetext="{params.bias.toPrecision(3)}"
					oninput={(event) => setParam('bias', sliderToBias(event.currentTarget.valueAsNumber))}
				/>
			</label>
			<label>
				<span>r power {params.power.toFixed(2)}</span>
				<input
					type="range"
					min="0.05"
					max="1"
					step="0.01"
					value={params.power}
					oninput={(event) => setParam('power', event.currentTarget.valueAsNumber)}
				/>
			</label>
			{#if view && view.bands > 1}
				<label>
					<span>band {view.band}{#if bandHz}&nbsp;({bandHz.centre.toFixed(0)} Hz){/if}</span>
					<input
						type="range"
						min="0"
						max={view.bands - 1}
						step="1"
						value={view.band}
						oninput={(event) => (selectedBand = event.currentTarget.valueAsNumber)}
					/>
				</label>
			{/if}
			<button type="button" class="btn preset-tonal" onclick={reset} disabled={isStatic || atDefaults}>
				librosa defaults
			</button>
			<p class="keys">Keys: the sliders' own (arrows, Home, End); R resets to librosa defaults.</p>
		</fieldset>
	</div>

	<footer class="foot">
		{#if status}
			{@render status(statusData)}
		{:else}
			<p class="status" data-testid="pcen-status">
				engine: browser main thread · s = {formatSmoothing(smoothing)} · ε = {params.eps} · input × {params.inputScale ===
				2 ** 31
					? '2³¹'
					: params.inputScale}
				· Δ vs Ruby:
				{#if delta}{delta.value.toExponential(1)} ({delta.against}){:else}n/a{atDefaults
						? ''
						: ' (parameters changed from librosa defaults)'}{/if}
			</p>
		{/if}
		{#if isStatic}
			<p class="static-note" data-static-note>
				{#if rubyPcen && rubyReference}
					Static: measured in Ruby (LiveLab::Signal), {rubyReference.sha ? rubyReference.sha.slice(0, 16) : 'no source hash'}
				{:else}
					Static: computed in the browser (@xoxd/spectrogram core) from the provided input; not measured in Ruby
				{/if}
			</p>
		{/if}
	</footer>
	{#if caption}
		<figcaption>{@render caption()}</figcaption>
	{/if}
</figure>
</div>

<style>
	.pcen-step {
		--pcen-ink: var(--color-surface-50, #fff1f1);
		--pcen-muted: var(--color-surface-300, #c9c3cf);
		--pcen-accent: var(--color-primary-400, #f5184c);
		--pcen-accent-2: var(--color-primary-200, #ffb4b5);
		display: grid;
		gap: 12px;
		padding: 16px;
		margin: 0;
		color: var(--pcen-ink);
		background: var(--color-surface-950, #07050a);
		font-size: 24px;
		line-height: 1.25;
		text-align: left;
		outline: none;
	}
	.frame {
		display: grid;
		gap: 12px;
		margin: 0;
	}
	.pcen-step:focus-visible {
		outline: 3px solid var(--pcen-accent);
		outline-offset: 2px;
	}
	h3 {
		margin: 0;
		font-size: 28px;
	}
	.note,
	.label,
	.axis,
	.legend,
	.derived,
	.status,
	.static-note,
	.keys,
	.error {
		margin: 0;
		font-size: 24px;
	}
	.note,
	.axis,
	.legend,
	.derived {
		color: var(--pcen-muted);
	}
	.grids {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 16px;
	}
	canvas {
		display: block;
		width: 100%;
		image-rendering: pixelated;
		background: var(--color-surface-900, #120d17);
	}
	.axis {
		display: flex;
		justify-content: space-between;
	}
	.lower {
		display: grid;
		grid-template-columns: 3fr 2fr;
		gap: 16px;
		align-items: start;
	}
	.plot {
		display: block;
		width: 100%;
		height: 90px;
		background: var(--color-surface-900, #120d17);
	}
	.line {
		fill: none;
		stroke-width: 3;
		vector-effect: non-scaling-stroke;
	}
	.energy {
		stroke: var(--pcen-ink);
	}
	.memory {
		stroke: var(--pcen-accent-2);
		stroke-dasharray: 10 6;
	}
	.pcen {
		stroke: var(--pcen-accent);
	}
	.tick {
		stroke: var(--pcen-ink);
		stroke-width: 3;
		vector-effect: non-scaling-stroke;
	}
	.marks {
		margin: 0;
		padding-left: 1em;
		font-size: 24px;
		columns: 2;
	}
	.controls {
		display: grid;
		gap: 4px;
		border: 1px solid var(--color-surface-700, #3a3140);
		padding: 8px 12px;
		margin: 0;
	}
	.controls legend {
		font-size: 24px;
	}
	.controls label {
		display: grid;
		gap: 2px;
	}
	.controls input[type='range'] {
		width: 100%;
		height: 24px;
		accent-color: var(--pcen-accent);
	}
	.controls button {
		justify-self: start;
		font-size: 24px;
	}
	.keys {
		display: none;
	}
	:global([data-presenter]) .keys {
		display: block;
	}
	.error {
		color: var(--color-error-300, #ff9b9b);
	}
	figcaption {
		font-size: 24px;
	}
	@media (prefers-reduced-motion: reduce) {
		.pcen-step * {
			transition: none;
		}
	}
</style>
