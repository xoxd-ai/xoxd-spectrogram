<script module lang="ts">
	import { lut, type PaletteName } from '../core/palette.js';

	/**
	 * MixupOpViewer (TIN-5116 L4, ruling D19; talk/slide-specs/ml-5-augmentation.md slide 1).
	 * Draws background mixing exactly as Rails returns it from
	 * GET /api/live_lab/prepared_corpora/:corpus/mixup_op (LiveLab::MixupOpLive): two pinned
	 * prepared-corpus clips and Ruby's Mixup.blend of their mel power at every slider stop,
	 * already in dB, with checksums and both target rows. The browser picks a stop and maps
	 * dB to colour over the server's display range; it blends, rounds and derives nothing.
	 *
	 * Keys, only while focus is inside the root: [ and ] move w by 0.1 (two server stops).
	 * Every other key, including Reveal's arrows, space and letters, passes through.
	 */
	export interface ServerMix {
		w: number;
		rest: number;
		/** Band-major dB, ascending frequency: [bands][frames]. */
		values_db: number[][];
		sha256: string;
	}
	export interface ServerClip {
		id: string;
		sha256: string;
		kind: string;
		labels: number[];
	}
	export interface ServerMixup {
		schema_version: 1;
		op: 'background_mix';
		formula: string;
		code: string;
		bands: number;
		frames: number;
		display_range_db: [number, number];
		classes: string[];
		inputs_db: { foreground: number[][]; background: number[][] };
		input_sha256: { foreground: string; background: string };
		mixes: ServerMix[];
		targets: { then: number[]; now: number[] };
		clips: { foreground: ServerClip; background: ServerClip };
		corpus_id: string;
		measurement: { evidence: string };
	}
	export type TargetRule = 'then' | 'now';

	/** The stop the slide opens on: the server stop nearest w = 0.75 (the fallback figure's teaching value). */
	export function initialStop(mixes: readonly ServerMix[], teaching = 0.75): number {
		let best = 0;
		mixes.forEach((mix, index) => {
			if (Math.abs(mix.w - teaching) < Math.abs(mixes[best].w - teaching)) best = index;
		});
		return best;
	}

	/** [ and ] step two server stops (0.1 on the 0.05 grid); null for every key this view does not own. */
	export function stepKey(
		event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
		index: number,
		count: number,
	): number | null {
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
		const delta = event.key === ']' ? 2 : event.key === '[' ? -2 : 0;
		if (!delta) return null;
		return Math.max(0, Math.min(count - 1, index + delta));
	}

	/** RGBA, `frames` wide and `bands` tall, band 0 (lowest) on the bottom row, over the server's dB range. */
	export function heatPixels(
		db: readonly (readonly number[])[],
		range: readonly [number, number],
		palette: PaletteName = 'ember',
	): Uint8ClampedArray<ArrayBuffer> {
		const bands = db.length;
		const frames = db[0]?.length ?? 0;
		const table = lut(palette);
		const [low, high] = range;
		const span = high > low ? high - low : 1;
		const pixels = new Uint8ClampedArray(new ArrayBuffer(bands * frames * 4));
		for (let band = 0; band < bands; band += 1) {
			const row = bands - 1 - band;
			for (let frame = 0; frame < frames; frame += 1) {
				const level = Math.max(0, Math.min(255, Math.round(((db[band][frame] - low) / span) * 255)));
				pixels.set(table.subarray(level * 4, level * 4 + 4), (row * frames + frame) * 4);
			}
		}
		return pixels;
	}

	/** The server's number as it arrived, at two decimals for the label. */
	export const shown = (value: number) => value.toFixed(2);
	export const short = (sha: string) => sha.slice(0, 12);
</script>

