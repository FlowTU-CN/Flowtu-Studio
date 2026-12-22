import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

// Exercise Studio's detector, alignment, splices and PSOLA in memory. Only Web
// Audio storage and the callback that would request a paid take are simulated.
const {buildSync} = createRequire(import.meta.resolve('vite'))('esbuild')
const {outputFiles} = buildSync({
    stdin: {
        contents: "export {repairHum} from './HumRepair'; export {inspectHumPhrase} from './HumReview'",
        resolveDir: fileURLToPath(new URL('../src/flowtu/', import.meta.url))
    },
    bundle: true, platform: 'browser', format: 'esm', write: false
})
const {repairHum, inspectHumPhrase} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

class PCM {
    constructor({sampleRate, length, numberOfChannels}) {
        Object.assign(this, {sampleRate, length, numberOfChannels, duration: length / sampleRate})
        this.channels = Array.from({length: numberOfChannels}, () => new Float32Array(length))
    }
    getChannelData(c) {return this.channels[c]}
}
const saved = globalThis.AudioBuffer
test.before(() => {globalThis.AudioBuffer = PCM})
test.after(() => {
    if (saved === undefined) delete globalThis.AudioBuffer
    else globalThis.AudioBuffer = saved
})

const rate = 16000, starts = [0, 5]
const spans = [57, 60, 62, 64, 60, 59, 55, 57].map((pitch, i) =>
    ({pitch, from: i * .5, until: i * .5 + (i === 7 ? .75 : .375), velocity: .8}))
const total = starts.length * spans.length
const closing = {start: 8.5, end: 9.25}

// The mono singer sits at 75% gain over a stereo backing. The side signal
// cancels exactly when estimating gain, so the expected backing is known.
function song({wrong = [], shift = 0, silent = false, alternate = false, unrelatedMix = false} = {}) {
    const spec = {sampleRate: rate, length: 10 * rate}
    const voice = new PCM({...spec, numberOfChannels: 1}), mix = new PCM({...spec, numberOfChannels: 2})
    const lead = voice.getChannelData(0)
    if (!silent) for (const [pass, start] of starts.entries()) for (const [i, s] of spans.entries()) {
        const index = pass * spans.length + i
        const pitch = s.pitch + shift + (wrong.includes(index) ? 3 : 0)
        const step = 2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12) / rate
        const lo = (start + s.from) * rate, hi = (start + s.until) * rate
        for (let j = lo; j < hi; j++) {
            const phase = (j - lo) * step
            const gain = (alternate ? .19 : .26) * Math.min(1, (j - lo) / 80, (hi - j) / 80)
            lead[j] = gain * (Math.sin(phase) + .55 * Math.sin(2 * phase) + .31 * Math.sin(3 * phase))
        }
    }
    for (let j = 0; j < lead.length; j++) {
        const side = .08 * Math.sin(2 * Math.PI * (alternate ? 147 : 110) * j / rate)
        const centre = unrelatedMix ? 0 : .75 * lead[j]
        mix.channels[0][j] = centre + side
        mix.channels[1][j] = centre - side
    }
    return {mix, voice}
}

const bytes = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength)
function job(pair, retake = async () => pair) {
    const control = new AbortController(), calls = []
    let current = true
    const input = {...pair, spans, starts, signal: control.signal, valid: () => current,
        retake: async correction => {
            calls.push(correction)
            return retake(correction, control)
        }}
    const inputs = [...pair.mix.channels, ...pair.voice.channels]
    const original = inputs.map(channel => channel.slice())
    const run = async () => {
        try {return await repairHum(input)}
        finally {
            inputs.forEach((channel, i) => assert.ok(bytes(channel).equals(bytes(original[i])), 'source PCM changed'))
        }
    }
    return {control, calls, run, invalidate: () => {current = false}}
}

function unchanged(pair, result) {
    assert.deepEqual(result.windows, [])
    assert.equal(result.after, result.before)
    for (const key of ['mix', 'voice']) assert.deepEqual(result[key].channels, pair[key].channels)
}

