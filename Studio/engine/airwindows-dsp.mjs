/*!
 * Airwindows DeBess, ToTape6 and ClipOnly2, adapted from WinVST processReplacing.
 * Copyright (c) 2016 airwindows, Copyright (c) 2018 Chris Johnson.
 * MIT license, see airwindows-LICENSE.txt and airwindows-sources.md.
 * Upstream 2b01569fde968f0ff7cd6c8caa0cbb5bea7eff89.
 */

// Controls are normalized VST floats. The first block sets the exact requested
// values. Subsequent gain, mix and monitoring changes ramp across block edges.
function control(params, index, fallback = 0.5) {
    const v = params?.[index]
    return Number.isFinite(v) ? Math.fround(Math.min(1, Math.max(0, v))) : fallback
}
function gain(value) {
    return Math.pow(10, ((value - 0.5) * 24) / 20)
}
class Ramp {
    constructor(rate) {
        this.duration = Math.max(1, Math.round(rate * 0.005))
        this.reset()
    }
    reset() {
        this.current = this.target = NaN
        this.remaining = this.increment = 0
    }
    set(value) {
        if (value === this.target) return
        this.target = value
        if (Number.isNaN(this.current)) {
            this.current = value
            return
        }
        this.remaining = this.duration
        this.increment = (value - this.current) / this.duration
    }
    next() {
        if (this.remaining === 0) return this.current
        this.current = --this.remaining === 0 ? this.target : this.current + this.increment
        return this.current
    }
}

// frexpf exponent scales for 32-bit floating point dither. One scratch word per
// module, used synchronously. No sample processing allocates objects or buffers.
const ditherWord = new Float32Array(1)
const ditherBits = new Uint32Array(ditherWord.buffer)
const ditherScales = new Float64Array(256)
for (let i = 0; i < 256; ++i) ditherScales[i] = 5.5e-36 * Math.pow(2, (i === 0 ? 0 : i - 126) + 62)
function dither(channel, sample) {
    let word = channel.seed
    word ^= word << 13
    word ^= word >>> 17
    word ^= word << 5
    channel.seed = word >>> 0
    ditherWord[0] = sample
    const exponent = (ditherBits[0] >>> 23) & 255
    const scale = exponent === 0 && ditherWord[0] !== 0
        ? 5.5e-36 * Math.pow(2, Math.floor(Math.log2(Math.abs(ditherWord[0]))) + 63)
        : ditherScales[exponent]
    return sample + (channel.seed - 0x7fffffff) * scale
}
function denormal(sample, seed) {
    return Math.abs(sample) < 1.18e-23 ? seed * 1.18e-17 : sample
}

class DeBessChannel {
    constructor() {
        this.samples = new Float64Array(41)
        this.slews = new Float64Array(41)
        this.iir = new Float64Array(2)
        this.ratio = new Float64Array(2)
    }
    reset(seed) {
        this.seed = seed
        this.samples.fill(0)
        this.slews.fill(0)
        this.iir.fill(0)
        this.ratio.fill(1)
    }
    run(raw, fx, input, output, wet) {
        const original = Math.fround(raw * input)
        const sample = denormal(original, this.seed)
        const s = this.samples
        const m = this.slews
        const sharp = fx.sharp
        const n = Math.floor(sharp)
        for (let x = n; x > 1; --x) s[x] = s[x - 1]
        s[1] = sample
        m[1] = (s[1] - s[2]) * ((s[1] - s[2]) / 1.3)
        for (let x = n - 1; x > 1; --x) m[x] = (s[x] - s[x + 1]) * ((s[x - 1] - s[x]) / 1.3)
        let sense = Math.abs(m[1] - m[2]) * sharp * sharp
        for (let x = n - 1; x > 0; --x) {
            const mult = Math.abs(m[x] - m[x + 1]) * sharp * sharp
            if (mult < 1) sense *= mult
        }
        sense = Math.min(1 + fx.intensity * fx.intensity * sense, fx.intensity)
        const i = fx.phase
        const filtered = this.iir[i] = this.iir[i] * (1 - fx.filter) + sample * fx.filter
        const ratio = this.ratio[i] = Math.min(this.ratio[i] * (1 - fx.speed) + sense * fx.speed, fx.depth)
        // The original tests A for both phases, but divides by
        // the active phase's ratio. Phase 0 corresponds to B, phase 1 to A.
        const result = this.ratio[1] > 1 && ratio > 0 ? filtered + (sample - filtered) / ratio : sample
        const monitor = fx.sense.current
        const heard = result * (1 - monitor) + (original - result) * monitor
        return dither(this, heard) * output * wet + raw * (1 - wet)
    }
}
class DeBess {
    constructor(rate) {
        this.scale = (1 / 44100) * rate
        this.sense = new Ramp(rate)
    }
    reset() {
        this.sense.reset()
        this.phase = 0
    }
    configure(p) {
        this.intensity = Math.pow(control(p, 0, 0), 5) * (8192 / this.scale)
        this.sharp = Math.max(2, control(p, 1) * 40)
        this.speed = 0.1 / this.sharp
        this.depth = 1 / (control(p, 2) + 0.0001)
        this.filter = control(p, 3)
        this.sense.set(control(p, 4, 0) > 0.49999 ? 1 : 0)
    }
    advance() {
        this.sense.next()
    }
}

