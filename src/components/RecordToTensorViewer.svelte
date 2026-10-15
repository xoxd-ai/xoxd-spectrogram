<script module lang="ts">
	import { lut, type PaletteName } from '../core/palette.js';

	/**
	 * RecordToTensorViewer (TIN-5116 L2, ruling D14; talk/slide-specs/ml-3-tensors.md slide 2).
	 * Draws the event encoder's own input tensor as the server returns it from
	 * GET /api/live_lab/prepared_corpora/:corpus/recordings/:recording/tensor. The ML worker
	 * computes the tensor and Rails checks its shape, checksum and value range. This component
	 * prints those fields verbatim and maps values to colour over the server's range. It
	 * computes no shape, frame count, score or threshold, binds no keys, and has no save path.
	 */
	export interface ServerTensor {
		shape: number[];
		dtype: 'float32';
		byte_order: 'little';
		layout?: string;
		/** Base64 of the C-order float32 values: [1, 1, bands, frames], band 0 lowest. */
		values: string;
		values_sha256: string;
		value_range: [number, number];
		frontend: { n_mels: number; sample_rate_hz: number; win_length: number; hopsize: number; n_fft: number };
		encoder_id: string;
		embedding_dimensions: number;
		crop: { start_sample: number; end_sample: number; samples: number; sample_rate_hz: number };
		resampled: { samples: number; sample_rate_hz: number };
		source_sha256: string;
		recording_id?: string;
	}
	export type ViewerState = 'live' | 'pending' | 'fallback' | 'empty';

	/** The server's shape array, printed as it arrived: `[1, 1, 128, 50]`. */
	export function shapeText(shape: readonly number[]): string {
		return `[${shape.join(', ')}]`;
	}

	const khz = (hz: number) => `${hz / 1000} kHz`;

	/** One caption line, every number read from the server payload. */
	export function captionText(tensor: ServerTensor): string {
		const { crop, resampled } = tensor;
		return (
			`Float32${shapeText(tensor.shape)} · crop ${crop.start_sample}–${crop.end_sample} @ ${khz(crop.sample_rate_hz)}` +
			` → ${resampled.samples} @ ${khz(resampled.sample_rate_hz)} · sha256 ${tensor.values_sha256.slice(0, 16)}`
		);
	}

	export function modelLabel(tensor: ServerTensor): string {
		return `model input: EfficientAT frontend, ${tensor.frontend.n_mels} bands, ${khz(tensor.frontend.sample_rate_hz)}`;
	}

	/**
	 * Base64 → little-endian float32. The element count must equal the product of the
	 * server's shape; a mismatch is refused, never reshaped.
	 */
	export function decodeValues(tensor: Pick<ServerTensor, 'values' | 'shape'>): Float32Array {
		const binary = atob(tensor.values);
		const count = tensor.shape.reduce((product, size) => product * size, 1);
		if (tensor.shape.length !== 4 || binary.length !== count * 4)
			throw new Error(`tensor holds ${binary.length} bytes; shape ${shapeText(tensor.shape)} needs ${count * 4}`);
		const bytes = new DataView(new ArrayBuffer(binary.length));
		for (let index = 0; index < binary.length; index += 1) bytes.setUint8(index, binary.charCodeAt(index));
		const values = new Float32Array(count);
		for (let index = 0; index < count; index += 1) values[index] = bytes.getFloat32(index * 4, true);
		return values;
	}

	/**
	 * RGBA pixels, `frames` wide and `bands` tall, with band 0 (lowest frequency) on the
	 * bottom row. Colour position is (v − low) / (high − low) over the server's value_range.
	 */
	export function heatPixels(
		values: Float32Array,
		bands: number,
		frames: number,
		range: readonly [number, number],
		palette: PaletteName = 'ember',
	): Uint8ClampedArray<ArrayBuffer> {
		const table = lut(palette);
		const [low, high] = range;
		const span = high > low ? high - low : 1;
		const pixels = new Uint8ClampedArray(new ArrayBuffer(bands * frames * 4));
		for (let band = 0; band < bands; band += 1) {
			const row = bands - 1 - band;
			for (let frame = 0; frame < frames; frame += 1) {
				const level = Math.max(0, Math.min(255, Math.round(((values[band * frames + frame] - low) / span) * 255)));
				pixels.set(table.subarray(level * 4, level * 4 + 4), (row * frames + frame) * 4);
			}
		}
		return pixels;
	}
</script>

