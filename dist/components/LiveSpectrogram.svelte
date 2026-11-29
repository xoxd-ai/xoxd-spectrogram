<!--
	LiveSpectrogram (design §5.1): the 3:00–5:30 continuous build, one stage at a time:
	samples → frame × Hann → |FFT|² → mel → log-mel or PCEN.

	Ruby (LiveLab::Signal, /api/signal/*) is the measured reference. Everything this component
	computes runs in the @xoxd/spectrogram core (n_fft 512, hop 160, 16 kHz, 40 HTK mels, librosa
	PCEN defaults) and is labelled "browser"; a Ruby payload passed as `reference` is labelled
	"Ruby" and, when the shapes match, the status line prints the largest |browser − Ruby| in dB.

	Host contract (unchanged from frontend/LiveSpectrogram.svelte):
	- The host owns the microphone: it calls getUserMedia, stops the tracks and decides when the
	  mic starts. Nothing here is connected to a destination unless a buffer/url source sets
	  `audible`.
	- The root is tabindex="0"; place it inside the slot's [data-demo] so slideOwnsKeyboard hands
	  it the keys. Keys are handled only on the root's own keydown (never document/window), the
	  keys it uses are claimed with stopPropagation, and Escape is never touched, so
	  installSlideMediaLifecycle can return focus to the slide.
	- mode 'static' (or the `static` prop) renders deterministically and synchronously from a
	  provided buffer and/or a Ruby reference payload: tests, SSR and PDF capture.

	Local helpers (kept here, not in shared files, while sibling lanes edit them): the legacy
	AnalyserNode mel bank (copied from frontend/live-spectrogram.ts, fftSize/2 bins, no Nyquist),
	the capture AudioWorklet (inlined as a Blob URL), the reference normaliser and the view
	builders. Move them to src/core or src/capture once the module settles.
-->
<script module lang="ts">
	import type { Snippet } from 'svelte';
	import {
		PCEN_DEFAULT,
		PcenState,
		SIGNAL_DEFAULT,
		applyMel,
		binCount,
		decibels,
		frameAt,
		frameOffsets,
		frameTime,
		lut,
		melFilters,
		pcen as pcenRows,
		pcm16Wav,
		powerFrames,
		resample,
		rfftPower,
		type PaletteName,
		type PcenParams,
		type SignalConfig,
		type SpectrogramData,
		staticQuery,
	} from '../core/index.js';

	export type Stage = 'waveform' | 'frames' | 'power' | 'mel' | 'logmel' | 'pcen';
	export const STAGES: readonly Stage[] = ['waveform', 'frames', 'power', 'mel', 'logmel', 'pcen'];
	export const STAGE_TITLES: Readonly<Record<Stage, string>> = {
		waveform: 'Samples',
		frames: 'Frame × Hann',
		power: '|FFT|²',
		mel: 'Mel power',
		logmel: 'Log-mel',
		pcen: 'PCEN',
	};
	/** Fixed PCEN display range (no auto-gain); Ruby's reference run peaks at 5.85 on its first frame. */
	export const PCEN_RANGE: readonly [number, number] = [0, 3];
	export const DEFAULT_REFERENCE = '/signal/panels/ruby-16000.json';
	export const CAPTURE_PROCESSOR = 'xoxd-spectrogram-capture';
	/** The capture worklet: copies input channel 0 out in 128-sample blocks. No output, no playback. */
	export const CAPTURE_WORKLET = `class XoxdSpectrogramCapture extends AudioWorkletProcessor {
	process(inputs) { const channel = inputs[0] && inputs[0][0]; if (channel) this.port.postMessage(channel.slice(0)); return true; }
}
registerProcessor('${CAPTURE_PROCESSOR}', XoxdSpectrogramCapture);
`;

	export type LiveSpectrogramSource =
		| { kind: 'mic'; stream: MediaStream }
		| { kind: 'buffer'; samples: Float32Array; sampleRate: number; audible?: boolean }
		| { kind: 'url'; url: string; audible?: boolean }
		| { kind: 'analyser'; analyser: AnalyserNode };

	export interface FrameInfo {
		index: number;
		tSeconds: number;
		melDb: Float64Array;
		peakHz: number;
	}

	/** The default status line's data; a `status` snippet receives it. */
	export interface LiveSpectrogramStatus {
		mode: 'live' | 'static';
		/** Where the shown values came from: the worker, the main thread, Ruby, or a legacy AnalyserNode. */
		engine: 'worker' | 'main' | 'ruby' | 'analyser';
		analysisRateHz: number;
		/** Set when the input arrived at another rate and was resampled in the browser. */
		inputRateHz: number | null;
		frames: number;
		processingMs: number;
		/** Largest |browser − Ruby| log-mel difference in dB, or null when no comparison applies. */
		deltaDb: number | null;
		peakHz: number;
		text: string;
	}

	export interface LiveSpectrogramProps {
		source?: LiveSpectrogramSource;
		config?: SignalConfig;
		stage?: Stage;
		pcen?: PcenParams;
		range?: [number, number];
		columns?: number;
		maxFps?: number;
		paused?: boolean;
		onFrame?: (frame: FrameInfo) => void;
		overlay?: Snippet<[{ stage: Stage; frame: FrameInfo | null }]>;
		onReady?: () => void;
		mode?: 'auto' | 'live' | 'static';
		/** Alias for mode 'static': deterministic render from `source.kind === 'buffer'` and/or `reference`. */
		static?: boolean;
		palette?: PaletteName;
		compute?: 'worker' | 'main';
		reference?: string | SpectrogramData;
		onError?: (message: string) => void;
		caption?: Snippet;
		status?: Snippet<[LiveSpectrogramStatus]>;
	}

	// ---- keyboard ------------------------------------------------------------------------

	export type KeyOutcome = { kind: 'stage'; stage: Stage } | { kind: 'pause' } | { kind: 'step' } | null;

	/** Which demo action a key maps to. Escape, arrows and everything unlisted return null. */
	export function keyOutcome(
		event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; isComposing?: boolean },
		stage: Stage,
	): KeyOutcome {
		if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return null;
		const { key } = event;
		if (key === ' ' || key === 'Spacebar') return { kind: 'pause' };
		if (/^[1-6]$/.test(key)) return { kind: 'stage', stage: STAGES[Number(key) - 1] };
		const at = Math.max(0, STAGES.indexOf(stage));
		if (key === '[') return { kind: 'stage', stage: STAGES[Math.max(0, at - 1)] };
		if (key === ']') return { kind: 'stage', stage: STAGES[Math.min(STAGES.length - 1, at + 1)] };
		if (key === '.') return { kind: 'step' };
		return null;
	}

	/**
	 * The root's keydown: maps the key, and only for a key the demo uses claims it (preventDefault so
	 * Space does not scroll, stopPropagation so Reveal never sees it). Unclaimed keys, Escape above
	 * all, are left untouched for slideOwnsKeyboard and installSlideMediaLifecycle.
	 */
	export function handleDemoKey(
		event: Parameters<typeof keyOutcome>[0] & { preventDefault(): void; stopPropagation(): void },
		current: { stage: Stage; paused: boolean },
	): { stage: Stage; paused: boolean; step: boolean } | null {
		const outcome = keyOutcome(event, current.stage);
		if (!outcome) return null;
		event.preventDefault();
		event.stopPropagation();
		if (outcome.kind === 'stage') return { ...current, stage: outcome.stage, step: false };
		if (outcome.kind === 'pause') return { ...current, paused: !current.paused, step: false };
		return { ...current, step: current.paused };
	}

	export const KEY_LEGEND = 'Space pause/resume · 1–6 stage · [ ] previous/next stage · . one hop (paused) · Esc back to slides';

	// ---- mode ----------------------------------------------------------------------------

	/**
	 * 'auto' → static under ?print-pdf or ?static, outside a browser (SSR, print tools), without a
	 * source, or when the source needs an AudioContext the browser lacks. A missing Worker does NOT
	 * force static: the same pure handler runs on the main thread and the status line says "main".
	 */
	export function decideMode(
		mode: 'auto' | 'live' | 'static',
		env: {
			staticFlag?: boolean;
			search: string | null;
			source?: LiveSpectrogramSource;
			hasAudioContext: boolean;
		},
	): 'live' | 'static' {
		if (env.staticFlag || mode === 'static') return 'static';
		if (mode === 'live') return 'live';
		if (env.search === null || !env.source) return 'static';
		if (staticQuery(env.search)) return 'static';
		const { source } = env;
		const needsAudio =
			source.kind === 'mic' || source.kind === 'analyser' || ('audible' in source && source.audible === true);
		return needsAudio && !env.hasAudioContext ? 'static' : 'live';
	}

	// ---- reference payloads --------------------------------------------------------------

	export interface ReferenceData {
		/** Band-major dB, ascending frequency. */
		values: number[][];
		frequencies: number[];
		times: number[];
		/** 16-hex prefix of the input audio SHA-256 (or the payload's source_sha256 string). */
		sha16: string | null;
		engine: 'ruby' | 'browser';
	}

	/**
	 * Accepts a SpectrogramData payload, a test fixture ({spectrogram: SpectrogramData}) or a Ruby
	 * panel (values_db, input.sha256 — public/signal/panels/ruby-16000.json). Power payloads are
	 * converted to dB with the payload's floor (1e-10).
	 */
	export function normaliseReference(raw: unknown, floor = SIGNAL_DEFAULT.floor): ReferenceData {
		const outer = (raw ?? {}) as Record<string, unknown>;
		const body = (
			outer.spectrogram && typeof outer.spectrogram === 'object' ? outer.spectrogram : outer
		) as Record<string, unknown>;
		const values = (body.values ?? body.values_db) as unknown;
		if (!Array.isArray(values) || !values.length || !Array.isArray(values[0]))
			throw new TypeError('the reference has no band-major values');
		const power = body.compression === 'power' || body.unit === 'power';
		const db = (values as number[][]).map((row) =>
			power ? row.map((value) => 10 * Math.log10(value > floor ? value : floor)) : row.map(Number),
		);
		const input = outer.input as { sha256?: unknown } | undefined;
		const sha =
			typeof body.source_sha256 === 'string'
				? body.source_sha256
				: typeof outer.source_sha256 === 'string'
					? outer.source_sha256
					: typeof input?.sha256 === 'string'
						? input.sha256
						: null;
		const engine = body.engine === 'browser' || outer.engine === 'browser' ? 'browser' : 'ruby';
		return {
			values: db,
			frequencies: Array.isArray(body.frequencies_hz) ? (body.frequencies_hz as number[]) : [],
			times: Array.isArray(body.times_seconds) ? (body.times_seconds as number[]) : [],
			sha16: sha ? sha.slice(0, 16) : null,
			engine,
		};
	}

	// ---- analysis and views ----------------------------------------------------------------

	export interface Analysis {
		/** Frame-major rows. */
		melPower: Float64Array[];
		melDb: Float64Array[];
		pcen: Float64Array[];
		offsets: number[];
	}

	/** The whole build on one buffer at cfg.sampleRate, through the same core the worker runs. */
	export function analyse(samples: ArrayLike<number>, cfg: SignalConfig, params: PcenParams): Analysis {
		if (samples.length < cfg.frameLength) throw new RangeError('the clip is shorter than one analysis frame');
		const melPower = applyMel(powerFrames(samples, cfg), cfg);
		return {
			melPower,
			melDb: decibels(melPower, cfg.floor),
			pcen: pcenRows(melPower, cfg, params),
			offsets: frameOffsets(samples.length, cfg),
		};
	}

	/** Heat stages from a Ruby log-mel payload: mel power = 10^(dB/10), PCEN through the core. */
	export function analysisFromReference(ref: ReferenceData, cfg: SignalConfig, params: PcenParams): Analysis {
		const frames = ref.values[0].length;
		const melDb = Array.from({ length: frames }, (_, t) => Float64Array.from(ref.values, (band) => band[t]));
		const melPower = melDb.map((row) => Float64Array.from(row, (db) => 10 ** (db / 10)));
		return {
			melPower,
			melDb,
			pcen: pcenRows(melPower, cfg, params),
			offsets: Array.from({ length: frames }, (_, t) => t * cfg.hop),
		};
	}

	/** Largest |a − b| between frame-major browser rows and band-major reference values; null on shape mismatch. */
	export function maxDeltaDb(rows: ArrayLike<number>[], reference: number[][]): number | null {
		if (!rows.length || reference.length !== rows[0].length || reference[0]?.length !== rows.length) return null;
		let worst = 0;
		for (let t = 0; t < rows.length; t += 1)
			for (let band = 0; band < reference.length; band += 1)
				worst = Math.max(worst, Math.abs(rows[t][band] - reference[band][t]));
		return worst;
	}

	export function peakIndex(values: ArrayLike<number>): number {
		let best = 0;
		for (let index = 1; index < values.length; index += 1) if (values[index] > values[best]) best = index;
		return best;
	}

	/** The frame with the most total mel power: the deterministic frame static mode shows. */
	export function loudestFrame(melPower: ArrayLike<number>[]): number {
		let best = 0;
		let bestSum = -Infinity;
		melPower.forEach((row, index) => {
			let sum = 0;
			for (let band = 0; band < row.length; band += 1) sum += row[band];
			if (sum > bestSum) [best, bestSum] = [index, sum];
		});
		return best;
	}

	export function peakOf(rows: ArrayLike<number>[]): number {
		let peak = 0;
		for (const row of rows) for (let index = 0; index < row.length; index += 1) peak = Math.max(peak, row[index]);
		return peak > 0 ? peak : 1;
	}

	export interface View {
		/** Frame-major heat rows. */
		melPower: ArrayLike<number>[];
		melDb: ArrayLike<number>[];
		pcen: ArrayLike<number>[];
		/** Heat-grid width in frames (live: `columns`; static: every frame). */
		width: number;
		/** Samples at waveRate for the waveform and frame stages, or null when only Ruby values exist. */
		wave: ArrayLike<number> | null;
		waveRate: number;
		frame: { start: number; length: number; hop: number; window: 'hann' | 'blackman' } | null;
		/** One frame's power spectrum (Ruby convention) and its bin spacing. */
		power: ArrayLike<number> | null;
		binHz: number;
		/** Index of the frame the frame/power stages show. */
		frameIndex: number;
		frameSeconds: number;
		spanSeconds: number;
	}

	export function staticView(
		analysis: Analysis,
		samples: ArrayLike<number> | null,
		cfg: SignalConfig,
	): View {
		const frameIndex = loudestFrame(analysis.melPower);
		const start = analysis.offsets[frameIndex] ?? 0;
		const power = samples ? rfftPower(frameAt(samples, start, cfg), cfg) : null;
		return {
			melPower: analysis.melPower,
			melDb: analysis.melDb,
			pcen: analysis.pcen,
			width: analysis.melPower.length,
			wave: samples,
			waveRate: cfg.sampleRate,
			frame: samples ? { start, length: cfg.frameLength, hop: cfg.hop, window: 'hann' } : null,
			power,
			binHz: cfg.sampleRate / cfg.nFft,
			frameIndex,
			frameSeconds: frameTime(start, cfg),
			spanSeconds: samples
				? samples.length / cfg.sampleRate
				: ((analysis.offsets.at(-1) ?? 0) + cfg.frameLength) / cfg.sampleRate,
		};
	}

	/**
	 * Paints frame-major rows into an RGBA image `width` columns × bands rows: newest frame at the
	 * right edge, lowest band at the bottom, empty history in the palette's floor colour.
	 */
	export function heatPixels(
		rows: ArrayLike<number>[],
		bands: number,
		width: number,
		range: readonly [number, number],
		table: Uint8ClampedArray,
		data: Uint8ClampedArray,
	) {
		const [low, high] = range;
		const span = high - low || 1;
		const offset = width - rows.length;
		for (let x = 0; x < width; x += 1) {
			const row = x >= offset ? rows[x - offset] : null;
			for (let band = 0; band < bands; band += 1) {
				const value = row ? row[band] : low;
				const v = Number.isFinite(value) ? Math.max(0, Math.min(1, (value - low) / span)) : 0;
				const at = Math.round(v * 255) * 4;
				const pixel = ((bands - 1 - band) * width + x) * 4;
				data[pixel] = table[at];
				data[pixel + 1] = table[at + 1];
				data[pixel + 2] = table[at + 2];
				data[pixel + 3] = 255;
			}
		}
		return data;
	}

	// ---- legacy AnalyserNode engine (frontend/live-spectrogram.ts, unchanged maths) --------

	export interface AnalyserBand {
		first: number;
		weights: Float64Array;
		centerHz: number;
	}

	/** Blackman coherent gain: AnalyserNode dB (20 log10(|X|/N)) → Ruby-convention power. */
	export const BLACKMAN_COHERENT_GAIN = 0.42;

	/** HTK mel bank over AnalyserNode's fftSize/2 bins (no Nyquist bin), as frontend/LiveSpectrogram. */
	export function analyserBank(sampleRate: number, fftSize: number, cfg: SignalConfig): AnalyserBand[] {
		if (!Number.isInteger(fftSize) || fftSize < 32 || (fftSize & (fftSize - 1)) !== 0)
			throw new RangeError('fftSize must be a power of two of at least 32');
		const top = Math.min(cfg.fmax, sampleRate / 2);
		if (!(cfg.fmin >= 0 && cfg.fmin < top)) throw new RangeError('fmin must be below fmax and Nyquist');
		const toMel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
		const toHz = (mel: number) => 700 * (10 ** (mel / 2595) - 1);
		const [lo, hi] = [toMel(cfg.fmin), toMel(top)];
		const edges = Array.from({ length: cfg.nMels + 2 }, (_, i) => toHz(lo + ((hi - lo) * i) / (cfg.nMels + 1)));
		const bins = fftSize / 2;
		return Array.from({ length: cfg.nMels }, (_, band) => {
			const [left, center, right] = [edges[band], edges[band + 1], edges[band + 2]];
			const raw = Array.from({ length: bins }, (_, bin) => {
				const hz = (bin * sampleRate) / fftSize;
				return Math.max(0, Math.min((hz - left) / (center - left), (right - hz) / (right - center)));
			});
			let first = raw.findIndex((weight) => weight > 0);
			let total = raw.reduce((sum, weight) => sum + weight, 0);
			if (first < 0 || total <= 0) {
				first = Math.min(bins - 1, Math.round((center * fftSize) / sampleRate));
				raw[first] = 1;
				total = 1;
			}
			let last = raw.length - 1;
			while (last > first && raw[last] === 0) last -= 1;
			return { first, weights: Float64Array.from(raw.slice(first, last + 1), (w) => w / total), centerHz: center };
		});
	}

	export function analyserPower(db: ArrayLike<number>, out = new Float64Array(db.length)): Float64Array {
		for (let bin = 0; bin < db.length; bin += 1)
			out[bin] = Number.isFinite(db[bin]) ? 10 ** (db[bin] / 10) / BLACKMAN_COHERENT_GAIN ** 2 : 0;
		return out;
	}

	export function analyserMel(power: ArrayLike<number>, bank: AnalyserBand[], out = new Float64Array(bank.length)) {
		for (let band = 0; band < bank.length; band += 1) {
			const { first, weights } = bank[band];
			let energy = 0;
			for (let index = 0; index < weights.length; index += 1) energy += weights[index] * power[first + index];
			out[band] = energy;
		}
		return out;
	}

	// ---- labels ----------------------------------------------------------------------------

	export const formatHz = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`);
	export const formatMs = (samples: number, rate: number) => `${+((samples / rate) * 1000).toFixed(1)} ms`;
	export function formatDelta(delta: number | null): string {
		if (delta === null) return '';
		if (delta === 0) return '0 dB';
		return delta < 1e-3 ? `${delta.toExponential(1)} dB` : `${delta.toFixed(3)} dB`;
	}

	/** One line of units for the current stage (Hz, ms, bins, mel). */
	export function stageUnits(stage: Stage, cfg: SignalConfig, params: PcenParams, range: readonly [number, number]) {
		switch (stage) {
			case 'waveform':
				return `${cfg.sampleRate / 1000} kHz samples · amplitude −1…1`;
			case 'frames':
				return `window ${cfg.frameLength} samples = ${formatMs(cfg.frameLength, cfg.sampleRate)} · hop ${cfg.hop} = ${formatMs(cfg.hop, cfg.sampleRate)} · periodic Hann`;
			case 'power':
				return `n_fft ${cfg.nFft} → ${binCount(cfg)} bins · ${+(cfg.sampleRate / cfg.nFft).toFixed(2)} Hz per bin · ${range[0]}…${range[1]} dB`;
			case 'mel':
				return `${cfg.nMels} mel bands (HTK) · ${cfg.fmin}–${cfg.fmax} Hz · linear power`;
			case 'logmel':
				return `${cfg.nMels} mel bands · 10·log10 · ${range[0]}…${range[1]} dB`;
			case 'pcen':
				return `${cfg.nMels} mel bands · PCEN T ${params.timeConstant} s, gain ${params.gain}, bias ${params.bias}, power ${params.power} · ${PCEN_RANGE[0]}…${PCEN_RANGE[1]}`;
		}
	}

	export function shouldDraw(now: number, last: number | undefined, maxFps = 60) {
		return last === undefined || now - last >= 1000 / Math.max(1, Math.min(60, maxFps)) - 0.5;
	}

	/** Decodes a fetched clip: PCM16 mono WAV at `rate` directly, anything else through the browser's decoder. */
	async function decodeClip(bytes: ArrayBuffer, rate: number): Promise<{ samples: Float32Array; sampleRate: number }> {
		const direct = pcm16Wav(bytes, rate);
		if (direct) return { samples: Float32Array.from(direct), sampleRate: rate };
		if (typeof OfflineAudioContext === 'undefined') throw new Error('This browser cannot decode the clip.');
		const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.slice(0));
		return { samples: decoded.getChannelData(0).slice(), sampleRate: decoded.sampleRate };
	}
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { createDspClient } from '../worker/client.svelte.js';
	import type { DspEngine } from '../worker/engine.js';
	import type { FramesResult } from '../worker/protocol.js';

	let {
		source,
		config = SIGNAL_DEFAULT,
		stage = $bindable('logmel'),
		pcen = PCEN_DEFAULT,
		range = [-100, 0],
		columns = 300,
		maxFps = 60,
		paused = $bindable(false),
		onFrame,
		overlay,
		onReady,
		mode = 'auto',
		static: staticFlag = false,
		palette = 'ember',
		compute = 'worker',
		reference,
		onError,
		caption,
		status: statusSnippet,
	}: LiveSpectrogramProps = $props();

	const browser = typeof window !== 'undefined' && typeof document !== 'undefined';
	const resolvedMode = $derived(
		decideMode(mode, {
			staticFlag,
			search: browser ? location.search : null,
			source,
			hasAudioContext: typeof AudioContext !== 'undefined',
		}),
	);
	const isStatic = $derived(resolvedMode === 'static');
	const reducedMotion = browser && typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	// useWorker registers an $effect, so the client is created during initialisation, once.
	const dsp: DspEngine | null = untrack(() =>
		resolvedMode === 'live' && source?.kind !== 'analyser'
			? // A worker failure is recovered (the engine reruns the request on the main thread and the
				// status line says "main"), so it is reported to onError, not shown as a stage alert.
				createDspClient({ compute, onError: (error) => onError?.(`DSP worker: ${error.message}; using the main thread`) })
			: null,
	);

	let root = $state<HTMLDivElement>();
	let canvas = $state<HTMLCanvasElement>();
	let problem = $state('');
	let suspended = $state<AudioContext>();
	let frameCount = $state(0);
	let peakHz = $state(0);
	let processingMs = $state(0);
	let engineName = $state<'worker' | 'main' | 'analyser'>('main');
	let inputRate = $state<number | null>(null);
	let latest = $state<FrameInfo | null>(null);
	let fetchedRef = $state<ReferenceData | null>(null);
	let fetchedClip = $state<{ samples: Float32Array; sampleRate: number } | null>(null);
	let readyFired = false;
	let steps = 0;

	function fail(message: string) {
		problem = message;
		onError?.(message);
	}

	function ready() {
		if (readyFired) return;
		readyFired = true;
		onReady?.();
	}

	// ---- static: synchronous, deterministic --------------------------------------------------

	const propRef = $derived.by(() => {
		if (!reference || typeof reference === 'string') return null;
		try {
			return normaliseReference(reference, config.floor);
		} catch {
			return null;
		}
	});
	const ref = $derived(propRef ?? fetchedRef);

	const staticResult = $derived.by((): { view: View; delta: number | null; engine: 'ruby' | 'main' } | { error: string } | null => {
		if (!isStatic) return null;
		const clip = source?.kind === 'buffer' ? source : fetchedClip;
		try {
			if (clip) {
				const samples =
					clip.sampleRate === config.sampleRate ? clip.samples : resample(clip.samples, clip.sampleRate, config.sampleRate);
				const analysis = analyse(samples, config, pcen);
				const delta = ref ? maxDeltaDb(analysis.melDb, ref.values) : null;
				return { view: staticView(analysis, samples, config), delta, engine: 'main' };
			}
			if (ref) return { view: staticView(analysisFromReference(ref, config, pcen), null, config), delta: null, engine: 'ruby' };
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) };
		}
		return null;
	});
	const view = $derived(staticResult && 'view' in staticResult ? staticResult.view : null);
	const staticError = $derived(staticResult && 'error' in staticResult ? staticResult.error : '');

	const bandCentres = $derived(ref?.frequencies.length ? ref.frequencies : melFilters(config).map((band) => band.centerHz));
	const staticPeakHz = $derived(
		view ? Math.round(bandCentres[peakIndex(view.melDb[view.frameIndex] ?? [])] ?? 0) : 0,
	);

	const staticNote = $derived(
		ref && ref.engine === 'ruby'
			? `Static: measured in Ruby (LiveLab::Signal)${ref.sha16 ? `, ${ref.sha16}` : ''}`
			: 'Static: computed in the browser from the provided buffer (not a Ruby measurement)',
	);

	const status = $derived.by((): LiveSpectrogramStatus => {
		const rate = config.sampleRate;
		if (isStatic) {
			const engine = staticResult && 'view' in staticResult ? staticResult.engine : 'ruby';
			const frames = view?.melDb.length ?? 0;
			const delta = staticResult && 'view' in staticResult ? staticResult.delta : null;
			const parts = [
				engine === 'ruby' ? 'Ruby' : 'browser (main thread)',
				`${rate / 1000} kHz`,
				`${frames} frames`,
				...(delta !== null ? [`Δ vs Ruby ${formatDelta(delta)}`] : []),
				...(staticPeakHz ? [`peak ${formatHz(staticPeakHz)}`] : []),
			];
			return {
				mode: 'static',
				engine,
				analysisRateHz: rate,
				inputRateHz: null,
				frames,
				processingMs: 0,
				deltaDb: delta,
				peakHz: staticPeakHz,
				text: parts.join(' · '),
			};
		}
		const rateText =
			engineName === 'analyser'
				? `AnalyserNode at ${(inputRate ?? 0) / 1000} kHz (Blackman, legacy)`
				: inputRate
					? `${source?.kind === 'mic' ? 'mic' : 'clip'} at ${inputRate / 1000} kHz, resampled to ${rate / 1000} kHz in the browser`
					: `${rate / 1000} kHz`;
		const parts = [
			engineName === 'worker' ? 'browser (worker)' : engineName === 'main' ? 'browser (main thread)' : 'browser',
			rateText,
			`${frameCount} frames`,
			...(engineName !== 'analyser' ? [`${processingMs.toFixed(1)} ms/request`] : []),
			...(peakHz ? [`peak ${formatHz(peakHz)}`] : []),
			...(paused ? ['paused'] : []),
		];
		return {
			mode: 'live',
			engine: engineName,
			analysisRateHz: rate,
			inputRateHz: inputRate,
			frames: frameCount,
			processingMs,
			deltaDb: null,
			peakHz,
			text: parts.join(' · '),
		};
	});

	const heatStage = $derived(stage === 'mel' || stage === 'logmel' || stage === 'pcen');
	const needsAudio = $derived(isStatic && !!view && !view.wave && !heatStage);
	const plotHeight = $derived(Math.max(320, (heatStage ? config.nMels : 40) * 8));
	const yLabels = $derived.by((): [string, string, string] => {
		if (heatStage) {
			const c = bandCentres;
			return [formatHz(c[c.length - 1] ?? 0), formatHz(c[Math.floor(c.length / 2)] ?? 0), formatHz(c[0] ?? 0)];
		}
		if (stage === 'power') return [`${range[1]} dB`, `${(range[0] + range[1]) / 2} dB`, `${range[0]} dB`];
		return ['+1', '0', '−1'];
	});
	const xLabels = $derived.by((): [string, string] => {
		if (stage === 'power') return ['0 Hz', formatHz(config.sampleRate / 2)];
		if (stage === 'frames') {
			const t = isStatic ? (view?.frameSeconds ?? 0) : (latest?.tSeconds ?? 0);
			return [`frame ${isStatic ? (view?.frameIndex ?? 0) : (latest?.index ?? 0)}`, `centre ${t.toFixed(3)} s`];
		}
		if (isStatic) return ['0 s', `${(view?.spanSeconds ?? 0).toFixed(2)} s`];
		return [`−${((columns * config.hop) / config.sampleRate).toFixed(1)} s`, 'now'];
	});
	const units = $derived(stageUnits(stage, config, pcen, range));
	const ariaLabel = $derived(
		`${STAGE_TITLES[stage]}: ${units}. ${isStatic ? staticNote : 'Live, newest sound at the right'}.`,
	);
	const table = $derived(lut(palette));

	// ---- fetches (client only) ---------------------------------------------------------------

	$effect(() => {
		if (!isStatic) return;
		const url = typeof reference === 'string' ? reference : !reference && source?.kind !== 'buffer' ? DEFAULT_REFERENCE : null;
		if (!url) return;
		let live = true;
		fetch(url)
			.then((response) => (response.ok ? response.json() : Promise.reject(new Error(`${url}: HTTP ${response.status}`))))
			.then((json) => {
				if (live) fetchedRef = normaliseReference(json, config.floor);
			})
			.catch((error: Error) => live && fail(`Reference unavailable: ${error.message}`));
		return () => (live = false);
	});

	$effect(() => {
		if (!isStatic || source?.kind !== 'url') return;
		const { url } = source;
		const rate = config.sampleRate;
		let live = true;
		fetch(url)
			.then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(`${url}: HTTP ${response.status}`))))
			.then((bytes) => decodeClip(bytes, rate))
			.then((clip) => {
				if (live) fetchedClip = clip;
			})
			.catch((error: Error) => live && fail(`Clip unavailable: ${error.message}`));
		return () => (live = false);
	});

	$effect(() => {
		if (staticError) fail(staticError);
	});

	// ---- theme and painting ------------------------------------------------------------------

	interface Theme {
		ink: string;
		accent: string;
		shade: string;
		muted: string;
	}
	let theme: Theme = { ink: '#fff1f1', accent: '#f5184c', shade: '#cc003b', muted: '#8a8494' };
	let offscreen: HTMLCanvasElement | undefined;

	$effect(() => {
		if (!root) return;
		const style = getComputedStyle(root);
		const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
		theme = {
			ink: token('--color-surface-50', theme.ink),
			accent: token('--color-primary-400', theme.accent),
			shade: token('--color-primary-500', theme.shade),
			muted: token('--color-surface-400', theme.muted),
		};
	});

	function surface(target: HTMLCanvasElement) {
		const ctx = target.getContext('2d');
		if (!ctx) return null;
		const dpr = window.devicePixelRatio || 1;
		const w = target.clientWidth || 960;
		const h = target.clientHeight || plotHeight;
		if (target.width !== Math.round(w * dpr) || target.height !== Math.round(h * dpr)) {
			target.width = Math.round(w * dpr);
			target.height = Math.round(h * dpr);
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const [r, g, b] = [table[0], table[1], table[2]];
		ctx.fillStyle = `rgb(${r} ${g} ${b})`;
		ctx.fillRect(0, 0, w, h);
		return { ctx, w, h };
	}

	function drawHeat(ctx: CanvasRenderingContext2D, w: number, h: number, rows: ArrayLike<number>[], width: number, span: readonly [number, number]) {
		const bands = rows[0]?.length ?? config.nMels;
		offscreen ??= document.createElement('canvas');
		if (offscreen.width !== width || offscreen.height !== bands) [offscreen.width, offscreen.height] = [width, bands];
		const off = offscreen.getContext('2d');
		if (!off) return;
		const image = off.createImageData(width, bands);
		heatPixels(rows, bands, width, span, table, image.data);
		off.putImageData(image, 0, 0);
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(offscreen, 0, 0, w, h);
	}

	function drawWave(ctx: CanvasRenderingContext2D, w: number, h: number, wave: ArrayLike<number>, from: number, to: number) {
		const mid = h / 2;
		const n = Math.max(1, to - from);
		ctx.fillStyle = theme.accent;
		for (let x = 0; x < w; x += 1) {
			const a = from + Math.floor((x * n) / w);
			const b = Math.max(a + 1, from + Math.floor(((x + 1) * n) / w));
			let lo = Infinity;
			let hi = -Infinity;
			for (let i = a; i < b; i += 1) {
				const v = Number(wave[i] ?? 0);
				if (v < lo) lo = v;
				if (v > hi) hi = v;
			}
			const top = mid - Math.max(-1, Math.min(1, hi)) * (mid - 4);
			const bottom = mid - Math.max(-1, Math.min(1, lo)) * (mid - 4);
			ctx.fillRect(x, top, 1, Math.max(3, bottom - top));
		}
		ctx.strokeStyle = theme.muted;
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.moveTo(0, mid);
		ctx.lineTo(w, mid);
		ctx.stroke();
	}

	function drawFrames(ctx: CanvasRenderingContext2D, w: number, h: number, v: View) {
		if (!v.wave || !v.frame) return;
		const { start, length, hop, window: kind } = v.frame;
		const from = Math.max(0, start - 2 * hop);
		const to = Math.min(v.wave.length, start + length + 2 * hop);
		const n = Math.max(1, to - from);
		const xOf = (i: number) => ((i - from) / n) * w;
		const mid = h / 2;
		const amp = mid - 4;
		ctx.fillStyle = theme.shade;
		ctx.globalAlpha = 0.18;
		ctx.fillRect(xOf(start), 0, xOf(start + length) - xOf(start), h);
		ctx.globalAlpha = 0.45;
		drawWave(ctx, w, h, v.wave, from, to);
		ctx.globalAlpha = 1;
		const win = (i: number) =>
			kind === 'hann'
				? 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length)
				: 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / length) + 0.08 * Math.cos((4 * Math.PI * i) / length);
		let peak = 0;
		for (let i = 0; i < length; i += 1) peak = Math.max(peak, Math.abs(Number(v.wave[start + i] ?? 0)));
		const scale = peak > 0 ? 1 / peak : 1;
		ctx.lineWidth = 3;
		ctx.strokeStyle = theme.ink;
		ctx.setLineDash([9, 6]);
		ctx.beginPath();
		for (let i = 0; i <= length; i += 1) ctx.lineTo(xOf(start + i), mid - win(i) * amp);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.strokeStyle = theme.accent;
		ctx.beginPath();
		for (let i = 0; i < length; i += 1) ctx.lineTo(xOf(start + i), mid - Number(v.wave[start + i] ?? 0) * win(i) * scale * amp);
		ctx.stroke();
		ctx.strokeStyle = theme.muted;
		for (const mark of [start - hop, start + hop]) {
			ctx.beginPath();
			ctx.moveTo(xOf(mark), 0);
			ctx.lineTo(xOf(mark), h);
			ctx.stroke();
		}
	}

	function drawPower(ctx: CanvasRenderingContext2D, w: number, h: number, v: View) {
		if (!v.power) return;
		const [low, high] = range;
		const bins = v.power.length;
		const nyquist = v.binHz * (bins - (v.frame?.window === 'blackman' ? 0 : 1));
		ctx.lineWidth = 3;
		ctx.strokeStyle = theme.accent;
		ctx.beginPath();
		for (let bin = 0; bin < bins; bin += 1) {
			const db = 10 * Math.log10(Math.max(Number(v.power[bin]), config.floor));
			const y = h - Math.max(0, Math.min(1, (db - low) / (high - low))) * h;
			ctx.lineTo(((bin * v.binHz) / nyquist) * w, y);
		}
		ctx.stroke();
	}

	function paint(v: View) {
		if (!canvas) return false;
		const s = surface(canvas);
		if (!s) return false;
		const { ctx, w, h } = s;
		if (stage === 'logmel') drawHeat(ctx, w, h, v.melDb, v.width, range);
		else if (stage === 'mel') drawHeat(ctx, w, h, v.melPower, v.width, [0, peakOf(v.melPower)]);
		else if (stage === 'pcen') drawHeat(ctx, w, h, v.pcen, v.width, PCEN_RANGE);
		else if (stage === 'power') drawPower(ctx, w, h, v);
		else if (stage === 'frames') drawFrames(ctx, w, h, v);
		else if (v.wave) drawWave(ctx, w, h, v.wave, 0, v.wave.length);
		return true;
	}

	// Static: repaint whenever the view, stage, palette or canvas changes.
	$effect(() => {
		if (!isStatic || !view || !canvas) return;
		void [stage, table, range];
		if (paint(view)) ready();
	});

	// ---- live --------------------------------------------------------------------------------

	let melPowerHist: Float64Array[] = [];
	let melDbHist: Float64Array[] = [];
	let pcenHist: Float64Array[] = [];
	let indexHist: number[] = [];
	let ring = new Float32Array(0);
	let ringEnd = 0;
	let latestOffset = 0;
	let liveBinHz = 0;
	let livePower: Float64Array | null = null;
	let liveWindow: 'hann' | 'blackman' = 'hann';
	let liveWaveRate = 16_000;
	let liveFrameLength = 400;
	let liveHop = 160;

	function clearHistory(capacity: number) {
		melPowerHist = [];
		melDbHist = [];
		pcenHist = [];
		indexHist = [];
		ring = new Float32Array(capacity);
		ringEnd = 0;
		latestOffset = 0;
		frameCount = 0;
		latest = null;
	}

	function appendRing(chunk: ArrayLike<number>) {
		const cap = ring.length;
		for (let i = 0; i < chunk.length; i += 1) ring[(ringEnd + i) % cap] = chunk[i];
		ringEnd += chunk.length;
	}

	/** The last `n` samples (or fewer) in time order, with the absolute index of the first. */
	function ringTail(n: number) {
		const cap = ring.length;
		const count = Math.min(n, ringEnd, cap);
		const start = ringEnd - count;
		const out = new Float64Array(count);
		for (let i = 0; i < count; i += 1) out[i] = ring[(start + i) % cap];
		return { samples: out, start };
	}

	function pushFrame(index: number, offset: number, melPower: Float64Array, melDb: Float64Array, p: Float64Array, cfg: SignalConfig, centres: number[]) {
		const limit = Math.max(1, columns);
		melPowerHist.push(melPower);
		melDbHist.push(melDb);
		pcenHist.push(p);
		indexHist.push(index);
		if (melPowerHist.length > limit) {
			const drop = melPowerHist.length - limit;
			melPowerHist.splice(0, drop);
			melDbHist.splice(0, drop);
			pcenHist.splice(0, drop);
			indexHist.splice(0, drop);
		}
		latestOffset = offset;
		const frame: FrameInfo = {
			index,
			tSeconds: (offset + cfg.frameLength / 2) / cfg.sampleRate,
			melDb,
			peakHz: Math.round(centres[peakIndex(melDb)] ?? 0),
		};
		frameCount = index + 1;
		peakHz = frame.peakHz;
		latest = frame;
		onFrame?.(frame);
	}

	function liveView(cfg: SignalConfig): View {
		const span = Math.max(1, columns) * liveHop + liveFrameLength;
		const tail = ringTail(span);
		const start = Math.max(0, latestOffset - tail.start);
		let power = livePower;
		if (engineName !== 'analyser' && (stage === 'power' || stage === 'frames') && tail.samples.length >= start + cfg.frameLength)
			power = rfftPower(frameAt(tail.samples, start, cfg), cfg);
		return {
			melPower: melPowerHist,
			melDb: melDbHist,
			pcen: pcenHist,
			width: Math.max(1, columns),
			wave: tail.samples,
			waveRate: liveWaveRate,
			frame: { start, length: liveFrameLength, hop: liveHop, window: liveWindow },
			power,
			binHz: liveBinHz,
			frameIndex: latest?.index ?? 0,
			frameSeconds: latest?.tSeconds ?? 0,
			spanSeconds: span / liveWaveRate,
		};
	}

	$effect(() => {
		if (resolvedMode !== 'live' || !source) return;
		const src = source;
		const cfg = config;
		const params = pcen;
		let stopped = false;
		let teardown: () => void = () => undefined;
		untrack(() => {
			problem = '';
			suspended = undefined;
			inputRate = null;
			const centres = melFilters(cfg).map((band) => band.centerHz);
			let queue: Promise<unknown> = Promise.resolve();
			let generation = 0;

			const enqueue = (job: () => Promise<unknown>) => {
				queue = queue.then(job).catch((error: Error) => {
					if (!stopped) fail(`Analysis stopped: ${error.message}`);
				});
			};

			const restart = () => {
				generation += 1;
				clearHistory(Math.max(1, columns) * cfg.hop + cfg.frameLength);
				enqueue(() => dsp!.request('reset'));
			};

			const feed = (chunk: Float32Array) => {
				appendRing(chunk);
				const mine = generation;
				enqueue(async () => {
					const result = await dsp!.request<FramesResult>('frames', { samples: chunk, withPcen: true });
					if (stopped || mine !== generation) return;
					engineName = dsp!.engine;
					processingMs = dsp!.processingMs;
					result.melPower.forEach((mel, i) =>
						pushFrame(result.firstFrame + i, result.offsets[i], mel, result.melDb[i], result.pcen![i], cfg, centres),
					);
				});
			};

			let last: number | undefined;
			let handle = 0;
			const loop = (advance: (now: number) => void) => {
				const tick = (now: number) => {
					if (stopped) return;
					handle = requestAnimationFrame(tick);
					advance(now);
					if (!shouldDraw(now, last, maxFps)) return;
					last = now;
					if (paint(liveView(cfg))) ready();
				};
				handle = requestAnimationFrame(tick);
			};

			const startStream = async (): Promise<() => void> => {
				liveWindow = 'hann';
				liveWaveRate = cfg.sampleRate;
				liveFrameLength = cfg.frameLength;
				liveHop = cfg.hop;
				liveBinHz = cfg.sampleRate / cfg.nFft;
				livePower = null;
				clearHistory(Math.max(1, columns) * cfg.hop + cfg.frameLength);
				await dsp!.request('configure', { cfg, pcen: params });
				engineName = dsp!.engine;
				if (src.kind === 'mic') return startMic(src.stream);
				if (src.kind === 'buffer') return startClip(src.samples, src.sampleRate, !!src.audible);
				if (src.kind !== 'url') throw new Error('unsupported source');
				const { url, audible } = src;
				const clip = await fetch(url)
					.then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${url}: HTTP ${r.status}`))))
					.then((bytes) => decodeClip(bytes, cfg.sampleRate));
				return startClip(clip.samples, clip.sampleRate, !!audible);
			};

			const startClip = (original: Float32Array, rate: number, audible: boolean): (() => void) => {
				const input = rate === cfg.sampleRate ? original : resample(original, rate, cfg.sampleRate);
				inputRate = rate === cfg.sampleRate ? null : rate;
				if (reducedMotion) paused = true;
				let position = 0;
				let clockStart: number | null = null;
				let audio: AudioContext | undefined;
				let player: AudioBufferSourceNode | undefined;
				const stopAudio = () => {
					try {
						player?.stop();
					} catch {
						/* already stopped */
					}
					player?.disconnect();
					player = undefined;
				};
				const startAudio = () => {
					if (!audible || typeof AudioContext === 'undefined') return;
					audio ??= new AudioContext();
					const buffer = audio.createBuffer(1, original.length, rate);
					buffer.copyToChannel(Float32Array.from(original), 0);
					player = audio.createBufferSource();
					player.buffer = buffer;
					player.connect(audio.destination);
					player.start(0, position / cfg.sampleRate);
					if (audio.state === 'suspended') suspended = audio;
				};
				loop((now) => {
					const hold = steps > 0 ? (steps--, cfg.hop) : 0;
					if (paused) {
						if (clockStart !== null) {
							clockStart = null;
							stopAudio();
						}
						if (hold && position < input.length) {
							const next = Math.min(input.length, position + hold);
							feed(input.slice(position, next));
							position = next;
						}
						return;
					}
					if (clockStart === null) {
						if (position >= input.length) {
							position = 0;
							restart();
						}
						clockStart = now - (position / cfg.sampleRate) * 1000;
						startAudio();
					}
					const target = Math.min(input.length, Math.floor(((now - clockStart) / 1000) * cfg.sampleRate));
					if (target > position) {
						feed(input.slice(position, target));
						position = target;
					}
					if (position >= input.length) {
						paused = true;
					}
				});
				return () => {
					cancelAnimationFrame(handle);
					stopAudio();
					void audio?.close().catch(() => undefined);
				};
			};

			const startMic = async (stream: MediaStream): Promise<() => void> => {
				let context: AudioContext;
				let input: MediaStreamAudioSourceNode;
				try {
					context = new AudioContext({ sampleRate: cfg.sampleRate });
					input = context.createMediaStreamSource(stream);
				} catch {
					// Some Firefox/WebKit builds refuse a cross-rate MediaStream source: run at the device rate.
					context = new AudioContext();
					input = context.createMediaStreamSource(stream);
				}
				const rate = context.sampleRate;
				inputRate = rate === cfg.sampleRate ? null : rate;
				const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'text/javascript' }));
				try {
					await context.audioWorklet.addModule(url);
				} finally {
					URL.revokeObjectURL(url);
				}
				const node = new AudioWorkletNode(context, CAPTURE_PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 });
				// Analysis only: nothing is connected to context.destination.
				input.connect(node);
				const block = inputRate ? Math.round(rate / 10) : cfg.hop;
				let pending = new Float32Array(0);
				let wasPaused = false;
				node.port.onmessage = (event: MessageEvent<Float32Array>) => {
					if (stopped) return;
					if (paused) {
						wasPaused = true;
						return;
					}
					if (wasPaused) {
						wasPaused = false;
						pending = new Float32Array(0);
						restart();
					}
					const merged = new Float32Array(pending.length + event.data.length);
					merged.set(pending);
					merged.set(event.data, pending.length);
					pending = merged;
					if (pending.length < block) return;
					// Device-rate capture is resampled in ~100 ms blocks (block edges are not seamless; labelled).
					feed(inputRate ? resample(pending, rate, cfg.sampleRate) : pending);
					pending = new Float32Array(0);
				};
				context.onstatechange = () => {
					suspended = context.state === 'suspended' ? context : undefined;
				};
				void context.resume().catch(() => undefined);
				loop(() => undefined);
				return () => {
					cancelAnimationFrame(handle);
					node.port.onmessage = null;
					context.onstatechange = null;
					input.disconnect();
					node.disconnect();
					void context.close().catch(() => undefined);
				};
			};

			const startAnalyser = (analyser: AnalyserNode): (() => void) => {
				const rate = analyser.context.sampleRate;
				engineName = 'analyser';
				inputRate = rate;
				liveWindow = 'blackman';
				liveWaveRate = rate;
				liveFrameLength = analyser.fftSize;
				liveHop = Math.max(1, Math.round(rate / Math.max(1, Math.min(60, maxFps))));
				liveBinHz = rate / analyser.fftSize;
				clearHistory(analyser.fftSize);
				let bank: AnalyserBand[];
				try {
					bank = analyserBank(rate, analyser.fftSize, cfg);
				} catch {
					fail('These spectrogram settings are not possible at this sample rate.');
					return () => undefined;
				}
				const legacyCentres = bank.map((band) => band.centerHz);
				// PCEN over draw ticks: the hop is the frame interval, so T is approximate (labelled legacy).
				const state = new PcenState({ ...cfg, sampleRate: rate, hop: liveHop }, params);
				const spectrum = new Float32Array(analyser.frequencyBinCount);
				const time = new Float32Array(analyser.fftSize);
				let index = 0;
				loop(() => {
					const step = steps > 0 ? (steps--, true) : false;
					if (paused && !step) return;
					analyser.getFloatFrequencyData(spectrum);
					analyser.getFloatTimeDomainData(time);
					ringEnd = 0;
					appendRing(time);
					livePower = analyserPower(spectrum);
					const mel = analyserMel(livePower, bank);
					const db = Float64Array.from(mel, (value) => 10 * Math.log10(value > cfg.floor ? value : cfg.floor));
					pushFrame(index, 0, mel, db, Float64Array.from(state.step(mel)), { ...cfg, sampleRate: rate, frameLength: analyser.fftSize, hop: liveHop }, legacyCentres);
					index += 1;
				});
				return () => cancelAnimationFrame(handle);
			};

			if (src.kind === 'analyser') teardown = startAnalyser(src.analyser);
			else
				startStream().then(
					(stop) => (stopped ? stop() : (teardown = stop)),
					(error: Error) => !stopped && fail(error.message || 'This browser could not analyse the source.'),
				);
		});
		return () => {
			stopped = true;
			teardown();
		};
	});

	// Repaint a paused live view when the stage changes.
	$effect(() => {
		void stage;
		if (resolvedMode === 'live' && untrack(() => paused) && canvas) untrack(() => paint(liveView(config)));
	});

	function resumeContext() {
		const target = suspended;
		void target?.resume().then(
			() => {
				if (suspended === target && target?.state === 'running') suspended = undefined;
			},
			() => undefined,
		);
	}

	function onkeydown(event: KeyboardEvent) {
		const next = handleDemoKey(event, { stage, paused });
		if (!next) return; // Escape and Reveal's keys pass through untouched.
		if (next.stage !== stage) stage = next.stage;
		if (next.paused !== paused) paused = next.paused;
		if (next.step) steps += 1;
	}
