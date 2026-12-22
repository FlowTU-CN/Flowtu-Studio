// Correct only a short, constant delay in a continuation's copied prefix.
// A similar groove, a re-synthesized prefix or a repeating waveform cannot
// establish a sample offset. In those cases keep the requested musical cut.
export function continuationOffset(original: AudioBuffer, generated: AudioBuffer, nominalSeconds: number): number {
    const rate = generated.sampleRate
    const span = Math.min(nominalSeconds, original.duration, generated.duration)
    if (!(span >= 1 && rate >= 8000 && original.sampleRate >= 8000 && generated.duration >= nominalSeconds)) return nominalSeconds

    // Search a fixed ±120 ms, even for a several-minute source. At 48 kHz
    // this uses at most 3 × 40 × 11,521 products, without copying the song.
    const radius = Math.round(.12 * rate)
    const stride = Math.max(1, Math.round(rate / 48000))
    const margin = Math.round(.002 * rate)
    const probes = 40
    const indices = new Int32Array(probes)
    const ref = new Float64Array(probes)
    const scores = new Float32Array(2 * radius + 1)
    const left = original.getChannelData(0)
    const right = original.numberOfChannels > 1 ? original.getChannelData(1) : left
    const outL = generated.getChannelData(0)
    const outR = generated.numberOfChannels > 1 ? generated.getChannelData(1) : outL
    const delays: number[] = []

    function scan(power: number) {
        let best = 0, lag = 0
        for (let k = -radius; k <= radius; k += stride) {
            let dot = 0, energy = 0
            for (let j = 0; j < probes; ++j) {
                const p = indices[j] + k
                const x = outL[p] + outR[p]
                dot += x * ref[j]
                energy += x * x
            }
            const score = energy > probes * 1e-8 ? dot / Math.sqrt(power * energy) : 0
            scores[k + radius] = score
            if (score > best) {best = score; lag = k}
        }
        if (best < .85) return
        let alternate = 0
        for (let k = -radius; k <= radius; k += stride) {
            if (Math.abs(k - lag) > margin) alternate = Math.max(alternate, scores[k + radius])
        }
        if (best - alternate >= .04) delays.push(lag)
    }
    for (const fraction of [.22, .5, .78]) {
        let power = 0
        for (let i = 0; i < probes; ++i) {
            // Irregular spacing avoids locking the probes to a periodic tone.
            const jitter = (i * .61803398875) % 1
            const frame = Math.round(rate * (fraction * span + ((i + jitter) / probes - .5) * .16))
            const p = frame * original.sampleRate / rate
            const j = Math.floor(p)
            const sample = .5 * ((left[j] + right[j]) * (1 - p + j) + (left[j + 1] + right[j + 1]) * (p - j))
            indices[i] = frame
            ref[i] = sample
            power += sample * sample
        }
        if (power < probes * 1e-8) continue
        scan(power)
    }
    // Two independent parts must agree to within 0.25 ms. Never move the
    // timeline anchor or change an already accurate cut for a sub-ms shift.
    if (delays.length < 2 || Math.max(...delays) - Math.min(...delays) > rate * .00025) return nominalSeconds
    const seconds = Math.round(delays.reduce((a, b) => a + b, 0) / delays.length) / rate
    if (Math.abs(seconds) < .001 || nominalSeconds + seconds >= generated.duration - .05) return nominalSeconds
    return nominalSeconds + seconds
}
