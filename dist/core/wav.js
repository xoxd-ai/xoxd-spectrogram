/**
 * Samples in [-1, 1) from a mono 16-bit PCM WAV at `sampleRate`, walking RIFF chunks;
 * null for anything else (LiveLab::Signal.pcm16_wav, value / 32768).
 */
export function pcm16Wav(bytes, sampleRate) {
    const view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new DataView(bytes);
    const tag = (offset) => String.fromCharCode(...Array.from({ length: 4 }, (_, index) => view.getUint8(offset + index)));
    if (view.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE')
        return null;
    let offset = 12;
    let format = null;
    while (offset + 8 <= view.byteLength) {
        const id = tag(offset);
        const size = view.getUint32(offset + 4, true);
        const body = offset + 8;
        if (id === 'fmt ' && size >= 16) {
            // audio format, channels, rate, bits
            format = [
                view.getUint16(body, true),
                view.getUint16(body + 2, true),
                view.getUint32(body + 4, true),
                view.getUint16(body + 14, true),
            ];
        }
        else if (id === 'data') {
            if (!format || format[0] !== 1 || format[1] !== 1 || format[2] !== sampleRate || format[3] !== 16)
                return null;
            let length = Math.min(size, view.byteLength - body);
            length -= length % 2;
            return Float64Array.from({ length: length / 2 }, (_, index) => view.getInt16(body + index * 2, true) / 32_768);
        }
        offset = body + size + (size % 2);
    }
    return null;
}
