/** s from the time constant in frames, T = timeConstant * sampleRate / hop (Params#smoothing). */
export function pcenSmoothing(cfg, params) {
    const frames = (params.timeConstant * cfg.sampleRate) / cfg.hop;
    return (Math.sqrt(1 + 4 * frames ** 2) - 1) / (2 * frames ** 2);
}
/**
 * Streaming PCEN state. M[0] = E[0]; M[t] = (1 - s) M[t-1] + s E[t];
 * PCEN = (E / (eps + M)^gain + bias)^power - bias^power, with E = mel power * inputScale.
 * Same operation order as LiveLab::Signal::Pcen.apply.
 */
export class PcenState {
    cfg;
    params;
    smooth = null;
    s;
    constructor(cfg, params) {
        this.cfg = cfg;
        this.params = params;
        this.s = pcenSmoothing(cfg, params);
    }
    reset() {
        this.smooth = null;
    }
    /** One frame of mel power in, one PCEN frame out. */
    step(row, out = new Float64Array(row.length)) {
        const { gain, bias, power, eps, inputScale: scale } = this.params;
        const offset = bias ** power;
        const s = this.s;
        if (!this.smooth)
            this.smooth = Float64Array.from(row, (value) => value * scale);
        const smooth = this.smooth;
        for (let band = 0; band < row.length; band += 1) {
            const energy = row[band] * scale;
            smooth[band] = (1 - s) * smooth[band] + s * energy;
            out[band] = (energy / (eps + smooth[band]) ** gain + bias) ** power - offset;
        }
        return out;
    }
    /** The smoother M for the last frame (scaled power), for band traces. */
    get memory() {
        return this.smooth;
    }
}
/** Frame-major mel power rows in, frame-major PCEN rows out (Pcen.apply). */
export function pcen(melPowerRows, cfg, params) {
    const state = new PcenState(cfg, params);
    return melPowerRows.map((row) => state.step(row));
}
