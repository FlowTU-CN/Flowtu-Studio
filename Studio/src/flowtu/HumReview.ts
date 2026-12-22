import {FFT} from '@opendaw/lib-dsp'
import type {PitchSpan} from './StudioMidiPitch'

type Review = {state: 'match' | 'uncertain' | 'mismatch', matched: number, total: number, offset: number, cues?:number[]}
type InspectedNote = {hit: boolean, pitch: number, heard?: number, from: number, until: number, support: number}
type Inspection = {notes: InspectedNote[], matched: number, total: number, offset: number}
const fps = 40, size = 1024

// Estimate one dominant pitch independently of the expected notes. Looking for
// each expected pitch in the mix would also find it inside accompanying chords.
function leadTracker(audio: AudioBuffer, isolated: boolean) {
    const left = audio.getChannelData(0), right = audio.numberOfChannels > 1 ? audio.getChannelData(1) : left
    const stride = Math.max(1, Math.round(audio.sampleRate / 8000))
    const rate = audio.sampleRate / stride, width = Math.min(size, Math.round(.096 * rate))
    const window = Float32Array.from({length: width}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / width))
    const fft = new FFT(size), real = new Float32Array(size), imag = new Float32Array(size)
    const power = new Float32Array(size / 2), hz = new Float32Array(size / 2), peaks = new Float32Array(size / 2)
    return (seconds: number): number => {
        const start = Math.round(seconds * audio.sampleRate - width * stride / 2)
        let stereo = 0, mono = 0
        for (let i = 0; i < width; i++) {
            let l = 0, r = 0
            const lo = start + stride * i
            for (let j = Math.max(0, lo); j < Math.min(lo + stride, left.length); j++) {
                l += left[j]
                r += right[j]
            }
            stereo += l*l + r*r
            mono += (l+r)**2
            real[i] = (l + r) * .5
            imag[i] = l
        }
        if (!(stereo > width * stride**2 * 1e-8)) return 0
        // Prefer the centre channel, with a fallback for opposite-phase stereo.
        if (mono < .1 * stereo) real.set(imag.subarray(0, width))
        for (let i = 0; i < width; i++) real[i] *= window[i]
        real.fill(0, width)
        imag.fill(0)
        fft.process(real, imag)
        const low = Math.ceil(65 * size / rate), high = Math.min(power.length - 1, Math.floor(3200 * size / rate))
        let max = 0, sum = 0
        for (let i = low - 1; i <= high; i++) {
            const value = power[i] = real[i]**2 + imag[i]**2
            max = Math.max(max, value)
            sum += value
        }
        if (!(max > sum * .06)) return 0 // broadband noise or transient
        let count = 0, energy = 0
        for (let i = low; i < high; i++) {
            const a = power[i-1], b = power[i], c = power[i+1]
            if (b < max * .01 || b < a || b <= c) continue
            const x = Math.sqrt(a), y = Math.sqrt(b), z = Math.sqrt(c)
            hz[count] = (i + .5 * (x-z) / (x-2*y+z)) * rate / size
            peaks[count++] = b
            energy += b
        }
        // Require an actual fundamental and a dominant family of harmonics.
        // Unrelated simultaneous tones count against the candidate.
        let best = 0, pitch = 0
        for (let i = 0; i < count && hz[i] < 1100; i++) {
            if (hz[i] < 75 || peaks[i] < max * .04) continue
            let support = peaks[i]
            for (let j = i + 1; j < count; j++) {
                const harmonic = Math.round(hz[j] / hz[i])
                if (harmonic >= 2 && harmonic <= 10 && Math.abs(hz[j] - harmonic * hz[i]) < Math.max(4, hz[j] * .014))
                    support += peaks[j]
            }
            if (support > best) {
                best = support
                pitch = Math.round(69 + 12 * Math.log2(hz[i] / 440))
            }
        }
        return best > energy * (isolated ? .65 : .76) ? pitch : 0
    }
}

/**
 * Counts stable reference notes (>= 100 ms) at one common octave and time
 * shift. Positive offset means the phrase starts later in the returned audio.
 * A mix can support the presence of a melody, never the identity of its singer.
 * No trimming, stretching or writes to the audio buffer.
 */
export async function reviewHumMelody(spans: readonly PitchSpan[], audio: AudioBuffer,
                                      signal: AbortSignal, isolated: boolean): Promise<Review> {
    return evaluate(spans, audio, signal, isolated)
}