class ClipChannel {
    reset() {
        this.last = this.dry = 0
        this.positive = this.negative = false
    }
    run(raw, input, output, wet) {
        let x = Math.max(-4, Math.min(4, Math.fround(raw * input)))
        let last = this.last
        if (this.positive) {
            last = x < last ? 0.7058208 + x * 0.2609148 : 0.2491717 + last * 0.7390851
        }
        this.positive = x > 0.9549925859
        if (this.positive) x = Math.fround(0.7058208 + last * 0.2609148)
        if (this.negative) {
            last = x > last ? -0.7058208 + x * 0.2609148 : -0.2491717 + last * 0.7390851
        }
        this.negative = x < -0.9549925859
        if (this.negative) x = Math.fround(-0.7058208 + last * 0.2609148)
        // WinVST copies intermediate[spacing] down to [0] in descending
        // order within one iteration. Its effective latency is one sample.
        this.last = x
        const dry = this.dry
        this.dry = raw
        return Math.fround(last) * output * wet + dry * (1 - wet)
    }
}

function bandpass(frequency, resonance) {
    const k = Math.tan(Math.PI * frequency)
    const norm = 1 / (1 + k / resonance + k * k)
    return {
        a: (k / resonance) * norm,
        b: 2 * (k * k - 1) * norm,
        c: (1 - k / resonance + k * k) * norm
    }
}
function filter(x, coefficients, state, i) {
    const value = x * coefficients.a + state[i]
    state[i] = -value * coefficients.b + state[i + 1]
    state[i + 1] = -x * coefficients.a - value * coefficients.c
    return Math.asin(Math.min(1, Math.max(-1, value)))
}
function suppress(value, amount) {
    if (value > amount) value -= amount
    if (value < -amount) value += amount
    return value
}
const softness = 0.618033988749894848204586
const limit = 0.99
function adClip(x, last) {
    if (last >= limit) last = x < limit ? limit * softness + x * (1 - softness) : limit
    if (last <= -limit) last = x > -limit ? -limit * softness + x * (1 - softness) : -limit
    if (x > limit) x = last < limit ? limit * softness + last * (1 - softness) : limit
    if (x < -limit) x = last > -limit ? -limit * softness + last * (1 - softness) : -limit
    return x
}

