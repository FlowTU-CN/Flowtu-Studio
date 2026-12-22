// Deterministic selection renderer. Both the browser and offline audition
// harness use the same sample clock, bus order and dynamics.
const dbGain = db => 10 ** (db / 20)
const toDb = level => 20 * Math.log10(Math.max(1e-6, level))
const round = value => Math.round(value * 1e4) / 1e4
const bound = (value, min, max, fallback = 0) =>
    Number.isFinite(value) ? Math.max(min, Math.min(value, max)) : fallback
const stereo = n => [new Float32Array(n), new Float32Array(n)]
const duplicate = pcm => [pcm[0].slice(), (pcm[1] ?? pcm[0]).slice()]

function checkRate(rate) {
    if (!Number.isFinite(rate) || rate < 8000 || rate > 384000) throw RangeError('Invalid sample rate')
}
function checkPCM(pcm, frames = pcm?.[0]?.length) {
    if (!frames || !Array.isArray(pcm) || (pcm.length !== 1 && pcm.length !== 2))
        throw RangeError('Expected non-empty mono or stereo PCM')
    for (const ch of pcm) {
        if (!(ch instanceof Float32Array) || ch.length !== frames)
            throw RangeError('Producer inputs must share the selection length')
        for (let i = 0; i < frames; ++i) {
            if (!Number.isFinite(ch[i])) throw RangeError('Invalid PCM sample')
        }
    }
    return frames
}
function sum(dest, pcm) {
    const [l, r = l] = pcm
    const [a, b] = dest
    for (let i = 0; i < l.length; ++i) {
        a[i] += l[i]
        b[i] += r[i]
    }
}

export function measureProducer(channels, sampleRate) {
    checkRate(sampleRate)
    const frames = checkPCM(channels)
    const [l, r = l] = channels
    const block = Math.round(sampleRate / 100)
    let ll = 0, rr = 0, lr = 0, clipCount = 0, silent = 0, peak = 0
    const threshold = dbGain(-65) ** 2
    for (let start = 0; start < frames; start += block) {
        const end = Math.min(start + block, frames)
        let energy = 0
        for (let i = start; i < end; ++i) {
            const a = l[i], b = r[i]
            const level = Math.max(Math.abs(a), Math.abs(b))
            if (level >= 1) ++clipCount
            peak = Math.max(peak, level)
            ll += a * a
            rr += b * b
            lr += a * b
            energy += a * a + b * b
        }
        if (energy < 2 * (end - start) * threshold) silent += end - start
    }
    const rms = toDb(Math.sqrt((ll + rr) / (2 * frames)))
    const side = Math.max(0, (ll + rr - 2 * lr) / (4 * frames))
    return {
        peakDb:round(toDb(peak)), rmsDb:round(rms), crestDb:round(toDb(peak) - rms),
        sideDb:round(toDb(Math.sqrt(side))), correlation:round(bound(lr / Math.sqrt(ll * rr), -1, 1)),
        clipCount, silentRatio:round(silent / frames), duration:frames / sampleRate
    }
}

// RBJ cookbook biquads, transposed direct form II. State is independent per
// channel and render. There are no filter tails crossing the selection.
function filter(channels, rate, type, hz, gain = 0) {
    if (!hz || (!gain && type !== 'hp')) return
    const w = Math.min(hz / rate, .4) * 2 * Math.PI
    const c = Math.cos(w), s = Math.sin(w)
    const a = Math.sqrt(dbGain(gain))
    let b0, b1, b2, a0, a1, a2
    if (type === 'hp') {
        const alpha = s * Math.SQRT1_2
        b0 = b2 = (1 + c) / 2
        b1 = -1 - c
        a0 = 1 + alpha
        a1 = -2 * c
        a2 = 1 - alpha
    } else if (type === 'mid') {
        const alpha = s / (2 * .82)
        b0 = 1 + alpha * a
        b1 = a1 = -2 * c
        b2 = 1 - alpha * a
        a0 = 1 + alpha / a
        a2 = 1 - alpha / a
    } else {
        const sign = type === 'low' ? 1 : -1
        const x = a + 1, y = a - 1, z = Math.sqrt(2 * a) * s
        b0 = a * (x - sign * y * c + z)
        b1 = 2 * a * (sign * y - x * c)
        b2 = a * (x - sign * y * c - z)
        a0 = x + sign * y * c + z
        a1 = -2 * (sign * y + x * c)
        a2 = x + sign * y * c - z
    }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0
    for (const ch of channels) {
        let x = 0, y = 0
        for (let i = 0; i < ch.length; ++i) {
            const input = ch[i], out = input * b0 + x
            x = input * b1 - out * a1 + y
            y = input * b2 - out * a2
            ch[i] = out
        }
    }
}

