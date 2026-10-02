<script module lang="ts">
	import {
		PCEN_DEFAULT,
		applyMel,
		decibels,
		frameCount,
		frameTime,
		lut,
		melEdges,
		pcen,
		pcm16Wav,
		powerFrames,
		resample,
		cropRecord,
		SIGNAL_DEFAULT,
		type AnnotationRecord,
		type PaletteName,
		type PcenParams,
		type SignalConfig,
		type SpectrogramData,
		staticQuery,
	} from '../core/index.js';

	/**
	 * RecordToTensor (design §5.6): an annotation record through crop → resample → features → [1, F, T].
	 * The helpers below are pure and exported for tests (test/components/RecordToTensor.test.ts); they
	 * live in this file because the component lane must not edit shared modules.
	 */
	export type Features = 'logmel' | 'pcen';
	export type Mode = 'auto' | 'live' | 'static';
	export type AudioInput = { samples: Float32Array; sampleRate: number } | { url: string };
	export interface TensorEvent {
		shape: [1, number, number];
		data: Float32Array;
		record: AnnotationRecord;
	}
	export interface RecordTensor {
		record: AnnotationRecord;
		/** Source-rate span actually cropped (clamped to the clip). */
		start: number;
		end: number;
		sourceRate: number;
		targetRate: number;
		resampled: boolean;
		/** n: samples fed to the front end, after resampling. */
		sampleCount: number;
		/** Frame-major feature rows (Float64), the numbers Ruby is compared with. */
		rows: Float64Array[];
		shape: [1, number, number];
		/** [1, F, T] row-major (band-major): data[f * T + t]. */
		data: Float32Array;
		/** Display range for the heat grid. */
		range: [number, number];
		features: Features;
	}
	export interface RecordToTensorStatus {
		engine: 'browser';
		computeOn: 'main';
		features: Features;
		sourceRate: number;
		sampleRate: number;
		sampleCount: number;
		frames: number;
		shape: [1, number, number];
		deltaDb: number | null;
		staticMode: boolean;
	}

	export const STAGES = ['record', 'waveform', 'resample', 'tensor'] as const;
	export type Stage = (typeof STAGES)[number];
	export const STAGE_TITLES: Record<Stage, string> = {
		record: 'Record',
		waveform: 'Crop',
		resample: 'Resample',
		tensor: 'Tensor',
	};
	export const KEY_LEGEND = '↑ ↓ record · ← → stage · Enter recompute';

	/** crop (source rate) → resample → features → [1, F, T]; throws RangeError on a bad config. */
	export function recordTensor(
		samples: ArrayLike<number>,
		sourceRate: number,
		record: AnnotationRecord,
		cfg: SignalConfig = SIGNAL_DEFAULT,
		features: Features = 'logmel',
		params: PcenParams = PCEN_DEFAULT,
	): RecordTensor {
		const start = Math.max(0, Math.min(samples.length, Math.trunc(record.start_sample)));
		const end = Math.max(start, Math.min(samples.length, Math.trunc(record.end_sample)));
		const cropped = cropRecord(samples, record);
		const resampled = sourceRate !== cfg.sampleRate;
		const input = resampled ? resample(cropped, sourceRate, cfg.sampleRate) : cropped;
		const frames = frameCount(input.length, cfg);
		const melPower = frames > 0 ? applyMel(powerFrames(input, cfg), cfg) : [];
		const rows = features === 'pcen' ? pcen(melPower, cfg, params) : decibels(melPower, cfg.floor);
		const shape: [1, number, number] = [1, cfg.nMels, frames];
		const data = new Float32Array(cfg.nMels * frames);
		let peak = 0;
		for (let t = 0; t < frames; t += 1)
			for (let f = 0; f < cfg.nMels; f += 1) {
				const value = rows[t][f];
				data[f * frames + t] = value;
				if (value > peak) peak = value;
			}
		const range: [number, number] =
			features === 'pcen' ? [0, peak > 0 ? peak : 1] : [10 * Math.log10(cfg.floor), 0];
		return {
			record,
			start,
			end,
			sourceRate,
			targetRate: cfg.sampleRate,
			resampled,
			sampleCount: input.length,
			rows,
			shape,
			data,
			range,
			features,
		};
	}

	/** "[1, 40, 48]", or "[B=8, 1, 40, 48]" when a batch size is given. */
	export function shapeLabel(shape: readonly number[], batch?: number): string {
		const dims = shape.join(', ');
		return batch !== undefined && batch !== null ? `[B=${batch}, ${dims}]` : `[${dims}]`;
	}

	/** "T = 1 + ⌊(8000 − 400)/160⌋ = 48 frames" (n is the post-resample sample count). */
	export function frameFormula(sampleCount: number, cfg: SignalConfig): string {
		const t = frameCount(sampleCount, cfg);
		if (sampleCount < cfg.frameLength) return `T = 0 frames (n = ${sampleCount} < ${cfg.frameLength})`;
		return `T = 1 + ⌊(${sampleCount} − ${cfg.frameLength})/${cfg.hop}⌋ = ${t} frame${t === 1 ? '' : 's'}`;
	}

	/** "48000 → 16000 Hz, browser windowed-sinc", or "none (already 16000 Hz)". */
	export function resampleNote(fromHz: number, toHz: number): string {
		return fromHz === toHz ? `none (already ${toHz} Hz)` : `${fromHz} → ${toHz} Hz, browser windowed-sinc`;
	}

	export interface KeyState {
		selected: number;
		count: number;
		stage: number;
	}
	export interface KeyResult {
		selected: number;
		stage: number;
		recompute: boolean;
	}

	/** The component's keys; null means "not ours": the event bubbles untouched (Escape always does). */
	export function keyAction(key: string, { selected, count, stage }: KeyState): KeyResult | null {
		const last = Math.max(0, count - 1);
		const clamp = (value: number, high: number) => Math.max(0, Math.min(high, value));
		switch (key) {
			case 'ArrowUp':
				return { selected: clamp(selected - 1, last), stage, recompute: false };
			case 'ArrowDown':
				return { selected: clamp(selected + 1, last), stage, recompute: false };
			case 'ArrowLeft':
				return { selected, stage: clamp(stage - 1, STAGES.length - 1), recompute: false };
			case 'ArrowRight':
				return { selected, stage: clamp(stage + 1, STAGES.length - 1), recompute: false };
			case 'Enter':
				return { selected, stage, recompute: true };
			default:
				return null;
		}
	}

	/** Mel bands whose centre lies inside the record's descriptive frequency band, or null. */
	export function bandRows(
		record: Pick<AnnotationRecord, 'frequency_low_hz' | 'frequency_high_hz'>,
		cfg: SignalConfig,
	): { low: number; high: number } | null {
		const lowHz = record.frequency_low_hz;
		const highHz = record.frequency_high_hz;
		if (lowHz === undefined && highHz === undefined) return null;
		const centres = melEdges(cfg).slice(1, cfg.nMels + 1);
		const lo = lowHz ?? cfg.fmin;
		const hi = highHz ?? cfg.fmax;
		let low = -1;
		let high = -1;
		centres.forEach((hz, band) => {
			if (hz >= lo && hz <= hi) {
				if (low < 0) low = band;
				high = band;
			}
		});
		return low < 0 ? null : { low, high };
	}

	/** Peak-normalised min/max envelope as one closed SVG path in a width × height box. */
	export function envelopePath(samples: ArrayLike<number>, width: number, height: number): string {
		const n = samples.length;
		if (n === 0 || width < 1) return '';
		let peak = 0;
		for (let index = 0; index < n; index += 1) peak = Math.max(peak, Math.abs(samples[index]));
		const scale = peak > 0 ? height / 2 / peak : 0;
		const mid = height / 2;
		const top: string[] = [];
		const bottom: string[] = [];
		for (let x = 0; x < width; x += 1) {
			const from = Math.floor((x * n) / width);
			const to = Math.max(from + 1, Math.floor(((x + 1) * n) / width));
			let low = Infinity;
			let high = -Infinity;
			for (let index = from; index < Math.min(n, to); index += 1) {
				low = Math.min(low, samples[index]);
				high = Math.max(high, samples[index]);
			}
			// At least one unit thick so silence still draws a 3 px-class line.
			const yTop = Math.min(mid - 0.5, mid - high * scale);
			const yBottom = Math.max(mid + 0.5, mid - low * scale);
			top.push(`${x === 0 ? 'M' : 'L'}${x} ${yTop.toFixed(1)}`);
			bottom.push(`L${x} ${yBottom.toFixed(1)}`);
		}
		return `${top.join(' ')} ${bottom.reverse().join(' ')} Z`;
	}

	/** Labels as text: true keys of a map, or the hot indices of a multi-hot vector. */
	export function labelText(labels: AnnotationRecord['labels']): string {
		if (!labels) return 'none';
		if (Array.isArray(labels)) {
			const hot = labels.flatMap((value, index) => (value ? [String(index)] : []));
			return hot.length ? `classes ${hot.join(', ')}` : 'none';
		}
		const keys = Object.entries(labels).flatMap(([key, value]) => (value ? [key] : []));
		return keys.length ? keys.join(', ') : 'none';
	}

	export const hzText = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`);
	export const msText = (samples: number, rate: number) => `${Math.round((samples / rate) * 1000)} ms`;

	/** Largest |browser − Ruby| when the reference payload has the tensor's shape (band-major values). */
	export function referenceDelta(tensor: RecordTensor, reference: SpectrogramData | null): number | null {
		if (!reference || !Array.isArray(reference.values)) return null;
		const [, bands, frames] = tensor.shape;
		if (reference.bands !== bands || reference.frames !== frames || frames === 0) return null;
		let worst = 0;
		for (let f = 0; f < bands; f += 1)
			for (let t = 0; t < frames; t += 1)
				worst = Math.max(worst, Math.abs(tensor.rows[t][f] - reference.values[f][t]));
		return worst;
	}

	/** Sample rate of a mono PCM16 WAV's fmt chunk, or null (shared-helper candidate: core/wav.ts). */
	export function wavSampleRate(bytes: ArrayBuffer): number | null {
		const view = new DataView(bytes);
		const tag = (offset: number) =>
			String.fromCharCode(...Array.from({ length: 4 }, (_, index) => view.getUint8(offset + index)));
		if (view.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
		let offset = 12;
		while (offset + 8 <= view.byteLength) {
			const size = view.getUint32(offset + 4, true);
			if (tag(offset) === 'fmt ' && size >= 16) return view.getUint32(offset + 12, true);
			offset += 8 + size + (size % 2);
		}
		return null;
	}

	/** Paint a band-major grid (low frequency at the bottom) through a palette LUT; DPR-aware. */
	function paintGrid(
		canvas: HTMLCanvasElement,
		bands: number,
		frames: number,
		at: (band: number, frame: number) => number,
		range: readonly [number, number],
		palette: PaletteName,
	) {
		const rect = canvas.getBoundingClientRect();
		const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
		const width = Math.max(1, Math.round(rect.width * dpr));
		const height = Math.max(1, Math.round(rect.height * dpr));
		if (canvas.width !== width) canvas.width = width;
		if (canvas.height !== height) canvas.height = height;
		const context = canvas.getContext('2d');
		if (!context || bands < 1 || frames < 1) return;
		const table = lut(palette);
		const image = new ImageData(frames, bands);
		const [low, high] = range;
		const span = high - low || 1;
		for (let band = 0; band < bands; band += 1)
			for (let frame = 0; frame < frames; frame += 1) {
				const value = Math.max(0, Math.min(1, (at(band, frame) - low) / span));
				const entry = Math.round(value * 255) * 4;
				const pixel = ((bands - 1 - band) * frames + frame) * 4;
				image.data[pixel] = table[entry];
				image.data[pixel + 1] = table[entry + 1];
				image.data[pixel + 2] = table[entry + 2];
				image.data[pixel + 3] = 255;
			}
		const scratch = document.createElement('canvas');
		scratch.width = frames;
		scratch.height = bands;
		scratch.getContext('2d')?.putImageData(image, 0, 0);
		context.imageSmoothingEnabled = false;
		context.clearRect(0, 0, width, height);
		context.drawImage(scratch, 0, 0, width, height);
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		records: AnnotationRecord[];
		selected?: number;
		audio: AudioInput;
		config?: SignalConfig;
		features?: Features;
		batch?: number;
		onTensor?: (t: TensorEvent) => void;
		/** Deterministic render from the provided buffer: no fetch of audio, no motion (tests, PDF capture). */
		static?: boolean;
		onReady?: () => void;
		mode?: Mode;
		palette?: PaletteName;
		/** Record-sized one-shot work runs on the main thread; 'worker' is accepted and reported as main. */
		compute?: 'worker' | 'main';
		reference?: string | SpectrogramData;
		onError?: (message: string) => void;
		caption?: Snippet;
		status?: Snippet<[RecordToTensorStatus]>;
	}

	let {
		records,
		selected = $bindable(0),
		audio,
		config = SIGNAL_DEFAULT,
		features = 'logmel',
		batch,
		onTensor,
		static: staticProp = false,
		onReady,
		mode = 'auto',
		palette = 'ember',
		compute: _compute = 'main',
		reference,
		onError,
		caption,
		status,
	}: Props = $props();

	const autoStatic = () =>
		typeof location !== 'undefined' && staticQuery(location.search);
	const isStatic = $derived(staticProp || mode === 'static' || (mode === 'auto' && autoStatic()));

	let stage = $state(STAGES.length - 1);
	let nonce = $state(0);
	let canvas: HTMLCanvasElement | undefined = $state();
	let fetched = $state<{ samples: Float32Array; sampleRate: number; note: string } | null>(null);
	let fetchedReference = $state<SpectrogramData | null>(null);
	let loadError = $state<string | null>(null);
	let ready = false;

	const source = $derived.by(() => {
		if ('samples' in audio) return { samples: audio.samples, sampleRate: audio.sampleRate, note: '' };
		return fetched;
	});

	const index = $derived(records.length ? Math.max(0, Math.min(records.length - 1, Math.trunc(selected))) : -1);
	const record = $derived(index >= 0 ? records[index] : null);

	const computed = $derived.by((): { tensor: RecordTensor | null; error: string | null } => {
		void nonce;
		if (!source || !record) return { tensor: null, error: null };
		try {
			return { tensor: recordTensor(source.samples, source.sampleRate, record, config, features), error: null };
		} catch (error) {
			return { tensor: null, error: error instanceof Error ? error.message : String(error) };
		}
	});
	const tensor = $derived(computed.tensor);
	const errorText = $derived(loadError ?? computed.error);

	const referenceData = $derived(typeof reference === 'object' && reference ? reference : fetchedReference);
	const delta = $derived(tensor ? referenceDelta(tensor, referenceData) : null);
	/** Static mode paints Ruby's numbers when the reference has the tensor's shape. */
	const showRuby = $derived(isStatic && delta !== null && referenceData?.engine !== 'browser');

	const bands = $derived(tensor ? tensor.shape[1] : config.nMels);
	const frames = $derived(tensor ? tensor.shape[2] : 0);
	const overlay = $derived(record ? bandRows(record, config) : null);
	const centres = $derived(melEdges(config).slice(1, config.nMels + 1));
	const freqTicks = $derived(
		[...new Set([0, Math.round((bands - 1) / 3), Math.round((2 * (bands - 1)) / 3), bands - 1])].map((band) => ({
			band,
			label: hzText(centres[band] ?? 0),
		})),
	);
	const timeTicks = $derived(
		frames > 0
			? [...new Set([0, Math.floor((frames - 1) / 2), frames - 1])].map((frame) => ({
					frame,
					label: `${Math.round(frameTime(frame * config.hop, config) * 1000)} ms`,
				}))
			: [],
	);

	const WAVE_W = 600;
	const WAVE_H = 160;
	const wavePath = $derived(source ? envelopePath(source.samples, WAVE_W, WAVE_H) : '');
	const span = $derived.by(() => {
		if (!source || !tensor || source.samples.length === 0) return null;
		const n = source.samples.length;
		return { x: (tensor.start / n) * WAVE_W, width: Math.max(3, ((tensor.end - tensor.start) / n) * WAVE_W) };
	});

	const statusValue = $derived<RecordToTensorStatus | null>(
		tensor && source
			? {
					engine: 'browser',
					computeOn: 'main',
					features,
					sourceRate: source.sampleRate,
					sampleRate: config.sampleRate,
					sampleCount: tensor.sampleCount,
					frames: tensor.shape[2],
					shape: tensor.shape,
					deltaDb: delta,
					staticMode: isStatic,
				}
			: null,
	);
	const featureLabel = $derived(features === 'pcen' ? 'PCEN' : 'log-mel (dB)');

	// Audio by URL: mono PCM16 WAVs are read exactly (LiveLab::Signal.pcm16_wav); anything else
	// goes through the browser decoder at the config rate and says so.
	$effect(() => {
		if ('samples' in audio) return;
		const url = audio.url;
		const controller = new AbortController();
		loadError = null;
		(async () => {
			const response = await fetch(url, { signal: controller.signal });
			if (!response.ok) throw new Error(`audio ${url}: HTTP ${response.status}`);
			const bytes = await response.arrayBuffer();
			const rate = wavSampleRate(bytes);
			const pcm = rate ? pcm16Wav(bytes, rate) : null;
			if (pcm && rate) return { samples: Float32Array.from(pcm), sampleRate: rate, note: '' };
			const context = new OfflineAudioContext(1, 1, config.sampleRate);
			const decoded = await context.decodeAudioData(bytes);
			return {
				samples: Float32Array.from(decoded.getChannelData(0)),
				sampleRate: decoded.sampleRate,
				note: 'decoded by the browser; record positions read at the decoded rate',
			};
		})()
			.then((value) => {
				if (!controller.signal.aborted) fetched = value;
			})
			.catch((error: unknown) => {
				if (!controller.signal.aborted) loadError = error instanceof Error ? error.message : String(error);
			});
		return () => controller.abort();
	});

	$effect(() => {
		if (typeof reference !== 'string') return;
		const controller = new AbortController();
		fetch(reference, { signal: controller.signal })
			.then((response) => (response.ok ? (response.json() as Promise<SpectrogramData>) : null))
			.then((value) => {
				if (!controller.signal.aborted) fetchedReference = value;
			})
			.catch(() => {
				/* the Δ line simply stays absent */
			});
		return () => controller.abort();
	});

	$effect(() => {
		if (errorText) onError?.(errorText);
	});

	$effect(() => {
		if (tensor && record) onTensor?.({ shape: tensor.shape, data: tensor.data, record });
	});

	$effect(() => {
		const target = canvas;
		const current = tensor;
		if (target && current && current.shape[2] > 0) {
			const ruby = showRuby && referenceData ? referenceData : null;
			const [, f, t] = current.shape;
			paintGrid(
				target,
				f,
				t,
				ruby ? (band, frame) => ruby.values[band][frame] : (band, frame) => current.data[band * t + frame],
				ruby ? ruby.display_range : current.range,
				palette,
			);
		}
		if (!ready && (current || errorText)) {
			ready = true;
			onReady?.();
		}
	});

	function onkeydown(event: KeyboardEvent) {
		if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
		const action = keyAction(event.key, { selected: Math.max(0, index), count: records.length, stage });
		if (!action) return; // Escape and Reveal's other keys bubble untouched.
		event.preventDefault();
		event.stopPropagation();
		if (action.selected !== index && records.length) selected = action.selected;
		stage = action.stage;
		if (action.recompute) nonce += 1;
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (The demo root takes keys only while focused; slideOwnsKeyboard hands them over inside [data-demo].) -->
<div
	class="xoxd-r2t"
	class:is-static={isStatic}
	data-mode={isStatic ? 'static' : 'live'}
	role="region"
	aria-label="Annotation record to tensor"
	aria-roledescription="record-to-tensor demo"
	tabindex="0"
	data-stage={STAGES[stage]}
	data-features={features}
	{onkeydown}
>
	<ol class="stages">
		<li class="stage card preset-outlined-surface-300-700" class:active={stage === 0} aria-current={stage === 0 ? 'step' : undefined}>
			<h3>1 · {STAGE_TITLES.record}</h3>
			{#if record}
				<p class="count">record {index + 1} of {records.length}</p>
				<dl>
					<dt>start_sample</dt>
					<dd class="hot">{record.start_sample}</dd>
					<dt>end_sample</dt>
					<dd class="hot">{record.end_sample}</dd>
					<dt>labels</dt>
					<dd>{labelText(record.labels)}</dd>
					{#if record.frequency_low_hz !== undefined || record.frequency_high_hz !== undefined}
						<dt>band</dt>
						<dd>
							{record.frequency_low_hz !== undefined ? hzText(record.frequency_low_hz) : '–'} – {record.frequency_high_hz !==
							undefined
								? hzText(record.frequency_high_hz)
								: '–'}
						</dd>
					{/if}
				</dl>
				{#if record.expert_note}<p class="note">{record.expert_note}</p>{/if}
			{:else}
				<p>No records.</p>
			{/if}
		</li>

		<li class="stage card preset-outlined-surface-300-700" class:active={stage === 1} aria-current={stage === 1 ? 'step' : undefined}>
			<h3>2 · {STAGE_TITLES.waveform}</h3>
			<svg class="wave" viewBox="0 0 {WAVE_W} {WAVE_H}" preserveAspectRatio="none" role="img" aria-label="Waveform with the record's span shaded">
				{#if span}<rect class="span" x={span.x} y="0" width={span.width} height={WAVE_H} />{/if}
				{#if wavePath}<path class="envelope" d={wavePath} />{/if}
				{#if span}
					<line class="edge" x1={span.x} x2={span.x} y1="0" y2={WAVE_H} />
					<line class="edge" x1={span.x + span.width} x2={span.x + span.width} y1="0" y2={WAVE_H} />
				{/if}
			</svg>
			{#if tensor && source}
				<p>
					samples {tensor.start}–{tensor.end} of {source.samples.length}
					({msText(tensor.start, source.sampleRate)}–{msText(tensor.end, source.sampleRate)})
				</p>
			{:else if !source && !errorText}
				<p>Loading audio…</p>
			{/if}
		</li>

		<li class="stage card preset-outlined-surface-300-700" class:active={stage === 2} aria-current={stage === 2 ? 'step' : undefined}>
			<h3>3 · {STAGE_TITLES.resample}</h3>
			{#if source}
				<p class="resample">{resampleNote(source.sampleRate, config.sampleRate)}</p>
				{#if tensor}<p>n = {tensor.sampleCount} samples at {config.sampleRate} Hz</p>{/if}
				{#if source.note}<p class="note">{source.note}</p>{/if}
			{/if}
		</li>

		<li class="stage tensor card preset-outlined-surface-300-700" class:active={stage === 3} aria-current={stage === 3 ? 'step' : undefined}>
			<h3>4 · {STAGE_TITLES.tensor}</h3>
			<p class="shape" data-shape>{tensor ? shapeLabel(tensor.shape, batch) : shapeLabel([1, config.nMels, 0], batch)}</p>
			<div class="grid-frame">
				<div class="yticks" aria-hidden="true">
					{#each [...freqTicks].reverse() as tick (tick.band)}<span>{tick.label}</span>{/each}
				</div>
				<div class="grid" style:--bands={bands} role="img" aria-label="{featureLabel} heat grid, {bands} mel bands by {frames} frames">
					<canvas bind:this={canvas} aria-hidden="true"></canvas>
					{#if overlay && frames > 0}
						<svg class="band" viewBox="0 0 {frames} {bands}" preserveAspectRatio="none" aria-hidden="true">
							<rect x="0" y={bands - 1 - overlay.high} width={frames} height={overlay.high - overlay.low + 1} />
						</svg>
						<span class="band-label" style:bottom="{((overlay.high + 1) / bands) * 100}%">descriptive, not cropped</span>
					{/if}
				</div>
				<div class="xticks" aria-hidden="true">
					{#each timeTicks as tick (tick.frame)}<span>{tick.label}</span>{/each}
				</div>
			</div>
			<p class="axis">F = {bands} mel bands (HTK, {hzText(config.fmin)}–{hzText(config.fmax)})</p>
			<p class="axis">{tensor ? frameFormula(tensor.sampleCount, config) : `T = 1 + ⌊(n − ${config.frameLength})/${config.hop}⌋ frames`}</p>
			<p class="axis">{featureLabel}; hop {msText(config.hop, config.sampleRate)}</p>
		</li>
	</ol>

	{#if errorText}<p class="error" role="alert">{errorText}</p>{/if}

	{#if statusValue}
		{#if status}
			{@render status(statusValue)}
		{:else}
			<p class="status" role="status">
				LiveLab::Signal {featureLabel}, computed in the browser (main thread){#if delta !== null}; Δ vs Ruby {delta.toExponential(1)}{features === 'logmel' ? ' dB' : ''}{/if}.
				The 2026 encoder path (EfficientAT) has its own front end; this view is not it.
			</p>
		{/if}
	{/if}

	{#if isStatic}
		<p class="static-note">
			{#if showRuby && referenceData}
				Static: measured in Ruby (LiveLab::Signal){typeof referenceData.source_sha256 === 'string'
					? `, ${referenceData.source_sha256.slice(0, 16)}`
					: ''}
			{:else}
				Static: computed in the browser from the provided buffer
			{/if}
		</p>
	{/if}

	{#if caption}<div class="caption">{@render caption()}</div>{/if}
	<p class="legend">{KEY_LEGEND}</p>
</div>

<style>
	.xoxd-r2t {
		container-type: inline-size;
		font-size: 24px;
		line-height: 1.25;
		color: var(--color-surface-950-50, currentColor);
		outline: none;
	}
	.xoxd-r2t:focus-visible {
		outline: 3px solid var(--color-primary-500, currentColor);
		outline-offset: 4px;
	}
	.stages {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 0.8fr) minmax(0, 2fr);
		gap: 16px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	@container (max-width: 900px) {
		.stages {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
	}
	.stage {
		padding: 12px;
		min-width: 0;
		border-width: 3px;
		transition: border-color 150ms ease;
	}
	.stage.active {
		border-color: var(--color-primary-500, currentColor);
	}
	.is-static .stage {
		transition: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.stage {
			transition: none;
		}
	}
	h3 {
		margin: 0 0 8px;
		font-size: 24px;
		font-weight: 700;
	}
	p,
	dl {
		margin: 4px 0;
	}
	/* Stacked (term above value): a quarter-width column cannot hold "start_sample" beside its value. */
	dl {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0;
	}
	dd + dt {
		margin-top: 6px;
	}
	dt {
		font-family: var(--type-mono, ui-monospace, monospace);
		opacity: 0.8;
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	dd.hot {
		color: var(--color-primary-500, currentColor);
		font-weight: 700;
	}
	.note {
		font-style: italic;
	}
	.wave {
		display: block;
		width: 100%;
		height: 160px;
	}
	.wave .envelope {
		fill: var(--color-surface-700-300, currentColor);
	}
	.wave .span {
		fill: var(--color-primary-500, currentColor);
		fill-opacity: 0.25;
	}
	.wave .edge {
		stroke: var(--color-primary-500, currentColor);
		stroke-width: 3;
		vector-effect: non-scaling-stroke;
	}
	.resample {
		font-weight: 700;
	}
	.shape {
		margin: 0 0 8px;
		font-family: var(--type-mono, ui-monospace, monospace);
		font-size: 56px;
		font-weight: 700;
		line-height: 1;
	}
	.grid-frame {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		grid-template-rows: auto auto;
		gap: 4px 8px;
	}
	.yticks {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		text-align: right;
		font-size: 24px;
	}
	.grid {
		position: relative;
		/* At least 8 css px per band row: 40 bands → 320 px. */
		height: max(320px, calc(var(--bands) * 8px));
	}
	.grid canvas,
	.grid .band {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.grid canvas {
		image-rendering: pixelated;
		background: var(--color-surface-950, #000);
	}
	.grid .band rect {
		fill: none;
		stroke: var(--color-primary-200, #fff);
		stroke-width: 3;
		stroke-dasharray: 10 6;
		vector-effect: non-scaling-stroke;
	}
	.band-label {
		position: absolute;
		right: 8px;
		padding: 0 6px;
		font-size: 24px;
		background: var(--color-surface-950, #000);
		color: var(--color-primary-100, #fff);
	}
	.xticks {
		grid-column: 2;
		display: flex;
		justify-content: space-between;
		font-size: 24px;
	}
	.axis {
		font-family: var(--type-mono, ui-monospace, monospace);
	}
	.error {
		color: var(--color-error-500, currentColor);
		font-weight: 700;
	}
	.status,
	.static-note {
		opacity: 0.85;
	}
	.legend {
		display: none;
		font-family: var(--type-mono, ui-monospace, monospace);
	}
	:global([data-presenter]) .legend {
		display: block;
	}
</style>