/** Inspect a known cue on an isolated voice. Keep score positions absolute,
 * report the singer's microtiming separately, and never search other refrains.
 * Support is the fraction of all frames on target. Only a majority pitch is
 * reported as heard, so a few leaked or tied frames cannot imply a substitution. */
export async function inspectHumPhrase(spans: readonly PitchSpan[], audio: AudioBuffer, start: number,
                                      signal: AbortSignal): Promise<Inspection> {
    signal.throwIfAborted()
    if (!Number.isFinite(start) || start < 0) throw new RangeError('Invalid phrase start')
    const notes: InspectedNote[] = []
    const {matched, total, offset} = await evaluate(spans, audio, signal, true, {start, notes})
    return {notes, matched, total, offset}
}

async function evaluate(spans: readonly PitchSpan[], audio: AudioBuffer, signal: AbortSignal, isolated: boolean,
                        cue?: {start: number, notes: InspectedNote[]}): Promise<Review> {
    signal.throwIfAborted()
    const reference = spans.filter(s => s.until - s.from >= .1 - 1e-6)
    if (cue) for (const s of reference) cue.notes.push({hit: false, pitch: s.pitch, support: 0,
        from: cue.start + s.from, until: cue.start + s.until})
    const notes = reference.map(s => ({
        from: Math.round(s.from * fps), until: Math.round(s.until * fps), pitch: s.pitch
    }))
    const total = notes.length
    const unknown: Review = {state: 'uncertain', matched: 0, total, offset: 0}
    if (notes.some((s, i) => !Number.isFinite(s.from + s.until) || s.from < (notes[i-1]?.until ?? 0)
        || !Number.isInteger(s.pitch) || s.pitch < 1 || s.pitch > 127)) return unknown
    const changes = notes.filter((s, i) => i && s.pitch !== notes[i-1].pitch).length
    const enoughChanges = changes >= 3 && new Set(notes.map(s => s.pitch % 12)).size >= 3
    if (!total || (!enoughChanges && !cue) || !audio.numberOfChannels) return unknown
    // Keep local frame zero 200 ms before the expected phrase, so even a
    // start between frame boundaries is measured relative to its exact time.
    const radius = Math.round(.2 * fps)
    const origin = cue ? cue.start - radius / fps : 0
    const available = Math.round((audio.length / audio.sampleRate - origin) * fps)
    const length = cue ? Math.min(available, notes[total-1].until + 2 * radius) : available
    const first = cue ? Math.max(0, Math.ceil(-origin * fps - 1e-6) - notes[0].from) : 0 - notes[0].from
    const last = length - notes[total-1].until
    if (last < first) return unknown

    // Yield during both the spectral scan and the alignment search, even for a
    // full-length song. Keep the original PCM owned by the DAW throughout.
    let deadline = 0
    const pause = async () => {
        await new Promise(resolve => setTimeout(resolve, 0))
        signal.throwIfAborted()
        deadline = performance.now() + 10
    }
    const track = leadTracker(audio, isolated)
    const melody = new Uint8Array(length)
    const voiced = new Uint32Array(length + 1)
    const stable = new Set<number>()
    for (let i = 0; i < length; i++) {
        if (i % 32 === 0 && performance.now() >= deadline) await pause()
        const pitch = melody[i] = track(origin + (i + .5) / fps)
        voiced[i+1] = voiced[i] + (pitch ? 1 : 0)
        if (pitch && pitch === melody[i-1] && pitch === melody[i-2] && pitch === melody[i-3]) stable.add(pitch)
    }
    function describe(shift: number, octave: number, hits?: Uint8Array) {
        if (!cue) return
        const histogram = new Uint16Array(128)
        for (let i = 0; i < total; i++) {
            const s = notes[i], note = cue.notes[i], frames = s.until - s.from
            note.pitch = s.pitch + octave
            note.hit = !!hits?.[i]
            histogram.fill(0)
            for (let j = s.from + shift; j < s.until + shift; j++) {
                const pitch = melody[j]
                if (pitch && ++histogram[pitch] > frames / 2) note.heard = pitch
            }
            note.support = (histogram[note.pitch] ?? 0) / frames
        }
    }
    if (stable.size < 3 || !enoughChanges) {
        // A drone can be described but supplies no melodic confirmation.
        describe(radius, 0)
        return unknown
    }
    // Prefix counts let each alignment check the complete duration of every
    // note, including long sustains, for the cost of two lookups per note.
    const counts = new Map<number, Uint32Array>()
    const countPitch = (pitch: number) => {
        let series = counts.get(pitch)
        if (!series) {
            series = new Uint32Array(length + 1)
            for (let i = 0; i < length; i++) series[i+1] = series[i] + (melody[i] === pitch ? 1 : 0)
            counts.set(pitch, series)
        }
        return series
    }
    const duration = notes.reduce((n, s) => n + s.until - s.from, 0)
    let best = 0, maxVoiced = 0, maxHits = 0
    let bestShift = cue ? radius : 0, bestOctave = 0
    const bestHits = cue ? new Uint8Array(total) : undefined
    let result = unknown
    const hits=new Uint8Array(total)
    for (const octave of [0, -12, 12]) {
        const series = notes.map(s => countPitch(s.pitch + octave))
        for (let shift = first; shift <= last; shift++) {
            if ((shift - first) % 128 === 0 && performance.now() >= deadline) await pause()
            let matched = 0, support = 0, heard = 0, transitions = 0, previousHit = false
            let firstHit = false
            const classes = new Set<number>()
            for (let i = 0; i < total; i++) {
                const s = notes[i], a = s.from + shift, b = s.until + shift
                const correct = series[i][b] - series[i][a]
                heard += voiced[b] - voiced[a]
                support += correct
                let hit = correct >= (b-a) * (isolated ? .52 : .6)
                // A sustained tone across a written rest cannot establish a
                // fresh attack. A mix may have other instruments in that rest.
                const gap = i ? s.from - notes[i-1].until : 0
                if (hit && gap && (s.pitch === notes[i-1].pitch || gap >= 6)) {
                    const margin = gap >= 6 ? 1 : 0
                    const lo = notes[i-1].until + shift + margin, hi = a - margin
                    const filled = isolated ? voiced[hi] - voiced[lo] : series[i][hi] - series[i][lo]
                        + (s.pitch === notes[i-1].pitch ? 0 : series[i-1][hi] - series[i-1][lo])
                    if (filled > (hi-lo) * .6) hit = false
                }
                hits[i]=Number(hit)
                if (hit) {
                    matched++
                    classes.add(s.pitch % 12)
                    if (i === 0) firstHit = true
                    if (previousHit && notes[i-1].pitch !== s.pitch) {
                        // Both sides of a pitch change must occur within 125 ms
                        // of their expected boundaries, even for long notes.
                        const end = notes[i-1].until + shift
                        if (series[i-1][end] > series[i-1][Math.max(0, end-5)]
                            && series[i][Math.min(length, a+5)] > series[i][a]) transitions++
                    }
                }
                previousHit = hit
            }
            maxVoiced = Math.max(maxVoiced, heard)
            maxHits = Math.max(maxHits, matched)
            const score = matched / total + support / duration + transitions / changes
            if (score <= best) continue
            best = score
            if (bestHits) {
                bestShift = shift
                bestOctave = octave
                bestHits.set(hits)
            }
            // Anchor both ends so an ascending scale in the wrong key cannot
            // pass simply by moving the entire comparison over by one note.
            const match = firstHit && previousHit && classes.size >= 3
                && transitions >= Math.max(3, changes * (isolated ? .6 : .7))
                && matched >= total * (isolated ? .75 : .85) && support >= duration * (isolated ? .65 : .75)
            result = {state: match ? 'match' : 'uncertain', matched, total, offset: transitions >= 2 ? shift / fps : 0}
            // Cluster nearby misses into short listening cues. Only suggest
            // positions when the isolated line has an identifiable alignment.
            if(!cue && isolated && matched<total && matched>=total*.5 && transitions>=2){
                const cues:number[]=[]
                for(let i=0;i<total && cues.length<4;i++){
                    const at=(notes[i].from+shift)/fps
                    if(!hits[i]&&(!cues.length||at-cues[cues.length-1]>=1))cues.push(at)
                }
                if(cues.length)result.cues=cues
            }
        }
    }
    if (cue) {
        result.offset = (bestShift - radius) / fps
        describe(bestShift, bestOctave, bestHits)
    }
    // A buried voice or a weak/empty stem supplies no negative evidence.
    if (isolated && maxVoiced >= duration * .75 && maxHits < total * .5)
        return {...result, state: 'mismatch'}
    return result
}