</script>

<!-- The demo root is one keyboard-operated widget (role application, own keydown, design §5 Keyboard);
	Svelte does not count 'application' as interactive. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	bind:this={root}
	class="xoxd-live-spectrogram card preset-filled-surface-950-50 border-surface-500/40"
	role="application"
	aria-roledescription="spectrogram demo"
	aria-label="Spectrogram build, stage {STAGE_TITLES[stage]}. Keys: {KEY_LEGEND}"
	tabindex="0"
	data-mode={resolvedMode}
	data-stage={stage}
	data-engine={status.engine}
	data-frames={status.frames}
	data-peak-hz={status.peakHz}
	data-delta-db={status.deltaDb ?? ''}
	data-paused={paused}
	{onkeydown}
>
	<div class="xls-stages" role="group" aria-label="Stage">
		{#each STAGES as name, i (name)}
			<button
				type="button"
				tabindex="-1"
				class="btn {name === stage ? 'preset-filled-primary-500' : 'preset-tonal-surface'}"
				aria-pressed={name === stage}
				onclick={() => (stage = name)}>{i + 1} {STAGE_TITLES[name]}</button
			>
		{/each}
	</div>

	<figure class="xls-figure">
		<div class="xls-plot">
			<div class="xls-y" aria-hidden="true">
				<span>{yLabels[0]}</span><span>{yLabels[1]}</span><span>{yLabels[2]}</span>
			</div>
			<div class="xls-canvas" style:height="{plotHeight}px">
				<div class="xls-img" role="img" aria-label={ariaLabel}>
					{#key stage}
						<canvas bind:this={canvas}></canvas>
					{/key}
				</div>
				{#if needsAudio}
					<p class="xls-needs-audio">
						The Ruby panel carries log-mel only; pass the audio as a buffer source to draw {STAGE_TITLES[stage]}.
					</p>
				{/if}
				{#if overlay}
					<div class="xls-overlay">{@render overlay({ stage, frame: latest })}</div>
				{/if}
			</div>
		</div>
		<div class="xls-x" aria-hidden="true">
			<span>{xLabels[0]}</span><span class="xls-units">{units}</span><span>{xLabels[1]}</span>
		</div>
		{#if caption}<figcaption>{@render caption()}</figcaption>{/if}
	</figure>

	{#if problem}<p class="xls-problem" role="alert">{problem}</p>{/if}
	{#if suspended}
		<button type="button" class="btn preset-outlined-primary-500 xls-start" onclick={resumeContext}
			>Tap to start the live view</button
		>
	{/if}
	{#if isStatic}<p class="xls-static-note">{staticNote}</p>{/if}
	{#if statusSnippet}
		{@render statusSnippet(status)}
	{:else}
		<p class="xls-status">{status.text}</p>
	{/if}
	<p class="xls-keys">Keys: {KEY_LEGEND}</p>
</div>

<style>
	.xoxd-live-spectrogram {
		display: grid;
		gap: 12px;
		padding: 16px;
		width: 100%;
		max-width: 100%;
		min-width: 0;
		font-size: 24px;
		line-height: 1.25;
		color: var(--color-surface-50, #fff1f1);
		background: var(--color-surface-950, #07050a);
		border-radius: var(--radius-container, 8px);
		outline: none;
	}
	.xoxd-live-spectrogram:focus-visible {
		outline: 3px solid var(--color-primary-400, #f5184c);
		outline-offset: 4px;
	}
	.xls-stages {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.xls-stages .btn {
		font-size: 24px;
		padding: 4px 12px;
		min-height: 44px;
	}
	.xls-figure {
		margin: 0;
	}
	.xls-plot {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 8px;
	}
	.xls-y {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		text-align: right;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.xls-canvas {
		position: relative;
		min-height: 320px;
	}
	.xls-img {
		width: 100%;
		height: 100%;
	}
	.xls-canvas canvas {
		display: block;
		width: 100%;
		height: 100%;
		image-rendering: pixelated;
		animation: xls-fade 220ms ease-out;
	}
	.xls-overlay {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}
	.xls-needs-audio {
		position: absolute;
		inset: auto 12px 12px 12px;
		margin: 0;
	}
	.xls-x {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		margin-top: 4px;
		font-variant-numeric: tabular-nums;
	}
	.xls-units {
		text-align: center;
	}
	figcaption,
	.xls-status,
	.xls-static-note,
	.xls-problem {
		margin: 0;
	}
	.xls-status {
		font-variant-numeric: tabular-nums;
	}
	.xls-keys {
		display: none;
		margin: 0;
		font-size: 21px;
		opacity: 0.8;
	}
	:global([data-presenter]) .xls-keys {
		display: block;
	}
	@keyframes xls-fade {
		from {
			opacity: 0.35;
		}
		to {
			opacity: 1;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.xls-canvas canvas {
			animation: none;
		}
	}
</style>
