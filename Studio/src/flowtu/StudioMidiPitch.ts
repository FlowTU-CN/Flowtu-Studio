/** Time offsets are seconds in the rendered clip. Does not quantize a performance. */
export type PitchSpan = {from: number; until: number; pitch: number; velocity: number}
export type PitchInput = {frames: Float32Array[]; sampleRate: number}

// Use the loudest individual channel. Folding opposite-phase stereo to mono can erase the melody.
function downsample({frames, sampleRate}: PitchInput) {
    const stride = Math.max(1, Math.round(sampleRate / 8000))
    let channel = frames[0], loudest = 0
    for (const samples of frames) {
        let energy = 0
        for (let i = 0; i < samples.length; i += 7) energy += samples[i] ** 2
        if (energy > loudest) {loudest = energy; channel = samples}
    }
    const data = new Float32Array(Math.floor(channel.length / stride))
    let peak = 0, prev = 0, dc = 0
    for (let i = 0; i < data.length; i++) {
        let x = 0
        for (let j = 0; j < stride; j++) x += channel[i * stride + j]
        x /= stride
        // Box-filter each input block, smooth adjacent blocks and remove DC.
        const filtered = (x + prev) * .5
        prev = x
        dc += .007 * (filtered - dc)
        data[i] = filtered - dc
        peak = Math.max(peak, Math.abs(data[i]))
    }
    return {data, peak, rate: sampleRate / stride}
}

// Normalized autocorrelation. Prefer the first strong peak to its subharmonics.
// Parabolic interpolation keeps the upper register accurate after decimation.
function fundamental(data: Float32Array, start: number, size: number, rate: number, gate: number, corr: Float64Array) {
    let energy = 0
    for (let i = start; i < start + size; i++) energy += data[i] ** 2
    const rms = Math.sqrt(energy / size)
    if (rms < gate) return
    const minLag = Math.floor(rate / 1300)
    const maxLag = Math.min(corr.length - 1, Math.floor(size * .5))
    let normalizer = 2 * energy, best = 0
    for (let lag = 1; lag <= maxLag; lag++) {
        normalizer -= data[start + lag - 1] ** 2 + data[start + size - lag] ** 2
        if (lag < minLag - 1) continue
        let xy = 0
        for (let i = start; i < start + size - lag; i++) xy += data[i] * data[i + lag]
        corr[lag] = 2 * xy / Math.max(1e-10, normalizer)
        if (lag >= minLag) best = Math.max(corr[lag], best)
    }
    const threshold = Math.max(.76, best * .92)
    for (let lag = minLag; lag < maxLag; lag++) {
        const a = corr[lag - 1], b = corr[lag], c = corr[lag + 1]
        if (b < threshold || a > b || c >= b) continue
        const period = lag + .5 * (a - c) / (a - 2 * b + c)
        const pitch = Math.round(69 + 12 * Math.log2(rate / period / 440))
        if (pitch > 0 && pitch < 128) return {pitch, rms}
    }
    return undefined
}

/** Monophonic only. Silence and unpitched material produce no notes. */
export function extractMelody(input: PitchInput): PitchSpan[] {
    const {data, peak, rate} = downsample(input)
    if (peak < 1e-5) return []
    const hop = Math.round(rate * .01), size = hop * 6
    const gate = Math.max(1e-5, peak * .012)
    const corr = new Float64Array(Math.ceil(rate / 34) + 1)
    const frames = []
    for (let i = 0; i + size <= data.length; i += hop) {
        frames.push(fundamental(data, i, size, rate, gate, corr))
    }
    const notes: PitchSpan[] = []
    let first = 0
    for (let i = 1; i <= frames.length; i++) {
        const value = frames[first], here = frames[i]
        if (i < frames.length && here?.pitch === value?.pitch) continue
        // Bridge up to two unstable frames at attacks, string bends or breaths.
        if (value && (frames[i + 1]?.pitch === value.pitch || frames[i + 2]?.pitch === value.pitch)) continue
        if (value && i - first >= 6) {
            const from = first === 0 ? 0 : ((first - .5) * hop + size * .5) / rate
            const until = i === frames.length ? data.length / rate : ((i - .5) * hop + size * .5) / rate
            const previous = notes.at(-1)
            if (previous && previous.pitch === value.pitch && from - previous.until < .045) previous.until = until
            else notes.push({pitch: value.pitch, from, until, velocity: .28 + Math.min(.63, Math.sqrt(value.rms / peak) * .72)})
        }
        first = i
    }
    return notes
}
