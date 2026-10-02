<script module lang="ts">
	/*
	 * MelFilterbank (design §5.3): the HTK triangles over the FFT bins.
	 *
	 * 40 unit-sum triangles across 257 bins (SIGNAL_DEFAULT). The axis toggle re-maps x
	 * from Hz to mel, so the same triangles become evenly spaced. The selected band's
	 * edges, centre and bin count are printed as text, with "weights sum to 1".
	 *
	 * Live mode draws core melFilters(config) (labelled "browser") and, when a Ruby
	 * reference with the same parameters is at hand, prints the largest weight Δ.
	 * Static mode draws the Ruby reference itself (labelled "measured in Ruby").
	 *
	 * The plot is SVG, not canvas: at most nMels polylines of a few dozen points, so
	 * server rendering, PDF capture and the projector draw the same picture with no paint
	 * step. The pure helpers below are exported so tests can hold them to the committed
	 * Ruby fixtures without a DOM. They live in this file on purpose: the shared parts
	 * (parts/Axis, parts/StaticNote) belong to other lanes.
	 *
	 * The axis control is a radiogroup of Skeleton `btn` buttons, not Skeleton's
	 * SegmentedControl: Zag's radio group claims ← and →, which this component uses to
	 * step bands, and the module's vitest has no Svelte plugin to compile Skeleton's
	 * .svelte sources.
	 */
	import {
		SIGNAL_DEFAULT,
		binCount,
		colour,
		decibel,
		hzToMel,
		intensity,
		melFilters,
		melRow,
		toHex,
		type MelFilter,
		type PaletteName,
		type SignalConfig,
		staticQuery,
		type DemoMode,
	} from '../core/index.js';

	export type MelAxis = 'linear' | 'mel';
	export type { DemoMode };

	/** The design's onBandChange payload. */
	export interface MelBandInfo {
		leftHz: number;
		centerHz: number;
		rightHz: number;
		bins: number;
		sum: 1;
	}

	/**
	 * A Ruby mel-filterbank payload. Two shapes are accepted:
	 * docs/research/mel-filterbank-2026-09-30.json (scripts/signal/ruby_figures.rb:
	 * `default.filters` as `[first, weights]`, rounded to 6 dp) and the module fixture
	 * test/fixtures/ruby/mel-filters-*.json (`filters` as `{first, weights}`, full precision).
	 */
	export interface MelReference {
		parameters?: Record<string, unknown>;
		edges_hz?: number[];
		filters?: ([number, number[]] | { first: number; weights: number[] })[];
		default?: {
			parameters?: Record<string, unknown>;
			edges_hz?: number[];
			filters?: ([number, number[]] | { first: number; weights: number[] })[];
		};
		source_sha256?: string | Record<string, string>;
		generator?: string;
	}

	/** A drawable bank and who computed it. */
	export interface MelBank {
		config: SignalConfig;
		filters: MelFilter[];
		engine: 'ruby' | 'browser';
		/** 16-hex prefix of the Ruby source digest (signal.rb), when known. */
		source?: string;
	}

	export interface MelFilterbankStatus {
		engine: 'ruby' | 'browser';
		mode: 'live' | 'static';
		bands: number;
		bins: number;
		/** Largest |browser − Ruby| weight, when a matching Ruby reference is loaded. */
		maxDelta: number | null;
		source?: string;
	}

	/** Design §5.3: the committed Ruby figure for SIGNAL_DEFAULT. */
	export const MEL_REFERENCE_DEFAULT = 'docs/research/mel-filterbank-2026-09-30.json';

	/** Shared contract: 'auto' is static when printing to PDF, with ?static, or without Worker/AudioContext. */
	export function resolveMode(
		mode: DemoMode,
		env: { search?: string; hasWorker?: boolean; hasAudioContext?: boolean } | null,
	): 'live' | 'static' {
		if (mode !== 'auto') return mode;
		if (!env) return 'static';
		if (staticQuery(env.search)) return 'static';
		return env.hasWorker === false || env.hasAudioContext === false ? 'static' : 'live';
	}

	const numberAt = (record: Record<string, unknown> | undefined, key: string, fallback: number) => {
		const value = record?.[key];
		return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
	};

	/** A Ruby payload (either shape) → a drawable bank labelled "ruby". Throws on a malformed payload. */
	export function normaliseMelReference(reference: MelReference, fallback: SignalConfig = SIGNAL_DEFAULT): MelBank {
		const body = reference.default?.filters ? reference.default : reference;
		const parameters = body.parameters ?? reference.parameters;
		const rows = body.filters;
		const edges = body.edges_hz ?? reference.edges_hz;
		if (!rows?.length || !edges || edges.length !== rows.length + 2)
			throw new RangeError('mel reference needs filters and nMels + 2 edges_hz');
		const config: SignalConfig = {
			sampleRate: numberAt(parameters, 'sample_rate_hz', fallback.sampleRate),
			frameLength: numberAt(parameters, 'window_samples', fallback.frameLength),
			nFft: numberAt(parameters, 'fft_samples', fallback.nFft),
			hop: numberAt(parameters, 'hop_samples', fallback.hop),
			nMels: numberAt(parameters, 'mel_bands', rows.length),
			fmin: numberAt(parameters, 'fmin_hz', fallback.fmin),
			fmax: numberAt(parameters, 'fmax_hz', fallback.fmax),
			floor: fallback.floor,
		};
		if (config.nMels !== rows.length) throw new RangeError(`mel reference has ${rows.length} filters, not ${config.nMels}`);
		const filters = rows.map((row, band): MelFilter => {
			const [first, weights] = Array.isArray(row) ? row : [row.first, row.weights];
			if (!Number.isInteger(first) || first < 0 || first + weights.length > binCount(config))
				throw new RangeError(`mel reference band ${band} runs outside ${binCount(config)} bins`);
			return {
				first,
				weights: Float64Array.from(weights),
				leftHz: edges[band],
				centerHz: edges[band + 1],
				rightHz: edges[band + 2],
			};
		});
		const digest =
			typeof reference.source_sha256 === 'string'
				? reference.source_sha256
				: reference.source_sha256?.['app/services/live_lab/signal.rb'];
		return { config, filters, engine: 'ruby', source: digest?.slice(0, 16) };
	}

	/** core melFilters(config) → a drawable bank labelled "browser". */
	export function browserBank(config: SignalConfig): MelBank {
		return { config, filters: melFilters(config), engine: 'browser' };
	}

	const sameBank = (a: SignalConfig, b: SignalConfig) =>
		a.sampleRate === b.sampleRate && a.nFft === b.nFft && a.nMels === b.nMels && a.fmin === b.fmin && a.fmax === b.fmax;

	/** Largest |a − b| over every weight; null when the banks have different parameters or layouts. */
	export function maxWeightDelta(a: MelBank, b: MelBank): number | null {
		if (!sameBank(a.config, b.config) || a.filters.length !== b.filters.length) return null;
		let worst = 0;
		for (let band = 0; band < a.filters.length; band += 1) {
			const [x, y] = [a.filters[band], b.filters[band]];
			if (x.first !== y.first || x.weights.length !== y.weights.length) return null;
			for (let index = 0; index < x.weights.length; index += 1)
				worst = Math.max(worst, Math.abs(x.weights[index] - y.weights[index]));
		}
		return worst;
	}

	/** The onBandChange payload, plus the details the readout prints. */
	export function bandDetails(filter: MelFilter) {
		let sum = 0;
		for (const weight of filter.weights) sum += weight;
		const info: MelBandInfo = {
			leftHz: filter.leftHz,
			centerHz: filter.centerHz,
			rightHz: filter.rightHz,
			bins: filter.weights.length,
			sum: 1,
		};
		return {
			info,
			firstBin: filter.first,
			lastBin: filter.first + filter.weights.length - 1,
			centerMel: hzToMel(filter.centerHz),
			peak: Math.max(...filter.weights),
			/** The measured sum (1 up to rounding) behind "weights sum to 1". */
			sum,
		};
	}

	/**
	 * The keyboard map (design §5.3), pure: L and M switch the axis; ← and → select a band
	 * (from no selection, → picks the first and ← the last); Escape clears the selection.
	 * `handled` is false for Escape with nothing selected and for every other key.
	 */
	export function melFilterbankKey(
		key: string,
		state: { axis: MelAxis; band: number | null; bands: number },
	): { axis: MelAxis; band: number | null; handled: boolean } {
		const { axis, band, bands } = state;
		switch (key) {
			case 'l':
			case 'L':
				return { axis: 'linear', band, handled: true };
			case 'm':
			case 'M':
				return { axis: 'mel', band, handled: true };
			case 'ArrowRight':
				return { axis, band: band === null ? 0 : Math.min(bands - 1, band + 1), handled: bands > 0 };
			case 'ArrowLeft':
				return { axis, band: band === null ? bands - 1 : Math.max(0, band - 1), handled: bands > 0 };
			case 'Escape':
				return { axis, band: null, handled: band !== null };
			default:
				return { axis, band, handled: false };
		}
	}

	/**
	 * The root's keydown, minus the component: modified and composing keys pass through;
	 * a handled key is prevented and stopped here, except Escape, which bubbles unprevented
	 * to installSlideMediaLifecycle (focus back to the slide, Reveal's arrows again).
	 * Returns the next state, or null when the key is not this component's.
	 */
	export function melFilterbankKeydown(
		event: Pick<KeyboardEvent, 'key' | 'isComposing' | 'ctrlKey' | 'metaKey' | 'altKey' | 'preventDefault' | 'stopPropagation'>,
		state: { axis: MelAxis; band: number | null; bands: number },
	): { axis: MelAxis; band: number | null } | null {
		if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return null;
		const next = melFilterbankKey(event.key, state);
		if (!next.handled) return null;
		if (event.key !== 'Escape') {
			event.preventDefault();
			event.stopPropagation();
		}
		return { axis: next.axis, band: next.band };
	}

	/**
	 * An element-level listener as an attachment. Svelte delegates `on*` attributes to the
	 * mount target and `document`; these listeners stay on the element, so this component
	 * never adds a document or window listener.
	 */
	export function listen<K extends keyof HTMLElementEventMap>(type: K, handler: (event: HTMLElementEventMap[K]) => void) {
		return (node: Element) => {
			const listener = handler as unknown as EventListener;
			node.addEventListener(type, listener);
			return () => node.removeEventListener(type, listener);
		};
	}

	export const KEY_LEGEND = [
		['L', 'linear axis (Hz)'],
		['M', 'mel axis'],
		['← →', 'select band'],
		['Esc', 'clear selection'],
	] as const;

	// Plot geometry, in viewBox units (design px): 24-unit text, 3-unit lines.
	export const VIEW = { width: 1200, left: 96, right: 24, top: 20, triangles: 300, gap: 28, bars: 120, axis: 84 };

	const round = (value: number) => Math.round(value * 100) / 100;

	/** x in viewBox units for a frequency on the chosen axis. */
	export function xOf(hz: number, axis: MelAxis, config: SignalConfig): number {
		const nyquist = config.sampleRate / 2;
		const span = VIEW.width - VIEW.left - VIEW.right;
		const fraction = axis === 'mel' ? hzToMel(hz) / hzToMel(nyquist) : hz / nyquist;
		return round(VIEW.left + span * fraction);
	}

	/** One triangle as SVG points: zero at the neighbouring bins, the unit-sum weights between. */
	export function trianglePoints(filter: MelFilter, axis: MelAxis, config: SignalConfig, peak: number): string {
		const binHz = config.sampleRate / config.nFft;
		const base = VIEW.top + VIEW.triangles;
		const y = (weight: number) => round(base - (weight / peak) * VIEW.triangles);
		const points: string[] = [];
		const last = filter.first + filter.weights.length;
		if (filter.first > 0) points.push(`${xOf((filter.first - 1) * binHz, axis, config)},${base}`);
		filter.weights.forEach((weight, index) =>
			points.push(`${xOf((filter.first + index) * binHz, axis, config)},${y(weight)}`),
		);
		if (last < binCount(config)) points.push(`${xOf(last * binHz, axis, config)},${base}`);
		return points.join(' ');
	}

	/** Axis ticks: every 1000 Hz, or every 500 mel. */
	export function ticks(axis: MelAxis, config: SignalConfig): { x: number; label: string }[] {
		const nyquist = config.sampleRate / 2;
		if (axis === 'mel') {
			const top = hzToMel(nyquist);
			return Array.from({ length: Math.floor(top / 500) + 1 }, (_, index) => ({
				x: round(VIEW.left + ((VIEW.width - VIEW.left - VIEW.right) * index * 500) / top),
				label: String(index * 500),
			}));
		}
		const step = nyquist > 6000 ? 1000 : 500;
		return Array.from({ length: Math.floor(nyquist / step) + 1 }, (_, index) => ({
			x: xOf(index * step, 'linear', config),
			label: String(index * step),
		}));
	}

	export const formatHz = (hz: number) => `${hz >= 100 ? Math.round(hz) : hz.toFixed(1)} Hz`;
	export const formatDelta = (delta: number) => (delta === 0 ? '0' : delta.toExponential(1));
	const DB_RANGE: [number, number] = [-100, 0];
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		config?: SignalConfig;
		axis?: MelAxis;
		band?: number | null;
		/** One power row (nFft/2+1 bins): band energies (applyMel) are drawn as bars. */
		spectrum?: ArrayLike<number>;
		onBandChange?: (band: number, info: MelBandInfo) => void;
		onReady?: () => void;
		mode?: DemoMode;
		palette?: PaletteName;
		/** Accepted for the shared contract; the bank is computed once on the main thread. */
		compute?: 'worker' | 'main';
		reference?: string | MelReference;
		onError?: (message: string) => void;
		caption?: Snippet;
		status?: Snippet<[MelFilterbankStatus]>;
	}

	let {
		config = SIGNAL_DEFAULT,
		axis = $bindable('linear'),
		band = $bindable(null),
		spectrum,
		onBandChange,
		onReady,
		mode = 'auto',
		palette = 'ember',
		compute: _compute = 'main',
		reference,
		onError,
		caption,
		status,
	}: Props = $props();

	const resolved = $derived(
		resolveMode(
			mode,
			typeof window === 'undefined'
				? null
				: {
						search: window.location?.search,
						hasWorker: typeof Worker !== 'undefined',
						hasAudioContext: typeof AudioContext !== 'undefined',
					},
		),
	);

	// The Ruby reference: inline objects synchronously; URLs fetched after mount. The
	// default URL is fetched only in static mode, so a live deck makes no stray request.
	let fetched = $state<{ url: string; bank?: MelBank; error?: string } | null>(null);
	const inline = $derived.by(() => {
		if (!reference || typeof reference === 'string') return null;
		try {
			return { bank: normaliseMelReference(reference, config) };
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) };
		}
	});
	const referenceUrl = $derived(
		typeof reference === 'string' ? reference : reference ? null : resolved === 'static' ? MEL_REFERENCE_DEFAULT : null,
	);
	const ruby = $derived(inline?.bank ?? (fetched && fetched.url === referenceUrl ? fetched.bank : undefined));
	const referenceError = $derived(
		inline?.error ?? (fetched && fetched.url === referenceUrl ? fetched.error : undefined),
	);

	const computed = $derived.by(() => {
		try {
			return { bank: browserBank(config) };
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) };
		}
	});

	// Static: the Ruby picture; the browser bank only once the reference has failed (and is labelled so).
	const bank = $derived(
		resolved === 'static' ? (ruby ?? (referenceError ? computed.bank : undefined)) : computed.bank,
	);
	const loading = $derived(resolved === 'static' && !ruby && !referenceError && !!referenceUrl);
	const errorText = $derived(computed.error ?? (resolved === 'static' ? referenceError : undefined));

	const delta = $derived(
		resolved === 'live' && bank && ruby ? maxWeightDelta(bank, ruby) : null,
	);
	const statusInfo = $derived<MelFilterbankStatus>({
		engine: bank?.engine ?? 'browser',
		mode: resolved,
		bands: bank?.filters.length ?? 0,
		bins: bank ? binCount(bank.config) : 0,
		maxDelta: delta,
		source: bank?.source ?? ruby?.source,
	});

	const peak = $derived(bank ? Math.max(...bank.filters.map((filter) => Math.max(...filter.weights))) : 1);
	const selected = $derived(
		bank && band !== null && band >= 0 && band < bank.filters.length ? bandDetails(bank.filters[band]) : null,
	);

	const spectrumError = $derived(
		bank && spectrum && spectrum.length !== binCount(bank.config)
			? `spectrum has ${spectrum.length} bins; the bank needs ${binCount(bank.config)}`
			: null,
	);
	// Band energies of the power row in dB (applyMel on one row), or null without a usable row.
	const energies = $derived(
		bank && spectrum && !spectrumError
			? Array.from(melRow(spectrum, bank.filters), (value) => decibel(value, bank.config.floor))
			: null,
	);

	const barsTop = VIEW.top + VIEW.triangles + VIEW.gap;
	const plotBottom = $derived(energies ? barsTop + VIEW.bars : VIEW.top + VIEW.triangles);
	const height = $derived(plotBottom + VIEW.axis);

	function barGeometry(index: number, db: number) {
		const filter = bank!.filters[index];
		const cfg = bank!.config;
		const left = xOf((filter.leftHz + filter.centerHz) / 2, axis, cfg);
		const right = xOf((filter.centerHz + filter.rightHz) / 2, axis, cfg);
		const h = Math.round(intensity(db, DB_RANGE) * VIEW.bars * 100) / 100;
		return { x: left, width: Math.max(2, Math.round((right - left - 2) * 100) / 100), y: barsTop + VIEW.bars - h, height: h };
	}

	// Fetch a URL reference after mount (never during SSR).
	$effect(() => {
		const url = referenceUrl;
		if (!url || (fetched && fetched.url === url)) return;
		let cancelled = false;
		fetch(url)
			.then((response) => {
				if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
				return response.json() as Promise<MelReference>;
			})
			.then((json) => {
				if (!cancelled) fetched = { url, bank: normaliseMelReference(json, config) };
			})
			.catch((error: unknown) => {
				if (!cancelled) fetched = { url, error: error instanceof Error ? error.message : String(error) };
			});
		return () => {
			cancelled = true;
		};
	});

	let reportedError: string | undefined;
	$effect(() => {
		if (errorText && errorText !== reportedError) {
			reportedError = errorText;
			onError?.(errorText);
		}
	});

	// Deck slot contract: once, after the first drawn (or failed) render.
	let ready = false;
	$effect(() => {
		if (ready || loading || (!bank && !errorText)) return;
		ready = true;
		onReady?.();
	});

	function select(next: number | null) {
		if (next === band) return;
		band = next;
		if (next !== null && bank) onBandChange?.(next, bandDetails(bank.filters[next]).info);
	}

	function onkeydown(event: KeyboardEvent) {
		const next = melFilterbankKeydown(event, { axis, band, bands: bank?.filters.length ?? 0 });
		if (!next) return;
		axis = next.axis;
		select(next.band);
	}

	function onplotclick(event: MouseEvent) {
		if (!bank) return;
		const svg = event.currentTarget as SVGSVGElement;
		const rect = svg.getBoundingClientRect();
		if (!rect.width) return;
		const x = ((event.clientX - rect.left) / rect.width) * VIEW.width;
		let nearest = 0;
		let distance = Infinity;
		bank.filters.forEach((filter, index) => {
			const gap = Math.abs(xOf(filter.centerHz, axis, bank.config) - x);
			if (gap < distance) [nearest, distance] = [index, gap];
		});
		select(nearest);
	}