<script lang="ts">
	interface Props {
		/** The server payload; null before the first response or after a failure. */
		tensor?: ServerTensor | null;
		/** A request is in flight: the previous tensor stays, greyed. */
		pending?: boolean;
		/** Why the live tensor is not shown (operator token absent, route failed, …). */
		reason?: string;
		/** Committed static figure shown with `reason` when there is no tensor. */
		fallback?: { src: string; alt: string };
		palette?: PaletteName;
		onReady?: () => void;
	}

	let { tensor = null, pending = false, reason = '', fallback, palette = 'ember', onReady }: Props = $props();

	let canvas = $state<HTMLCanvasElement>();
	const decoded = $derived.by(() => {
		if (!tensor) return { values: null, error: '' };
		try {
			return { values: decodeValues(tensor), error: '' };
		} catch (error) {
			return { values: null, error: error instanceof Error ? error.message : String(error) };
		}
	});
	const view = $derived<ViewerState>(
		tensor && decoded.values
			? pending
				? 'pending'
				: 'live'
			: fallback && (reason || decoded.error)
				? 'fallback'
				: 'empty',
	);

	$effect(() => {
		const values = decoded.values;
		if (!canvas || !tensor || !values) return;
		const [, , bands, frames] = tensor.shape;
		canvas.width = frames;
		canvas.height = bands;
		const context = canvas.getContext('2d');
		if (context)
			context.putImageData(
				new ImageData(heatPixels(values, bands, frames, tensor.value_range, palette), frames, bands),
				0,
				0,
			);
		onReady?.();
	});
	$effect(() => {
		if (view === 'fallback' || view === 'empty') onReady?.();
	});
</script>

<div class="xoxd-r2tv card" data-state={view} data-shape={tensor ? shapeText(tensor.shape) : ''} aria-busy={pending}>
	{#if tensor && decoded.values}
		<p class="xoxd-r2tv-label">{modelLabel(tensor)}</p>
		<div
			class="xoxd-r2tv-frame"
			role="img"
			aria-label="Encoder input tensor {shapeText(tensor.shape)}: {tensor
				.shape[2]} mel bands, low frequencies at the bottom, by {tensor.shape[3]} frames"
		>
			<canvas bind:this={canvas} class="xoxd-r2tv-heat" class:xoxd-r2tv-stale={pending} aria-hidden="true"></canvas>
		</div>
		<p class="xoxd-r2tv-caption" aria-live="polite"><code>{captionText(tensor)}</code></p>
		<p class="xoxd-r2tv-next">→ frozen EfficientAT mn10 → {tensor.embedding_dimensions} numbers</p>
		{#if pending}<p class="xoxd-r2tv-status" role="status">Requesting the tensor for the new interval…</p>{/if}
	{:else if fallback && (reason || decoded.error)}
		<figure class="xoxd-r2tv-fallback">
			<img src={fallback.src} alt={fallback.alt} decoding="async" />
		</figure>
	{:else}
		<p class="xoxd-r2tv-status" role="status">
			{pending
				? 'Requesting the encoder input tensor…'
				: 'Select a region of at least 0.25 s to request its encoder input tensor.'}
		</p>
	{/if}
	{#if reason || decoded.error}
		<p class="live-fallback-line xoxd-r2tv-reason" role="status">{decoded.error || reason}</p>
	{/if}
</div>

<style>
	.xoxd-r2tv {
		display: grid;
		gap: 8px;
		padding: 12px;
		font-size: 20px;
		line-height: 1.3;
		color: var(--color-surface-50, #fff1f1);
		background: var(--color-surface-900, #07050a);
	}
	.xoxd-r2tv p {
		margin: 0;
	}
	.xoxd-r2tv-label,
	.xoxd-r2tv-next,
	.xoxd-r2tv-status,
	.xoxd-r2tv-reason {
		font-size: 18px;
		color: var(--color-surface-200, #d9cfd8);
	}
	.xoxd-r2tv-heat {
		width: 100%;
		min-width: 0;
		height: 320px;
		image-rendering: pixelated;
		border: 2px solid var(--color-surface-500, #6b5f6e);
		transition: opacity 120ms linear;
	}
	.xoxd-r2tv-stale {
		opacity: 0.4;
		filter: grayscale(1);
	}
	.xoxd-r2tv-caption code {
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 22px;
		color: inherit;
		overflow-wrap: anywhere;
	}
	.xoxd-r2tv-fallback {
		margin: 0;
	}
	.xoxd-r2tv-fallback img {
		display: block;
		width: 100%;
		height: auto;
	}
</style>