<script lang="ts">
	interface Props {
		/** The server payload; null before the first response or after a failure. */
		mixup?: ServerMixup | null;
		/** Index into mixup.mixes; bindable so the slot can drive it. */
		stop?: number;
		/** Which target rule the row shows: the rebuild's ("then") or today's record ("now"). */
		rule?: TargetRule;
		/** Why the live op is not shown (operator token absent, route failed, …). */
		reason?: string;
		/** Committed static figure shown with `reason` when there is no payload. */
		fallback?: { src: string; alt: string };
		palette?: PaletteName;
		onReady?: () => void;
	}

	let {
		mixup = null,
		stop = $bindable(-1),
		rule = $bindable('then'),
		reason = '',
		fallback,
		palette = 'ember',
		onReady,
	}: Props = $props();

	let root = $state<HTMLDivElement>();
	let canvasFg = $state<HTMLCanvasElement>();
	let canvasBg = $state<HTMLCanvasElement>();
	let canvasMix = $state<HTMLCanvasElement>();

	const index = $derived(
		mixup && mixup.mixes.length ? (stop >= 0 && stop < mixup.mixes.length ? stop : initialStop(mixup.mixes)) : -1,
	);
	const mix = $derived(mixup && index >= 0 ? mixup.mixes[index] : undefined);
	const view = $derived(mixup && mix ? 'live' : fallback && reason ? 'fallback' : 'empty');

	function paint(canvas: HTMLCanvasElement | undefined, db: number[][], range: [number, number]) {
		if (!canvas || !db.length) return;
		const frames = db[0].length;
		canvas.width = frames;
		canvas.height = db.length;
		const context = canvas.getContext('2d');
		if (context) context.putImageData(new ImageData(heatPixels(db, range, palette), frames, db.length), 0, 0);
	}

	$effect(() => {
		if (!mixup) return;
		paint(canvasFg, mixup.inputs_db.foreground, mixup.display_range_db);
		paint(canvasBg, mixup.inputs_db.background, mixup.display_range_db);
	});
	$effect(() => {
		if (!mixup || !mix) return;
		paint(canvasMix, mix.values_db, mixup.display_range_db);
		onReady?.();
	});
	$effect(() => {
		if (view !== 'live') onReady?.();
	});

	function onkeydown(event: KeyboardEvent) {
		if (!mixup || index < 0) return;
		const next = stepKey(event, index, mixup.mixes.length);
		if (next === null) return;
		event.preventDefault();
		event.stopPropagation();
		stop = next;
	}
	function onSlider(event: Event) {
		stop = Number((event.currentTarget as HTMLInputElement).value);
	}
	// A native range input keeps arrow keys while focused, and Reveal ignores keys aimed at an
	// input; after a pointer drag, hand focus back to the root so the presenter's arrows advance.
	function release() {
		root?.focus({ preventScroll: true });
	}
</script>

<!-- The root is a focusable group whose only keys are [ and ]. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	bind:this={root}
	class="xoxd-mixup-viewer card"
	role="group"
	aria-label="Background mixing on mel power, computed in Ruby"
	tabindex="0"
	data-component="mixup-op-viewer"
	data-state={view}
	data-rule={rule}
	data-checksum={mix?.sha256 ?? ''}
	{onkeydown}
