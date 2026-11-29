<!--
	MixupOp (design §5.5, ML 5): x = λ·a + (1 − λ)·b on two mel-power spectrograms.

	The mix is computed in mel power, before log or PCEN, as LiveLab::Signal::Mixup
	does, and only displayed in dB. Targets follow Ruby's rules as written:
	  - background (recipe default): the foreground's labels, b's discarded;
	    λ ∈ [1 − 0.4, 1].
	  - mixup: the clipped union of both label sets; λ kept on the dominant side,
	    max(λ, 1 − λ), so λ ∈ [0.5, 1].
	The textbook λ-weighted soft targets are shown only on request, labelled
	"not the recipe". A "mix in dB (wrong)" teaching toggle (key D) shows what
	averaging log values instead of energies would draw.

	Keys (only while focus is inside the root; handled keys stop propagating so
	Reveal never sees them, Escape is never handled): ← → λ ± 0.05,
	Shift+← → λ ± 0.01, B background, M mixup, D power/dB domain, S soft labels.

	Static: `static` (or mode="static", or ?static / print-pdf under mode="auto")
	draws deterministically from the provided payloads: no fetch, no animation,
	controls disabled.

	Local helpers (module script, exported for tests): clampLambda, lambdaBounds,
	mixOp, heatPixels, routeKey, resolveStatic, MixupStatus. A shared `parts/`
	HeatGrid/StaticNote can replace the inline ones once it lands.