async function checkClosing(pair, result, source) {
    assert.equal(result.before, total - 1)
    assert.equal(result.after, total)
    assert.equal(result.total, total)
    assert.deepEqual(result.windows, [{...closing, source}])
    const lo = closing.start * rate, hi = closing.end * rate
    for (const key of ['mix', 'voice']) {
        const output = result[key]
        assert.equal(output.sampleRate, rate)
        assert.equal(output.length, pair[key].length)
        assert.equal(output.numberOfChannels, pair[key].numberOfChannels)
        for (let c = 0; c < output.numberOfChannels; c++) {
            const src = pair[key].getChannelData(c), dst = output.getChannelData(c)
            assert.ok(bytes(src.subarray(0, lo)).equals(bytes(dst.subarray(0, lo))))
            assert.ok(bytes(src.subarray(hi)).equals(bytes(dst.subarray(hi))))
            assert.ok(!bytes(src.subarray(lo, hi)).equals(bytes(dst.subarray(lo, hi))))
        }
    }
    // Even inside the repair, only the singer may change. Reject a wholesale
    // replacement of the master or a second, doubled voice.
    for (let c = 0; c < 2; c++) for (let i = lo; i < hi; i++) {
        const delta = result.mix.channels[c][i] - pair.mix.channels[c][i]
        const leadDelta = result.voice.channels[0][i] - pair.voice.channels[0][i]
        assert.ok(Math.abs(delta - .75 * leadDelta) < 1e-6)
    }
    const check = await inspectHumPhrase(spans, result.voice, starts[1], new AbortController().signal)
    assert.equal(check.matched, spans.length)
    assert.equal(check.notes.at(-1).heard, 57)
}

test('two correct phrases skip every retake and leave both sources untouched', async () => {
    const pair = song(), task = job(pair)
    const result = await task.run()
    assert.equal(task.calls.length, 0)
    assert.equal(result.before, total)
    assert.equal(result.total, total)
    unchanged(pair, result)
})

test('a corrected cloud take replaces just one note of the reprise, retaining original backing and exterior PCM', async () => {
    const pair = song({wrong: [15]})
    // This returned song also changes a previously correct note in the first
    // phrase, the entire accompaniment and the singer's level.
    const task = job(pair, async () => song({wrong: [1], alternate: true}))
    const result = await task.run()
    assert.equal(task.calls.length, 1)
    const [{start, end, notes}] = task.calls
    assert.deepEqual({start, end}, closing)
    assert.deepEqual(notes.map(n => [n.heard, n.pitch]), [[60, 57]])
    await checkClosing(pair, result, 'lyria')
})

test('a retake that still misses the pitch falls back to local PSOLA on the original vowel', async () => {
    const pair = song({wrong: [15]})
    const task = job(pair, async () => song({wrong: [15], alternate: true}))
    const result = await task.run()
    assert.equal(task.calls.length, 1)
    await checkClosing(pair, result, 'local')
})

test('three disjoint errors use at most two retakes and preserve previously corrected phrases', async () => {
    const task = job(song({wrong: [3, 7, 15]}), async () => song({alternate: true}))
    const result = await task.run()
    assert.equal(task.calls.length, 2)
    assert.equal(result.before, total - 3)
    assert.equal(result.after, total)
    assert.deepEqual(result.windows, [
        {start: 1.5, end: 1.875, source: 'local'},
        {start: 3.5, end: 4.25, source: 'lyria'},
        {...closing, source: 'lyria'}
    ])
    for (const start of starts) {
        const check = await inspectHumPhrase(spans, result.voice, start, new AbortController().signal)
        assert.equal(check.matched, spans.length)
    }
})

test('a failed retake stops further cloud requests while local correction stays available', async () => {
    const task = job(song({wrong: [7, 15]}), async () => {throw Error('retake failed')})
    const result = await task.run()
    assert.equal(task.calls.length, 1)
    assert.equal(result.before, total - 2)
    assert.equal(result.after, total)
    assert.deepEqual(result.windows.map(w => w.source), ['local', 'local'])
})

test('unrelated melodies, silence and a stem absent from the mix cannot trigger repairs', async () => {
    for (const pair of [song({shift: 5}), song({silent: true}), song({wrong: [15], unrelatedMix: true})]) {
        const task = job(pair)
        const result = await task.run()
        assert.equal(task.calls.length, 0)
        unchanged(pair, result)
    }
})

test('cancellation before analysis or during a retake stops further calls and leaves input PCM intact', async () => {
    const pair = song({wrong: [7, 15]})
    const early = job(pair)
    early.control.abort()
    await assert.rejects(early.run(), {name: 'AbortError'})
    assert.equal(early.calls.length, 0)
    const during = job(pair, async (_, control) => {
        control.abort()
        return song()
    })
    await assert.rejects(during.run(), {name: 'AbortError'})
    assert.equal(during.calls.length, 1)
    const stale = job(pair, async () => {
        stale.invalidate()
        return song()
    })
    await assert.rejects(stale.run(), /工程|选区/)
    assert.equal(stale.calls.length, 1)
})