>
	{#if mixup && mix}
		<p class="xoxd-mv-code"><code>{mixup.formula}</code></p>
		<div class="xoxd-mv-panels">
			<figure>
				<figcaption>foreground · {mixup.clips.foreground.kind}</figcaption>
				<div class="xoxd-mv-frame" role="img" aria-label="Foreground {mixup.clips.foreground.kind}: {mixup.bands} mel bands by {mixup.frames} frames">
					<canvas bind:this={canvasFg} aria-hidden="true"></canvas>
				</div>
			</figure>
			<span class="xoxd-mv-op" aria-hidden="true">+</span>
			<figure>
				<figcaption>background · {mixup.clips.background.kind}</figcaption>
				<div class="xoxd-mv-frame" role="img" aria-label="Background {mixup.clips.background.kind}: {mixup.bands} mel bands by {mixup.frames} frames">
					<canvas bind:this={canvasBg} aria-hidden="true"></canvas>
				</div>
			</figure>
			<span class="xoxd-mv-op" aria-hidden="true">=</span>
			<figure>
				<figcaption>mix · w = {shown(mix.w)} · 1 − w = {shown(mix.rest)}</figcaption>
				<div class="xoxd-mv-frame" role="img" aria-label="Mix at w {shown(mix.w)}: {mixup.bands} mel bands by {mixup.frames} frames, shown in dB">
					<canvas bind:this={canvasMix} aria-hidden="true"></canvas>
				</div>
				<p class="xoxd-mv-sum"><code>sha256 {short(mix.sha256)}</code></p>
			</figure>
		</div>
		<p class="xoxd-mv-axes">
			{mixup.bands} mel bands × {mixup.frames} frames, 1 s at 16 kHz · dB, {mixup.display_range_db[0]} to {mixup
				.display_range_db[1]} · mixed on power, drawn in dB
		</p>
		<div class="xoxd-mv-lower">
			<label class="xoxd-mv-slider">
				<span>w (teaching range 0 to 1)</span>
				<input
					type="range"
					min="0"
					max={mixup.mixes.length - 1}
					step="1"
					value={index}
					aria-valuetext="w {shown(mix.w)}"
					oninput={onSlider}
					onpointerup={release}
				/>
			</label>
			<table class="xoxd-mv-targets" data-rule={rule}>
				<caption>
					{rule === 'then'
						? 'Target, rebuild rule (background_mix): the foreground’s labels; the background’s label is discarded'
						: 'Target, today’s record: both labels kept, min(y_fg + y_bg, 1)'}
				</caption>
				<tbody>
					<tr>
						{#each mixup.classes as name, column (name)}
							{@const value = mixup.targets[rule][column]}
							{@const dropped = rule === 'then' && value === 0 && mixup.clips.background.labels[column] === 1}
							<td data-class={name} class:xoxd-mv-dropped={dropped}>
								{#if dropped}
									<s>{name}</s> <span class="xoxd-mv-tag">label discarded</span>
								{:else}
									{name}: <strong>{value}</strong>
								{/if}
							</td>
						{/each}
					</tr>
				</tbody>
			</table>
			<div class="xoxd-mv-rules" role="radiogroup" aria-label="Target rule">
				<button type="button" role="radio" aria-checked={rule === 'then'} onclick={() => (rule = 'then')}
					>then: label discarded</button
				>
				<button type="button" role="radio" aria-checked={rule === 'now'} onclick={() => (rule = 'now')}
					>now: both labels kept</button
				>
			</div>
		</div>
		<p class="xoxd-mv-note">
			Background mixing as in mixup.rb and train.py, not Zhang et al.’s mixup: no label is interpolated. The
			rebuild’s pairwise mixup is a separate op: λ folded to max(λ, 1 − λ), labels min(y_i + y_j, 1).
		</p>
		<p class="xoxd-mv-chip" data-evidence={mixup.measurement.evidence}>
			{mixup.measurement.evidence} · <code>{mixup.corpus_id}</code> · {mixup.clips.foreground.id} + {mixup.clips
				.background.id}
		</p>
	{:else if fallback && reason}
		<figure class="xoxd-mv-fallback">
			<img src={fallback.src} alt={fallback.alt} decoding="async" />
		</figure>
		<p class="xoxd-mv-chip" data-evidence="committed figure">committed figure</p>
	{:else}
		<p class="xoxd-mv-status" role="status">Requesting Ruby’s mixes of the pinned clips…</p>
	{/if}
	{#if reason}
		<p class="live-fallback-line xoxd-mv-reason" role="status">{reason}</p>
	{/if}
</div>

<style>
	.xoxd-mixup-viewer {
		display: grid;
		gap: 8px;
		padding: 12px;
		font-size: 20px;
		line-height: 1.3;
		color: var(--color-surface-50, #fff1f1);
		background: var(--color-surface-900, #07050a);
		outline-offset: 3px;
	}
	.xoxd-mixup-viewer:focus-visible {
		outline: 3px solid var(--color-primary-400, #f5184c);
	}
	.xoxd-mixup-viewer p,
	figure {
		margin: 0;
	}
	.xoxd-mv-code code {
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 28px;
		overflow-wrap: anywhere;
	}
	.xoxd-mv-panels {
		display: grid;
		grid-template-columns: minmax(300px, 1fr) auto minmax(300px, 1fr) auto minmax(300px, 1fr);
		gap: 8px;
		align-items: center;
	}
	figcaption,
	.xoxd-mv-axes,
	.xoxd-mv-note,
	.xoxd-mv-chip,
	.xoxd-mv-status,
	.xoxd-mv-reason,
	.xoxd-mv-sum {
		font-size: 18px;
		color: var(--color-surface-200, #d9cfd8);
	}
	canvas {
		display: block;
		width: 100%;
		height: 240px;
		image-rendering: pixelated;
		border: 2px solid var(--color-surface-500, #6b5f6e);
	}
	.xoxd-mv-op {
		font-size: 40px;
		font-weight: 700;
	}
	.xoxd-mv-lower {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
		gap: 8px 16px;
		align-items: start;
	}
	.xoxd-mv-slider {
		display: grid;
		gap: 4px;
	}
	.xoxd-mv-slider input {
		width: 100%;
		accent-color: var(--color-primary-500, #cc003b);
	}
	.xoxd-mv-targets {
		border-collapse: collapse;
		font-variant-numeric: tabular-nums;
	}
	.xoxd-mv-targets caption {
		caption-side: top;
		text-align: left;
		font-size: 18px;
	}
	.xoxd-mv-targets td {
		padding: 4px 12px;
		border: 2px solid var(--color-surface-500, #6b5f6e);
	}
	/* The strike is carried by <s> and the words "label discarded", not by colour. */
	.xoxd-mv-dropped s {
		text-decoration-thickness: 3px;
	}
	.xoxd-mv-tag {
		font-style: italic;
	}
	.xoxd-mv-rules {
		display: flex;
		gap: 8px;
	}
	.xoxd-mv-rules button {
		min-height: 44px;
		font-size: 18px;
	}
	.xoxd-mv-rules button[aria-checked='true'] {
		font-weight: 700;
		text-decoration: underline;
	}
	.xoxd-mv-fallback img {
		display: block;
		width: 100%;
		height: auto;
	}
</style>
