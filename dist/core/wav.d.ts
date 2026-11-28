/**
 * Samples in [-1, 1) from a mono 16-bit PCM WAV at `sampleRate`, walking RIFF chunks;
 * null for anything else (LiveLab::Signal.pcm16_wav, value / 32768).
 */
export declare function pcm16Wav(bytes: ArrayBuffer | Uint8Array, sampleRate: number): Float64Array | null;