// Stereo-linked envelope followers keep attacks centred. The compressor's
// threshold follows programme level to cope with both quiet and hot stems.
function dynamics([l, r], rate, comp, transient, drive) {
    if (!comp && !transient && !drive) return
    const pole = ms => 1 - Math.exp(-1000 / (ms * rate))
    const fastUp = pole(.6), fastDown = pole(30)
    const slowUp = pole(16), slowDown = pole(105)
    let power = 0
    if (comp) {
        for (let i = 0; i < l.length; ++i) power += l[i] ** 2 + r[i] ** 2
    }
    const threshold = bound(toDb(Math.sqrt(power / (2 * l.length))) + 1.5, -42, -12)
    const slope = .82 * comp, attackGain = transient * 7
    const amount = drive * .75, boost = 1 + drive * 4
    const saturate = x => x + amount * (Math.tanh(x * boost) / boost - x)
    let fast = 0, slow = 0
    for (let i = 0; i < l.length; ++i) {
        const v = Math.max(Math.abs(l[i]), Math.abs(r[i]))
        fast += (v - fast) * (v > fast ? fastUp : fastDown)
        slow += (v - slow) * (v > slow ? slowUp : slowDown)
        const attack = Math.max(0, fast - slow) / (.002 + fast)
        const over = comp ? toDb(slow) - threshold : 0
        const knee = over < -3 ? 0 : over > 3 ? over : (over + 3) ** 2 / 12
        const gain = comp || transient ? dbGain(attackGain * attack - slope * knee) : 1
        const a = l[i] * gain, b = r[i] * gain
        l[i] = drive ? saturate(a) : a
        r[i] = drive ? saturate(b) : b
    }
}

function space([l, r], rate, delay, room, bpm) {
    if (delay) {
        // Dotted eighth-note echo with cross-feedback and HF damping.
        const frames = Math.round(rate * 45 / bpm)
        const [a, b] = stereo(frames)
        const pole = 1 - Math.exp(-2 * Math.PI * 4700 / rate)
        let dl = 0, dr = 0
        for (let i = 0; i < l.length; ++i) {
            const j = i % frames
            dl += (a[j] - dl) * pole
            dr += (b[j] - dr) * pole
            a[j] = l[i] + .32 * dr
            b[j] = r[i] + .32 * dl
            l[i] += dl * delay * .75
            r[i] += dr * delay * .75
        }
    }
    if (!room) return
    // Four decorrelated delays, orthogonal feedback matrix, damped recirculation.
    const [a,b,c,d] = [.0297,.0371,.0413,.0437].map(sec => new Float32Array(Math.round(sec * rate)))
    const pole = 1 - Math.exp(-2 * Math.PI * 5100 / rate)
    let w = 0, x = 0, y = 0, z = 0
    for (let i = 0; i < l.length; ++i) {
        const ai = i % a.length, bi = i % b.length, ci = i % c.length, di = i % d.length
        w += (a[ai] - w) * pole
        x += (b[bi] - x) * pole
        y += (c[ci] - y) * pole
        z += (d[di] - z) * pole
        a[ai] = l[i] + .39 * (w + x + y + z)
        b[bi] = r[i] + .39 * (w - x + y - z)
        c[ci] = l[i] + .39 * (w + x - y - z)
        d[di] = r[i] + .39 * (w - x - y + z)
        l[i] += (w - y) * room * .31
        r[i] += (x - z) * room * .31
    }
}

function process(channels, step, rate, bpm) {
    const [l,r] = channels
    if (!step) return
    if (step.mute === true) {
        l.fill(0)
        r.fill(0)
        return
    }
    filter(channels, rate, 'hp', bound(step.highpassHz, 0, 500))
    filter(channels, rate, 'low', 145, bound(step.lowDb, -9, 9))
    filter(channels, rate, 'mid', 1250, bound(step.midDb, -9, 9))
    filter(channels, rate, 'high', 6500, bound(step.highDb, -9, 9))
    dynamics(channels, rate, bound(step.compress, 0, 1), bound(step.transient, -1, 1), bound(step.saturate, 0, 1))
    space(channels, rate, bound(step.delay, 0, 1), bound(step.reverb, 0, 1), bpm)
    const width = bound(step.width, 0, 2, 1)
    const pan = bound(step.pan, -1, 1), level = dbGain(bound(step.gainDb, -28, 12))
    if (width === 1 && pan === 0 && level === 1) return
    const lg = level * Math.sqrt(1 - pan), rg = level * Math.sqrt(1 + pan)
    for (let i = 0; i < l.length; ++i) {
        const mid = .5 * (l[i] + r[i]), side = width * .5 * (l[i] - r[i])
        l[i] = (mid + side) * lg
        r[i] = (mid - side) * rg
    }
}