</script>

<!-- Keys are handled here, only while focus is inside; handled keys stop at this root. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="xoxd-mel card"
	role="group"
	aria-label="Mel filterbank: {bank?.filters.length ?? 0} triangular filters over {bank
		? binCount(bank.config)
		: 0} FFT bins"
	aria-keyshortcuts="L M ArrowLeft ArrowRight Escape"
	tabindex="0"
	data-mode={resolved}
	data-engine={bank?.engine ?? 'none'}
	data-axis={axis}
	{@attach listen('keydown', onkeydown)}
>
	<div class="xoxd-mel-bar">
		<div class="btn-group xoxd-mel-axis" role="radiogroup" aria-label="Frequency axis">
			<button
				type="button"
				class="btn"
				class:xoxd-mel-on={axis === 'linear'}
				role="radio"
				aria-checked={axis === 'linear'}
				{@attach listen('click', () => (axis = 'linear'))}>Hz (linear)</button
			>
			<button
				type="button"
				class="btn"
				class:xoxd-mel-on={axis === 'mel'}
				role="radio"
				aria-checked={axis === 'mel'}
				{@attach listen('click', () => (axis = 'mel'))}>mel (HTK)</button
			>
		</div>
		<p class="xoxd-mel-legend" aria-hidden="true">
			{#each KEY_LEGEND as [key, action] (key)}<span><kbd>{key}</kbd> {action}</span>{/each}
		</p>
	</div>

	{#if bank}
		{@const cfg = bank.config}
		{@const bins = binCount(cfg)}
		<svg
			class="xoxd-mel-plot"
			viewBox="0 0 {VIEW.width} {height}"
			preserveAspectRatio="xMidYMid meet"
			role="img"
			aria-label="{bank.filters.length} mel triangles on a {axis === 'mel' ? 'mel' : 'linear Hz'} axis"
			{@attach listen('click', onplotclick)}
		>
			<g class="xoxd-mel-frame">
				<line x1={VIEW.left} y1={VIEW.top + VIEW.triangles} x2={VIEW.width - VIEW.right} y2={VIEW.top + VIEW.triangles} />
				<line x1={VIEW.left} y1={VIEW.top} x2={VIEW.left} y2={VIEW.top + VIEW.triangles} />
				<text x={VIEW.left - 10} y={VIEW.top + 18} text-anchor="end">{peak.toFixed(2)}</text>
				<text x={VIEW.left - 10} y={VIEW.top + VIEW.triangles} text-anchor="end">0</text>
			</g>
			<g class="xoxd-mel-triangles">
				{#each bank.filters as filter, index (index)}
					<polyline
						class:xoxd-mel-selected={index === band}
						points={trianglePoints(filter, axis, cfg, peak)}
						data-band={index}
					/>
				{/each}
			</g>
			{#if selected && band !== null}
				{@const filter = bank.filters[band]}
				<g class="xoxd-mel-marks">
					{#each filter.weights as weight, index (index)}
						<circle
							cx={xOf((filter.first + index) * (cfg.sampleRate / cfg.nFft), axis, cfg)}
							cy={Math.round((VIEW.top + VIEW.triangles - (weight / peak) * VIEW.triangles) * 100) / 100}
							r="6"
						/>
					{/each}
				</g>
			{/if}
			{#if energies}
				<g class="xoxd-mel-bars">
					<line x1={VIEW.left} y1={barsTop + VIEW.bars} x2={VIEW.width - VIEW.right} y2={barsTop + VIEW.bars} />
					<text x={VIEW.left - 10} y={barsTop + 18} text-anchor="end">{DB_RANGE[1]} dB</text>
					<text x={VIEW.left - 10} y={barsTop + VIEW.bars} text-anchor="end">{DB_RANGE[0]}</text>
					{#each energies as db, index (index)}
						{@const bar = barGeometry(index, db)}
						<rect
							x={bar.x}
							y={bar.y}
							width={bar.width}
							height={bar.height}
							fill={toHex(colour(intensity(db, DB_RANGE), palette))}
							class:xoxd-mel-selected={index === band}
							data-band={index}
						/>
					{/each}
				</g>
			{/if}
			<g class="xoxd-mel-ticks">
				{#each ticks(axis, cfg) as tick (tick.label)}
					<line x1={tick.x} y1={plotBottom} x2={tick.x} y2={plotBottom + 8} />
					<!-- A label within 40 units of the right edge ends at its tick, so "8000" is not clipped. -->
					<text x={tick.x} y={plotBottom + 34} text-anchor={tick.x > VIEW.width - VIEW.right - 40 ? 'end' : 'middle'}
						>{tick.label}</text
					>
				{/each}
				<text class="xoxd-mel-title" x={(VIEW.left + VIEW.width - VIEW.right) / 2} y={plotBottom + 70} text-anchor="middle"
					>{axis === 'mel'
						? 'mel = 2595 log10(1 + f / 700)'
						: `frequency (Hz), bin = ${cfg.sampleRate / cfg.nFft} Hz`}</text
				>
			</g>
		</svg>

		<p class="xoxd-mel-readout" aria-live="polite">
			{#if selected && band !== null}
				Band {band + 1} of {bank.filters.length}: {formatHz(selected.info.leftHz)} to {formatHz(
					selected.info.rightHz,
				)}, centre {formatHz(selected.info.centerHz)} ({Math.round(selected.centerMel)} mel); bins {selected.firstBin}
				to {selected.lastBin} ({selected.info.bins}
				{selected.info.bins === 1 ? 'bin' : 'bins'}); weights sum to 1.{#if energies}
					Energy {energies[band].toFixed(1)} dB.{/if}
			{:else}
				{bank.filters.length} triangles over {bins} bins (0 to {formatHz(cfg.sampleRate / 2)}, {cfg.sampleRate /
					cfg.nFft} Hz per bin); {formatHz(cfg.fmin)} to {formatHz(cfg.fmax)}; each band's weights sum to 1.
			{/if}
		</p>
		{#if spectrumError}
			<p class="xoxd-mel-error" role="alert">{spectrumError}</p>
		{/if}
	{:else if loading}
		<p class="xoxd-mel-readout">Loading the Ruby filterbank…</p>
	{/if}

	{#if errorText}
		<p class="xoxd-mel-error" role="alert">
			{errorText}{#if bank && resolved === 'static'}; showing the browser computation instead.{/if}
		</p>
	{/if}

	{#if bank?.engine === 'ruby'}
		<p class="xoxd-mel-static">
			Static: measured in Ruby (LiveLab::Signal){#if bank.source}, {bank.source}{/if}
		</p>
	{/if}

	{#if status}
		{@render status(statusInfo)}
	{:else if bank}
		<p class="xoxd-mel-status">
			{#if bank.engine === 'ruby'}
				Ruby: LiveLab::Signal.mel_filters, {statusInfo.bands} bands × {statusInfo.bins} bins
			{:else}
				Browser: melFilters(SignalConfig), {statusInfo.bands} bands × {statusInfo.bins} bins{#if delta !== null};
					max |Δ| vs Ruby {formatDelta(delta)}{/if}
			{/if}
		</p>
	{/if}

	{#if caption}
		<div class="xoxd-mel-caption">{@render caption()}</div>
	{/if}
</div>

<style>
	.xoxd-mel {
		display: grid;
		gap: 12px;
		padding: 16px;
		font-size: 24px;
		line-height: 1.3;
		color: var(--color-surface-50, #fff1f1);
		background: var(--color-surface-900, #07050a);
		outline: none;
	}
	.xoxd-mel:focus-visible {
		box-shadow: 0 0 0 3px var(--color-primary-400, #f5184c);
	}
	.xoxd-mel-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.xoxd-mel-axis .btn {
		font-size: 24px;
		border: 3px solid var(--color-primary-500, #cc003b);
		background: transparent;
		color: inherit;
	}
	.xoxd-mel-axis .btn.xoxd-mel-on {
		background: var(--color-primary-500, #cc003b);
		color: var(--color-primary-50, #fff1f1);
	}
	/* The key legend is for the presenter view only. */
	.xoxd-mel-legend {
		display: none;
		gap: 16px;
		margin: 0;
	}
	:global([data-presenter]) .xoxd-mel-legend {
		display: flex;
		flex-wrap: wrap;
	}
	.xoxd-mel-plot {
		width: 100%;
		height: auto;
		cursor: pointer;
	}
	.xoxd-mel-plot text {
		font-size: 24px;
		fill: currentColor;
	}
	.xoxd-mel-frame line,
	.xoxd-mel-bars line,
	.xoxd-mel-ticks line {
		stroke: var(--color-surface-400, #8a7f8c);
		stroke-width: 3;
	}
	.xoxd-mel-triangles polyline {
		fill: none;
		stroke: var(--color-primary-400, #f5184c);
		stroke-width: 3;
		stroke-linejoin: round;
	}
	.xoxd-mel-triangles polyline.xoxd-mel-selected {
		fill: var(--color-primary-300, #ff767f);
		fill-opacity: 0.35;
		stroke: var(--color-primary-50, #fff1f1);
		stroke-width: 6;
	}
	.xoxd-mel-marks circle {
		fill: var(--color-primary-50, #fff1f1);
	}
	.xoxd-mel-bars rect {
		stroke: var(--color-surface-400, #8a7f8c);
		stroke-width: 1;
	}
	.xoxd-mel-bars rect.xoxd-mel-selected {
		stroke: var(--color-primary-50, #fff1f1);
		stroke-width: 4;
	}
	.xoxd-mel-readout,
	.xoxd-mel-static,
	.xoxd-mel-status,
	.xoxd-mel-error {
		margin: 0;
	}
	.xoxd-mel-status {
		color: var(--color-surface-300, #b3a9b4);
	}
	.xoxd-mel-error {
		color: var(--color-primary-200, #ffb4b5);
	}
</style>
