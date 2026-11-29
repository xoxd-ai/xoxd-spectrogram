import { type PaletteName } from '../core/palette.js';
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
    frontend: {
        n_mels: number;
        sample_rate_hz: number;
        win_length: number;
        hopsize: number;
        n_fft: number;
    };
    encoder_id: string;
    embedding_dimensions: number;
    crop: {
        start_sample: number;
        end_sample: number;
        samples: number;
        sample_rate_hz: number;
    };
    resampled: {
        samples: number;
        sample_rate_hz: number;
    };
    source_sha256: string;
    recording_id?: string;
}
export type ViewerState = 'live' | 'pending' | 'fallback' | 'empty';
/** The server's shape array, printed as it arrived: `[1, 1, 128, 50]`. */
export declare function shapeText(shape: readonly number[]): string;
/** One caption line, every number read from the server payload. */
export declare function captionText(tensor: ServerTensor): string;
export declare function modelLabel(tensor: ServerTensor): string;
/**
 * Base64 → little-endian float32. The element count must equal the product of the
 * server's shape; a mismatch is refused, never reshaped.
 */
export declare function decodeValues(tensor: Pick<ServerTensor, 'values' | 'shape'>): Float32Array;
/**
 * RGBA pixels, `frames` wide and `bands` tall, with band 0 (lowest frequency) on the
 * bottom row. Colour position is (v − low) / (high − low) over the server's value_range.
 */
export declare function heatPixels(values: Float32Array, bands: number, frames: number, range: readonly [number, number], palette?: PaletteName): Uint8ClampedArray<ArrayBuffer>;
interface Props {
    /** The server payload; null before the first response or after a failure. */
    tensor?: ServerTensor | null;
    /** A request is in flight: the previous tensor stays, greyed. */
    pending?: boolean;
    /** Why the live tensor is not shown (operator token absent, route failed, …). */
    reason?: string;
    /** Committed static figure shown with `reason` when there is no tensor. */
    fallback?: {
        src: string;
        alt: string;
    };
    palette?: PaletteName;
    onReady?: () => void;
}
declare const RecordToTensorViewer: import("svelte").Component<Props, {}, "">;
type RecordToTensorViewer = ReturnType<typeof RecordToTensorViewer>;
export default RecordToTensorViewer;
