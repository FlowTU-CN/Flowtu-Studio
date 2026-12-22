// Runs on the audio thread, on output 0 only. Never change the WASM buffers,
// analysis taps, input monitors, recorded audio or offline/stem renders.
export class RealtimeMaster {
    #gain = 1
    #hold = 0
    #holdFrames
    #releaseFrames
    #edgeFrames
    #fromL = 0
    #fromR = 0
    #remaining = 0
    #lastL = 0
    #lastR = 0
    #slopeL = 0
    #slopeR = 0
    #playing = false
    #position = 0
    #splice = false
    #wrap = false

    constructor(sampleRate) {
        this.#edgeFrames = Math.max(2, Math.round(sampleRate * .002))
        this.#holdFrames = Math.round(sampleRate * .03)
        this.#releaseFrames = Math.round(sampleRate * .12)
    }

    // The processor receives transport commands between quanta. The engine can
    // also change state itself (clip launch, loop, count-in, marker or end).
    splice() {this.#splice = true}

    transport(playing, position) {
        this.#wrap = !this.#splice && this.#playing && playing && position < this.#position
        if (playing !== this.#playing) this.#splice = true
        this.#position = position
        this.#playing = playing
    }

    sleep(output) {
        // Web Audio supplies zeroed output when the engine skips rendering.
        if (this.#lastL || this.#lastR || this.#remaining) {
            if (this.#playing || !this.#remaining) this.splice()
            this.process(output)
        }
        this.#playing = false
        this.#gain = 1
        this.#hold = 0
    }

    process(output) {
        const l = output[0], r = output[1]
        const n = l.length
        const gain = this.#gain
        let peak = 0, attack = n, invalid = false
        for (let i = 0; i < n; ++i) {
            if (!Number.isFinite(l[i])) {l[i] = 0; invalid = true}
            if (!Number.isFinite(r[i])) {r[i] = 0; invalid = true}
            const value = Math.max(Math.abs(l[i]), Math.abs(r[i]))
            if (value > peak) peak = value
            if (attack === n && value * gain > 1) attack = i
        }

        // Use the samples already rendered in this quantum as lookahead, with
        // no extra buffer delay. Keep both channels linked. Ramp BEFORE the
        // first overshoot, hold across low-frequency half-cycles, then recover.
        if (peak > 1 || gain < 1) {
            const limit = peak > 1 ? 1 / peak : 1
            let target = gain
            if (limit < gain) {
                target = limit
                this.#hold = this.#holdFrames
            } else if (this.#hold > 0) {
                this.#hold -= n
            } else {
                target = Math.min(limit, gain + n / this.#releaseFrames)
            }
            const ramp = Math.min(n, attack + 1)
            for (let i = 0; i < n; ++i) {
                const scale = i + 1 < ramp ? gain + (target - gain) * (i + 1) / ramp : target
                l[i] *= scale
                r[i] *= scale
            }
            this.#gain = target
        }

        // Do not re-fade natural plugin tails or continuous pause releases.
        // At a known cut, bridge a discontinuity with a short smoothstep.
        let cut = 0
        if (this.#splice || this.#wrap || invalid || (attack === 0 && this.#gain < gain * .95)) {
            if (this.#wrap) {
                // The loop boundary may be inside a quantum.
                let max = Math.max(Math.abs(l[0] - this.#lastL), Math.abs(r[0] - this.#lastR))
                for (let i = 1; i < n; ++i) {
                    const step = Math.max(Math.abs(l[i] - l[i-1]), Math.abs(r[i] - r[i-1]))
                    if (step > max) {max = step; cut = i}
                }
            }
            const prevL = cut ? l[cut-1] : this.#lastL, prevR = cut ? r[cut-1] : this.#lastR
            const slopeL = cut > 1 ? prevL - l[cut-2] : this.#slopeL
            const slopeR = cut > 1 ? prevR - r[cut-2] : this.#slopeR
            if (discontinuous(l, cut, prevL, slopeL) || discontinuous(r, cut, prevR, slopeR)) {
                this.#remaining = this.#edgeFrames
                this.#fromL = prevL
                this.#fromR = prevR
            }
        }
        // A late loop wrap or a high sample rate can span multiple quanta.
        for (let i = cut; this.#remaining > 0 && i < n; ++i) {
            const t = 1 - this.#remaining / this.#edgeFrames, wet = t * t * (3 - 2 * t)
            l[i] = this.#fromL + wet * (l[i] - this.#fromL)
            r[i] = this.#fromR + wet * (r[i] - this.#fromR)
            --this.#remaining
        }
        this.#splice = this.#wrap = false
        this.#lastL = l[n-1]
        this.#lastR = r[n-1]
        this.#slopeL = l[n-1] - l[n-2]
        this.#slopeR = r[n-1] - r[n-2]
    }
}

function discontinuous(channel, index, previous, slope) {
    const nextSlope = index + 1 < channel.length ? channel[index+1] - channel[index] : 0
    return Math.abs(channel[index] - previous) > Math.max(Math.abs(slope), Math.abs(nextSlope)) * 1.25 + .0001
}