class TapeChannel {
    constructor(size) {
        this.delay = new Float64Array(size)
        this.roll = new Float64Array(2)
        this.bump = new Float64Array(2)
        this.filters = new Float64Array(8)
    }
    reset(seed) {
        this.seed = seed
        this.last = 0
        this.delay.fill(0)
        this.roll.fill(0)
        this.bump.fill(0)
        this.filters.fill(0)
    }
    run(raw, fx, input, output, wet) {
        const dry = denormal(raw, this.seed)
        this.delay[fx.write] = input < 1 ? dry * input : dry
        const sample = this.delay[fx.first] * (1 - fx.frac) + this.delay[fx.second] * fx.frac
        const i = fx.phase
        const amount = fx.rollAmount
        this.roll[i] = this.roll[i] * (1 - amount) + sample * amount
        const highs = sample - this.roll[i]
        const head = this.bump[i] + sample * 0.05
        const resonance = Math.sin(head - head * head * head * fx.bumpFreq)
        this.bump[i] = filter(resonance, fx.bumpFilter, this.filters, i * 2)
        let x = filter(Math.sin(sample), fx.tapeFilter, this.filters, 4 + i * 2)
        const ground = sample - x
        if (input > 1) x *= input
        const soften = 1 - Math.cos(Math.min(Math.abs(highs) * 1.57079633, 1.57079633))
        if (highs > 0) x -= soften
        if (highs < 0) x += soften
        const attenuation = (1 - Math.abs(x)) * 0.00013
        this.bump[0] = suppress(this.bump[0], attenuation)
        this.bump[1] = suppress(this.bump[1], attenuation)
        x += (this.bump[0] + this.bump[1]) * (fx.bumpControl * input)
        x = Math.max(-1, Math.min(1, x))
        const mojo = Math.pow(Math.abs(x), 0.25)
        if (mojo > 0) x = Math.sin(x * mojo * Math.PI * 0.5) / mojo
        this.last = adClip((x + ground) * output, this.last)
        x = Math.max(-limit, Math.min(limit, this.last))
        return dither(this, x * wet + dry * (1 - wet))
    }
}
class ToTape6 {
    constructor(rate) {
        this.scale = (1 / 44100) * rate
        this.bumpFreq = 0.12 / this.scale
        this.bumpFilter = bandpass(0.007 / this.scale, 0.0009)
        this.tapeFilter = bandpass(0.032 / this.scale, 0.0007)
        // Keep the original 500 slots through 96 kHz, then expand to
        // accommodate the maximum modulation excursion at high sample rates.
        this.size = Math.max(500, Math.ceil(this.scale * 140) + 2)
        this.flutter = new Ramp(rate)
    }
    reset() {
        this.phase = 0
        this.write = 1
        this.rate = this.nextMax = 0.5
        this.sweep = Math.PI
        this.flutter.reset()
    }
    configure(p) {
        const soften = control(p, 1)
        // Avoid an unstable one-pole filter on low-rate offline input.
        this.rollAmount = Math.min(1.999, (1 - soften * soften * 0.45) / this.scale)
        this.bumpControl = control(p, 2) * 0.25
        this.flutter.set(control(p, 3))
    }
    advance(seed) {
        // One shared flutter oscillator drives both channels.
        if (--this.write < 0) this.write = this.size - 1
        const flutter = this.flutter.next()
        const depth = flutter * flutter * this.scale * 70
        const trim = (0.0024 * flutter * flutter) / this.scale
        const delay = depth + depth * (this.rate * this.rate) * Math.sin(this.sweep)
        this.frac = delay - Math.floor(delay)
        this.first = this.write + Math.floor(delay)
        if (this.first >= this.size) this.first -= this.size
        this.second = this.first + 1 === this.size ? 0 : this.first + 1
        this.rate = this.rate * (1 - trim) + this.nextMax * trim
        this.sweep += this.rate * trim
        if (this.sweep >= 2 * Math.PI) {
            this.sweep -= Math.PI
            this.nextMax = 0.24 + (seed / 0xffffffff) * 0.74
        }
    }
}

/**
 * In-place stereo DSP. Pass normalized values in the following order:
 * debess    intense, sharp, depth, filter, sense, input, output, mix
 * totape6   input, soften, headBump, flutter, output, mix
 * cliponly2 input, output, mix
 * All missing values use upstream defaults or unity/full wet for host controls.
 */
export function createAirwindowsDSP(id, sampleRate) {
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 768000) {
        throw new RangeError('Invalid Airwindows sample rate')
    }
    const input = new Ramp(sampleRate)
    const output = new Ramp(sampleRate)
    const mix = new Ramp(sampleRate)
    let fx, l, r, inputSlot, outputSlot
    switch (id) {
        case 'debess':
            fx = new DeBess(sampleRate)
            l = new DeBessChannel()
            r = new DeBessChannel()
            inputSlot = 5
            outputSlot = 6
            break
        case 'totape6':
            fx = new ToTape6(sampleRate)
            l = new TapeChannel(fx.size)
            r = new TapeChannel(fx.size)
            inputSlot = 0
            outputSlot = 4
            break
        case 'cliponly2':
            l = new ClipChannel()
            r = new ClipChannel()
            inputSlot = 0
            outputSlot = 1
            break
        default: throw new RangeError('Unknown Airwindows processor: ' + id)
    }
    function reset() {
        input.reset()
        output.reset()
        mix.reset()
        fx?.reset()
        l.reset(0x12345678)
        r.reset(0x87654321)
    }
    function process(left, right, offset, length, params) {
        if (length <= 0) return
        input.set(gain(control(params, inputSlot)))
        output.set(gain(control(params, outputSlot)))
        mix.set(control(params, outputSlot + 1, 1))
        fx?.configure(params)
        for (let i = offset, end = offset + length; i < end; ++i) {
            const pre = input.next(), post = output.next(), wet = mix.next()
            const x = Number.isFinite(left[i]) ? left[i] : 0
            const y = Number.isFinite(right[i]) ? right[i] : 0
            if (fx) {
                fx.advance(l.seed)
                left[i] = l.run(x, fx, pre, post, wet)
                right[i] = r.run(y, fx, pre, post, wet)
                fx.phase ^= 1
            } else {
                left[i] = l.run(x, pre, post, wet)
                right[i] = r.run(y, pre, post, wet)
            }
        }
    }
    reset()
    return { process, reset }
}
