/**
 * @xoxd/spectrogram: Svelte 5 components and a DSP core for the XORuby signal and ML
 * demos. Ruby (LiveLab::Signal, /api/signal/*) is the measured reference; everything
 * computed here is labelled "browser".
 */
export * from './core/index.js';
export * from './worker/index.js';
export { createDspClient, dspWorkerUrl, type DspClientOptions } from './worker/client.svelte.js';

// Demo components (design §5). Each also exports its pure helpers from its module script;
// the statuses are re-exported here for slot code and status snippets.
export { default as LiveSpectrogram } from './components/LiveSpectrogram.svelte';
export { default as FrameScrubber } from './components/FrameScrubber.svelte';
export { default as MelFilterbank } from './components/MelFilterbank.svelte';
export { default as PcenStep } from './components/PcenStep.svelte';
export { default as MixupOp } from './components/MixupOp.svelte';
export { default as RecordToTensor } from './components/RecordToTensor.svelte';
export { default as RecordToTensorViewer } from './components/RecordToTensorViewer.svelte';
export { default as MixupOpViewer } from './components/MixupOpViewer.svelte';
export type {
	LiveSpectrogramProps,
	LiveSpectrogramSource,
	LiveSpectrogramStatus,
	Stage as LiveSpectrogramStage,
} from './components/LiveSpectrogram.svelte';
export type { FrameReference, FrameScrubberStatus } from './components/FrameScrubber.svelte';
export type { MelAxis, MelFilterbankStatus, MelReference } from './components/MelFilterbank.svelte';
export type { PcenStepInput, PcenStepStatus } from './components/PcenStep.svelte';
export type { MixupInput, MixupRule, MixupStatus } from './components/MixupOp.svelte';
export type { RecordToTensorStatus, TensorEvent, Features as RecordFeatures } from './components/RecordToTensor.svelte';
export type { ServerTensor, ViewerState as RecordToTensorViewerState } from './components/RecordToTensorViewer.svelte';
export type { ServerMix, ServerMixup, TargetRule } from './components/MixupOpViewer.svelte';