// Feather to the exact existing waveform at both cuts. Perform this after
// reverb, delay and master processing so an effect never steps across a cut.
function join([l,r], dry, protectedMix, fadeFrames, start = true, end = true, ceiling = Infinity) {
    const fade = Math.min(fadeFrames, Math.ceil(l.length / 2))
    for (let i = 0; i < fade; ++i) {
        const wet = .5 - .5 * Math.cos(Math.PI * i / fade)
        const edge = j => {
            // If the source itself exceeds the output ceiling, retain the
            // limited blend there instead of restoring a clipped sample.
            if (Math.max(Math.abs(dry[0][j]), Math.abs(dry[1][j])) > ceiling) return
            l[j] = wet * l[j] + (1 - wet) * (dry[0][j] - (protectedMix?.[0][j] ?? 0))
            r[j] = wet * r[j] + (1 - wet) * (dry[1][j] - (protectedMix?.[1][j] ?? 0))
        }
        if (start) edge(i)
        if (end && l.length - 1 - i !== i) edge(l.length - 1 - i)
    }
}

// Look ahead 3 ms offline without delaying the output. A protected stem is
// mixed back at unity *after* limiting. Only the backing yields headroom.
// A protected stem already louder than the ceiling cannot be attenuated here.
function limit([l,r], fixed, rate, ceiling) {
    const [vl,vr] = fixed ?? []
    const curve = new Float32Array(l.length)
    const attack = 1 / (.003 * rate)
    const release = 1 - Math.exp(-1 / (.075 * rate))
    const available = (x, voice) => {
        if (x === 0) return 1
        return Math.max(0, (ceiling - (x > 0 ? voice : -voice)) / Math.abs(x))
    }
    let gain = 1, minGain = 1
    for (let i = l.length - 1; i >= 0; --i) {
        const safe = fixed ? Math.min(available(l[i], vl[i]), available(r[i], vr[i])) :
            ceiling / Math.max(Math.abs(l[i]), Math.abs(r[i]))
        gain = Math.min(safe, gain + attack, 1)
        curve[i] = gain
        minGain = Math.min(gain, minGain)
    }
    gain = 1
    for (let i = 0; i < l.length; ++i) {
        gain = curve[i] < gain ? curve[i] : gain + (curve[i] - gain) * release
        l[i] *= gain
        r[i] *= gain
    }
    return {gainReductionDb:round(-toDb(minGain)), start:curve[0] < .99999, end:gain < .99999}
}

export function renderProducer({sampleRate,tracks,plan = [],master,original,fadeMs = 15,ceilingDb = -1,bpm = 120,returnStems = false}) {
    checkRate(sampleRate)
    if (!Array.isArray(tracks) || !tracks.length) throw RangeError('Missing producer tracks')
    const frames = tracks[0]?.channels?.[0]?.length
    const ids = new Set()
    for (const track of tracks) {
        if (typeof track.id !== 'string' || !track.id || ids.has(track.id)) throw RangeError('Invalid producer track id')
        if (track.added && track.protected) throw RangeError('A new track cannot be protected')
        checkPCM(track.channels, frames)
        ids.add(track.id)
    }
    if (original) checkPCM(original, frames)
    const steps = new Map()
    for (const step of plan) {
        if (!ids.has(step.id)) throw RangeError('Unknown producer track id')
        steps.set(step.id, {...steps.get(step.id), ...step})
    }
    const solo = tracks.some(t => !t.protected && steps.get(t.id)?.solo === true)
    const tempo = bound(bpm, 30, 400, 120)
    const stems = []
    const dry = original ? duplicate(original) : stereo(frames)
    const bus = stereo(frames)
    const fixed = tracks.some(t => t.protected) ? stereo(frames) : undefined
    for (const track of tracks) {
        if (!original && !track.added) sum(dry, track.channels)
        const step = steps.get(track.id)
        const mute = !track.protected && (step?.mute === true || (solo && step?.solo !== true))
        if (mute && !returnStems) continue
        const audio = mute ? stereo(frames) : duplicate(track.channels)
        if (!track.protected && !mute) process(audio, step, sampleRate, tempo)
        sum(track.protected ? fixed : bus, audio)
        if (returnStems) stems.push({id:track.id, channels:audio})
    }
    process(bus, master, sampleRate, tempo)
    const fade = Math.round(sampleRate * bound(fadeMs, 0, 500, 15) / 1000)
    const ceiling = dbGain(bound(ceilingDb, -12, 0, -1))
    join(bus, dry, fixed, fade)
    const {gainReductionDb,start,end} = limit(bus, fixed, sampleRate, ceiling)
    // A nearby peak can leave the limiter attacking or releasing across a
    // cut. Restore unity at just that cut, up to 5 ms inside the dry fade.
    if (start || end) join(bus, dry, fixed, Math.min(fade, Math.round(.005 * sampleRate)), start, end, ceiling)
    const mix = fixed ? duplicate(bus) : bus
    if (fixed) sum(mix, fixed)
    return {
        channels:mix, original:dry, accompaniment:bus, stems, gainReductionDb,
        before:measureProducer(dry, sampleRate), metrics:measureProducer(mix, sampleRate)
    }
}