-->
<script module lang="ts">
	import { staticQuery } from '../core/demo.js';
	import { decibel } from '../core/log.js';
	import { blend, softTargets, unionLabels } from '../core/mixup.js';
	import { lut, type PaletteName } from '../core/palette.js';
	import type { SpectrogramData } from '../core/payload.js';

	export type MixupRule = 'mixup' | 'background';
	export type MixDomain = 'power' | 'db';
	export const RULES: readonly MixupRule[] = ['background', 'mixup'];

	export interface MixupInput {
		name: string;
		/** compression: 'power' (mel power, band-major), e.g. /api/signal/demo/:id?scale=mel&compression=power */
		data: SpectrogramData;
		labels: number[];
	}

	export interface MixupStatus {
		engine: 'browser';
		static: boolean;
		rule: MixupRule;
		lambda: number;
		domain: MixDomain;
		bands: number;
		frames: number;
		/** Largest |dB(browser mix) − dB(Ruby mix)| when a Ruby reference is given. */
		deltaVsRubyDb: number | null;
	}

	/** Background mixup's Uniform(1 − param, 1); param 0.4 is the recipe's. */
	export const BACKGROUND_PARAM = 0.4;
	/** 10 log10(max(x, floor)), Signal::DEFAULT.floor. */
	export const FLOOR = 1e-10;
	export const DB_RANGE: readonly [number, number] = [-100, 0];

	export function lambdaBounds(rule: MixupRule, param = BACKGROUND_PARAM): [number, number] {
		return rule === 'background' ? [1 - param, 1] : [0.5, 1];
	}

	/** λ as Ruby would use it: mixup keeps the dominant side, background clamps to [1 − param, 1]. */
	export function clampLambda(rule: MixupRule, lambda: number, param = BACKGROUND_PARAM): number {
		const value = Number.isFinite(lambda) ? lambda : 1;
		if (rule === 'mixup') return Math.min(1, Math.max(value, 1 - value));
		const [low, high] = lambdaBounds(rule, param);
		return Math.min(high, Math.max(low, value));
	}

	export interface MixResult {
		/** The power-domain mix (always the correct one), band-major, browser-computed. */
		mixed: SpectrogramData;
		/** What is drawn for the mix: dB of the power mix, or the "wrong" dB-domain mix. */
		mixedDb: number[][];
		aDb: number[][];
		bDb: number[][];
		targets: number[];
		soft: number[];
		bands: number;
		frames: number;
		/** a or b had more frames than the other and was cropped to the shorter. */
		cropped: boolean;
		/** Largest |dB-domain mix − dB(power mix)|, the size of the teaching error. */
		dbDomainErrorDb: number;
	}

	const toDb = (rows: ArrayLike<number>[]) =>
		Array.from(rows, (row) => Array.from(row, (value) => decibel(value, FLOOR)));
	const crop = (values: number[][], frames: number) => values.map((row) => row.slice(0, frames));

	/** Pure: two band-major mel-power payloads → the mix, its targets and the dB views. */
	export function mixOp(
		a: MixupInput,
		b: MixupInput,
		rule: MixupRule,
		lambda: number,
		domain: MixDomain = 'power',
	): MixResult {
		if (a.data.bands !== b.data.bands)
			throw new RangeError(`band mismatch: a has ${a.data.bands} bands, b has ${b.data.bands}`);
		if (a.labels.length !== b.labels.length)
			throw new RangeError(`label mismatch: a has ${a.labels.length} classes, b has ${b.labels.length}`);
		for (const input of [a, b])
			if (input.data.compression === 'db' || input.data.unit === 'dB')
				throw new RangeError(`${input.name}: mixup needs mel power (compression=power), not dB`);
		const frames = Math.min(a.data.frames, b.data.frames);
		const av = crop(a.data.values, frames);
		const bv = crop(b.data.values, frames);
		const power = blend(av, bv, lambda).map((row) => Array.from(row));
		const aDb = toDb(av);
		const bDb = toDb(bv);
		const powerDb = toDb(power);
		const wrong = blend(aDb, bDb, lambda).map((row) => Array.from(row));
		let dbDomainErrorDb = 0;
		let peak = 0;
		power.forEach((row, band) =>
			row.forEach((value, frame) => {
				peak = Math.max(peak, value);
				dbDomainErrorDb = Math.max(dbDomainErrorDb, Math.abs(wrong[band][frame] - powerDb[band][frame]));
			}),
		);
		const mixed: SpectrogramData = {
			...a.data,
			compression: 'power',
			unit: 'power',
			frames,
			times_seconds: a.data.times_seconds?.slice(0, frames),
			values: power,
			display_range: [0, peak > 0 ? peak : 1],
			engine: 'browser',
			source_sha256: undefined,
		};
		return {
			mixed,
			mixedDb: domain === 'db' ? wrong : powerDb,
			aDb,
			bDb,
			targets: rule === 'mixup' ? unionLabels(a.labels, b.labels) : [...a.labels],
			soft: softTargets(a.labels, b.labels, lambda),
			bands: a.data.bands,
			frames,
			cropped: a.data.frames !== b.data.frames,
			dbDomainErrorDb,
		};
	}

	/** Band-major dB → RGBA, one pixel per (frame, band), highest band on the top row. */
	export function heatPixels(
		db: number[][],
		palette: PaletteName = 'ember',
		range: readonly [number, number] = DB_RANGE,
	): Uint8ClampedArray {
		const bands = db.length;
		const frames = db[0]?.length ?? 0;
		const table = lut(palette);
		const pixels = new Uint8ClampedArray(bands * frames * 4);
		const [low, high] = range;
		for (let band = 0; band < bands; band += 1) {
			const y = bands - 1 - band;
			for (let frame = 0; frame < frames; frame += 1) {
				const value = db[band][frame];
				const v = Number.isFinite(value) ? Math.max(0, Math.min(1, (value - low) / (high - low))) : 0;
				const at = Math.round(v * 255) * 4;
				pixels.set(table.subarray(at, at + 4), (y * frames + frame) * 4);
			}
		}
		return pixels;
	}

	export interface KeyState {
		rule: MixupRule;
		lambda: number;
		domain: MixDomain;
		showSoftLabels: boolean;
	}

	interface KeyLike {
		key: string;
		shiftKey?: boolean;
		altKey?: boolean;
		ctrlKey?: boolean;
		metaKey?: boolean;
		isComposing?: boolean;
		target?: unknown;
	}

	const round = (value: number) => Math.round(value * 1e6) / 1e6;

	/**
	 * Pure key routing: the next state, or null when the key is not ours (Escape,
	 * modifiers, composition, and arrows aimed at the native λ slider, which moves itself).
	 */
	export function routeKey(event: KeyLike, state: KeyState): KeyState | null {
		if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return null;
		const target = event.target as { tagName?: string } | null | undefined;
		const onSlider = target?.tagName === 'INPUT';
		const step = event.shiftKey ? 0.01 : 0.05;
		const lambda = clampLambda(state.rule, state.lambda);
		switch (event.key) {
			case 'ArrowLeft':
			case 'ArrowRight': {
				if (onSlider) return null;
				const next = clampLambda(state.rule, round(lambda + (event.key === 'ArrowRight' ? step : -step)));
				return { ...state, lambda: next };
			}
			case 'b':
			case 'B':
				return { ...state, rule: 'background', lambda: clampLambda('background', lambda) };
			case 'm':
			case 'M':
				return { ...state, rule: 'mixup', lambda: clampLambda('mixup', lambda) };
			case 'd':
			case 'D':
				return { ...state, domain: state.domain === 'power' ? 'db' : 'power' };
			case 's':
			case 'S':
				return { ...state, showSoftLabels: !state.showSoftLabels };
			default:
				return null;
		}
	}

	/** 'auto' is static under ?static, ?print-pdf or print media; SSR/no window → live. */
	export function resolveStatic(
		mode: 'auto' | 'live' | 'static',
		forced: boolean,
		search = '',
		printing = false,
	): boolean {
		if (forced || mode === 'static') return true;
		if (mode === 'live') return false;
		return staticQuery(search) || printing;
	}

	export function formatHz(hz: number): string {
		return hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10_000 ? 1 : 2)} kHz` : `${Math.round(hz)} Hz`;
	}

	/** "40 mel bands, 20 Hz–7.60 kHz · 98 frames, 0–970 ms" (frame centres). */
	export function axisText(data: SpectrogramData, frames: number): { freq: string; time: string } {
		const hz = data.frequencies_hz;
		const kind = data.scale === 'mel' ? 'mel bands' : 'bins';
		const freq =
			hz && hz.length > 0
				? `${data.bands} ${kind}, ${formatHz(hz[0])}–${formatHz(hz[hz.length - 1])}`
				: `${data.bands} ${kind}`;
		const t = data.times_seconds;
		const time =
			t && t.length > 0 && frames > 0
				? `${frames} frames, ${Math.round(t[0] * 1000)}–${Math.round(t[Math.min(frames, t.length) - 1] * 1000)} ms`
				: `${frames} frames`;
		return { freq, time };
	}

	/** Largest |dB(ours) − dB(Ruby)| over the overlap; null when shapes disagree. */
	export function deltaVsRuby(mixed: SpectrogramData, reference: SpectrogramData | undefined): number | null {
		if (!reference || reference.bands !== mixed.bands || reference.frames < mixed.frames) return null;
		const refDb = reference.compression === 'db' || reference.unit === 'dB';
		let worst = 0;
		mixed.values.forEach((row, band) =>
			row.forEach((value, frame) => {
				const ruby = reference.values[band]?.[frame];
				if (ruby === undefined) return;
				const theirs = refDb ? ruby : decibel(ruby, FLOOR);
				worst = Math.max(worst, Math.abs(decibel(value, FLOOR) - theirs));
			}),
		);
		return worst;
	}

	const fixed = (value: number, digits = 2) => value.toFixed(digits);
	export const formatTarget = (value: number) => fixed(value, 2);
</script>

<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';

	let {
		a,
		b,
		classes,
		rule = $bindable('background'),
		lambda = $bindable(0.8),
		showSoftLabels = $bindable(false),
		onMix,
		onReady,
		mode = 'auto',
		static: forcedStatic = false,
		palette = 'ember',
		reference,
		onError,
		caption,
		status,
	}: {
		a: MixupInput;
		b: MixupInput;
		classes: string[];
		rule?: MixupRule;
		lambda?: number;
		showSoftLabels?: boolean;
		onMix?: (m: { lambda: number; mixed: SpectrogramData; targets: number[] }) => void;
		onReady?: () => void;
		mode?: 'auto' | 'live' | 'static';
		/** Deterministic render from the provided payloads (tests, PDF capture). */
		static?: boolean;
		palette?: PaletteName;
		/** Shared contract; unused here: a blend is one multiply-add per cell, so it always runs on the main thread. */
		compute?: 'worker' | 'main';
		/** Ruby's mix of the same pair at the same λ (payload or /api/signal/* URL) for the Δ line. */
		reference?: string | SpectrogramData;
		onError?: (message: string) => void;
		caption?: Snippet;
		status?: Snippet<[MixupStatus]>;
	} = $props();

	let domain = $state<MixDomain>('power');
	let autoStatic = $state(false);
	let fetched = $state<SpectrogramData>();
	let canvasA = $state<HTMLCanvasElement>();
	let canvasB = $state<HTMLCanvasElement>();
	let canvasMix = $state<HTMLCanvasElement>();
	let readied = false;
	let lastError = '';

	const isStatic = $derived(forcedStatic || mode === 'static' || (mode === 'auto' && autoStatic));
	const effLambda = $derived(clampLambda(rule, lambda));
	const bounds = $derived(lambdaBounds(rule));
	const outcome = $derived.by(() => {
		try {
			return { result: mixOp(a, b, rule, effLambda, domain), error: '' };
		} catch (error) {
			return { result: undefined, error: error instanceof Error ? error.message : String(error) };
		}
	});
	const result = $derived(outcome.result);
	const rubyMix = $derived(typeof reference === 'object' ? reference : isStatic ? undefined : fetched);
	const delta = $derived(result ? deltaVsRuby(result.mixed, rubyMix) : null);
	const axes = $derived(result ? axisText(a.data, result.frames) : { freq: '', time: '' });
	const sourcePrefix = $derived((a.data.source_sha256 ?? b.data.source_sha256 ?? '').slice(0, 16));
	const inputsFromRuby = $derived(a.data.engine !== 'browser' && b.data.engine !== 'browser');
	const statusValue = $derived<MixupStatus>({
		engine: 'browser',
		static: isStatic,
		rule,
		lambda: effLambda,
		domain,
		bands: result?.bands ?? 0,
		frames: result?.frames ?? 0,
		deltaVsRubyDb: delta,
	});

	onMount(() => {
		const printing = typeof matchMedia === 'function' && matchMedia('print').matches;
		autoStatic = resolveStatic(mode, false, location.search, printing);
	});

	$effect(() => {
		const message = outcome.error;
		if (message && message !== lastError) untrack(() => onError?.(message));
		lastError = message;
	});

	// Ruby reference by URL: live mode only (static never fetches).
	$effect(() => {
		if (typeof reference !== 'string' || isStatic) return;
		const controller = new AbortController();
		fetch(reference, { signal: controller.signal, credentials: 'same-origin', redirect: 'error' })
			.then((response) => {
				if (!response.ok) throw new Error(`${reference}: ${response.status}`);
				return response.json() as Promise<SpectrogramData>;
			})
			.then((payload) => (fetched = payload))
			.catch((error: unknown) => {
				if (!controller.signal.aborted) onError?.(error instanceof Error ? error.message : String(error));
			});
		return () => controller.abort();
	});

	function paint(canvas: HTMLCanvasElement | undefined, db: number[][]) {
		if (!canvas) return;
		const bands = db.length;
		const frames = db[0]?.length ?? 0;
		if (!bands || !frames) return;
		canvas.width = frames;
		canvas.height = bands;
		const context = canvas.getContext('2d');
		if (!context) return;
		const image = context.createImageData(frames, bands);
		image.data.set(heatPixels(db, palette));
		context.putImageData(image, 0, 0);
	}

	$effect(() => {
		if (result) {
			paint(canvasA, result.aDb);
			paint(canvasB, result.bDb);
			paint(canvasMix, result.mixedDb);
		}
		if (!readied && (result ? canvasMix : true)) {
			readied = true;
			untrack(() => onReady?.());
		}
	});

	$effect(() => {
		if (!result) return;
		const payload = { lambda: effLambda, mixed: result.mixed, targets: result.targets };
		untrack(() => onMix?.(payload));
	});

	function apply(next: KeyState) {
		rule = next.rule;
		lambda = next.lambda;
		domain = next.domain;
		showSoftLabels = next.showSoftLabels;
	}

	function onkeydown(event: KeyboardEvent) {
		if (isStatic) return;
		const next = routeKey(event, { rule, lambda: effLambda, domain, showSoftLabels });
		if (!next) return;
		event.preventDefault();
		event.stopPropagation();
		apply(next);
	}

	function setRule(next: MixupRule) {
		rule = next;
		lambda = clampLambda(next, effLambda);
	}

	function onSlider(event: Event) {
		lambda = clampLambda(rule, Number((event.currentTarget as HTMLInputElement).value));
	}

	const ruleLabel = (value: MixupRule) => (value === 'background' ? 'background mixup' : 'mixup');
</script>

<!-- The root is a focusable composite widget: its keys are the demo's controls (design §5, Keyboard). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="mixup-op card"
	role="group"
	aria-label="Mixup: x = λ·a + (1 − λ)·b on mel power"
	tabindex="0"
	data-component="mixup-op"
	data-mode={isStatic ? 'static' : 'live'}
	data-static={isStatic ? 'true' : undefined}
	data-rule={rule}
	{onkeydown}
>
	<p class="equation">
		x = <strong>{fixed(effLambda)}</strong>·a + <strong>{fixed(1 - effLambda)}</strong>·b
		<span class="muted">· {ruleLabel(rule)} · mixed in {domain === 'power' ? 'mel power' : 'dB (wrong)'}</span>
	</p>

	{#if outcome.error}
		<p class="error" role="alert">{outcome.error}</p>
	{:else if result}
		<div class="grids">
			<figure class="grid">
				<figcaption><span class="badge preset-tonal">a</span> {a.name} · λ = {fixed(effLambda)}</figcaption>
				<canvas bind:this={canvasA} aria-label="a: {a.name}, {axes.freq}, {axes.time}" style:--bands={result.bands}
				></canvas>
			</figure>
			<span class="op" aria-hidden="true">+</span>
			<figure class="grid">
				<figcaption><span class="badge preset-tonal">b</span> {b.name} · 1 − λ = {fixed(1 - effLambda)}</figcaption>
				<canvas bind:this={canvasB} aria-label="b: {b.name}, {axes.freq}, {axes.time}" style:--bands={result.bands}
				></canvas>
			</figure>
			<span class="op" aria-hidden="true">=</span>
			<figure class="grid">
				<figcaption>
					<span class="badge preset-filled-primary-500">x</span>
					{domain === 'power' ? 'mix (power)' : 'mix in dB (wrong)'}
				</figcaption>
				<canvas
					bind:this={canvasMix}
					aria-label="mix: {axes.freq}, {axes.time}, shown in dB"
					style:--bands={result.bands}
				></canvas>
			</figure>
		</div>
		<p class="axes">
			<span>{axes.freq}</span> · <span>{axes.time}</span> · <span>dB, {DB_RANGE[0]} to {DB_RANGE[1]}</span>
			{#if result.cropped}· <span>cropped to the shorter clip</span>{/if}
		</p>
		{#if domain === 'db'}
			<p class="warning">
				Averaging dB is not mixing sounds: up to {fixed(result.dbDomainErrorDb, 1)} dB away from the power mix.
			</p>
		{/if}

		<div class="lower">
			<div class="controls">
				<label class="label">
					<span>λ {fixed(bounds[0])}–{fixed(bounds[1])}</span>
					<input
						class="slider"
						type="range"
						min={bounds[0]}
						max={bounds[1]}
						step="0.01"
						value={effLambda}
						disabled={isStatic}
						aria-valuetext="λ {fixed(effLambda)}"
						oninput={onSlider}
					/>
				</label>
				<div class="buttons" role="radiogroup" aria-label="Label rule">
					{#each RULES as option (option)}
						<button
							type="button"
							role="radio"
							aria-checked={rule === option}
							class="btn {rule === option ? 'preset-filled-primary-500' : 'preset-tonal'}"
							disabled={isStatic}
							onclick={() => setRule(option)}>{ruleLabel(option)}</button
						>
					{/each}
				</div>
				<button
					type="button"
					class="btn {domain === 'db' ? 'preset-filled-warning-500' : 'preset-tonal'}"
					aria-pressed={domain === 'db'}
					disabled={isStatic}
					onclick={() => (domain = domain === 'power' ? 'db' : 'power')}>mix in dB (wrong)</button
				>
			</div>

			<table class="table targets">
				<caption>
					Targets: {rule === 'mixup' ? 'union of a and b, clipped at 1' : "a's labels; b's are discarded"}
				</caption>
				<thead>
					<tr>
						<th scope="col">class</th>
						<th scope="col">a</th>
						<th scope="col">b</th>
						<th scope="col">x</th>
						{#if showSoftLabels}<th scope="col" class="soft">λ-weighted (not the recipe)</th>{/if}
					</tr>
				</thead>
				<tbody>
					{#each classes as name, index (index)}
						<tr data-class={name}>
							<th scope="row">{name}</th>
							<td>{formatTarget(a.labels[index] ?? 0)}</td>
							<td>{formatTarget(b.labels[index] ?? 0)}</td>
							<td class="target">{formatTarget(result.targets[index] ?? 0)}</td>
							{#if showSoftLabels}<td class="soft">{formatTarget(result.soft[index] ?? 0)}</td>{/if}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

	{#if status}
		{@render status(statusValue)}
	{:else}
		<p class="status" aria-live="polite">
			browser mix · λ = {fixed(effLambda)} · {ruleLabel(rule)} · {statusValue.bands} mel × {statusValue.frames}
			frames{#if delta !== null}
				· Δ vs Ruby {delta.toExponential(1)} dB{/if}
		</p>
	{/if}

	{#if isStatic}
		<p class="static-note">
			{#if inputsFromRuby}
				Static: measured in Ruby (LiveLab::Signal){sourcePrefix ? `, ${sourcePrefix}` : ''}; mix computed in the browser
			{:else}
				Static: computed in the browser from the provided buffers
			{/if}
		</p>
	{/if}

	{#if caption}<div class="caption">{@render caption()}</div>{/if}

	<p class="keys" aria-hidden="true">
		← → λ ±0.05 · Shift ±0.01 · B background · M mixup · D dB domain · S soft labels
	</p>
</div>

<style>
	/* Skeleton's .badge is 0.64rem (10 px): too small for the projector. */
	.mixup-op .badge {
		font-size: inherit;
	}
	.mixup-op {
		display: grid;
		gap: 0.5rem;
		padding: 0.75rem;
		font-size: 24px;
		line-height: 1.25;
		color: var(--color-surface-50, #f4f1f6);
		background: var(--color-surface-900, #07050a);
		outline-offset: 3px;
	}
	.mixup-op:focus-visible {
		outline: 3px solid var(--color-primary-400, #f5184c);
	}
	p {
		margin: 0;
	}
	.muted,
	.axes,
	.status,
	.static-note {
		color: var(--color-surface-300, #b9b2bf);
	}
	.grids {
		display: grid;
		grid-template-columns: 1fr auto 1fr auto 1fr;
		align-items: center;
		gap: 0.5rem;
	}
	.grid {
		margin: 0;
		min-width: 0;
	}
	figcaption {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	canvas {
		display: block;
		width: 100%;
		/* At least 8 css px per band (40 bands → 320 px). */
		height: max(240px, calc(var(--bands, 40) * 8px));
		image-rendering: pixelated;
		border: 3px solid var(--color-surface-700, #3b3440);
	}
	.op {
		font-size: 48px;
		font-weight: 700;
	}
	.lower {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
		gap: 1rem;
		align-items: start;
	}
	.controls {
		display: grid;
		gap: 0.5rem;
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.slider {
		width: 100%;
		accent-color: var(--color-primary-500, #cc003b);
	}
	.targets {
		font-variant-numeric: tabular-nums;
		/* Skeleton's .table is text-sm (about 15 px here): projector text stays at 20 px or more. */
		font-size: 0.875em;
	}
	.targets caption {
		/* Skeleton styles a table caption as text-xs (about 12 px): keep it at projector size. */
		font-size: 1em;
		text-align: left;
		caption-side: top;
	}
	.target {
		font-weight: 700;
	}
	.soft {
		font-style: italic;
		color: var(--color-surface-300, #b9b2bf);
	}
	.warning,
	.error {
		color: var(--color-warning-300, #ffc46b);
	}
	.error {
		color: var(--color-error-300, #ff767f);
	}
	.keys {
		display: none;
		font-size: 18px;
		color: var(--color-surface-400, #8d8494);
	}
	:global([data-presenter]) .keys {
		display: block;
	}
</style>
