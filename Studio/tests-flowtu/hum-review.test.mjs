import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

// Bundle the same openDAW FFT as Studio without writing a test build to disk.
const {buildSync} = createRequire(import.meta.resolve('vite'))('esbuild')
const {outputFiles} = buildSync({
    entryPoints: [fileURLToPath(new URL('../src/flowtu/HumReview.ts', import.meta.url))],
    bundle: true, platform: 'browser', format: 'esm', write: false
})
const {reviewHumMelody, inspectHumPhrase} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

const phrase = [60, 62, 67, 64, 65, 62, 59, 60].map((pitch, i) =>
    ({from: i * .4, until: i * .4 + .35, pitch, velocity: .8}))

function synth(notes, {rate = 16000, offset = 0, shift = 0, speed = 1, chord = [], backing = 0,
                       noise = 0, vibrato = 0, invert = false, tail = 0, volume = .28} = {}) {
    const length = Math.round((offset + notes.at(-1).until * speed + tail) * rate)
    const data = new Float32Array(length)
    let seed = 1
    for (let i = 0; i < length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        const t = i / rate
        data[i] = noise * (seed / 2**31 - 1) + backing * (Math.sin(2*Math.PI*110*t) + Math.sin(2*Math.PI*164.81*t))
    }
    for (const note of notes) {
        const start = Math.round((offset + note.from * speed) * rate)
        const end = Math.round((offset + note.until * speed) * rate)
        for (const interval of [0, ...chord]) {
            let phase = 0
            for (let i = start; i < end; i++) {
                const bend = vibrato * Math.sin(2 * Math.PI * 5 * i / rate)
                phase += 2 * Math.PI * 440 * 2 ** ((note.pitch + shift + interval + bend - 69) / 12) / rate
                data[i] += volume * (Math.sin(phase) + .55*Math.sin(2*phase) + .31*Math.sin(3*phase))
            }
        }
    }
    const channels = invert ? [data, data.map(x => -x)] : [data]
    return {length, duration: length / rate, sampleRate: rate, numberOfChannels: channels.length, getChannelData: i => channels[i]}
}

const review = (audio, isolated = true, notes = phrase) => reviewHumMelody(notes, audio, new AbortController().signal, isolated)
const inspect = (audio, start, notes = phrase) => inspectHumPhrase(notes, audio, start, new AbortController().signal)

test('inspect just the requested refrain, keeping score positions separate from performance offset', async () => {
    const last = 42.5
    const reprise = phrase.map((s, i) => ({
        ...s, pitch: s.pitch + 12 + (i === 7 ? 3 : 0),
        from: last + s.from - .15, until: last + s.until - .15
    }))
    const audio = synth([...phrase, ...reprise], {rate: 8000, tail: .5})
    const first = await inspect(audio, 0)
    assert.equal(first.offset, 0)
    assert.equal(first.matched, phrase.length)
    const result = await inspect(audio, last)
    assert.ok(Math.abs(result.offset + .15) <= 1/40) // one analysis frame
    assert.equal(result.total, phrase.length)
    assert.equal(result.matched, 7)
    for (const [i, note] of result.notes.entries()) {
        assert.equal(note.from, phrase[i].from + last)
        assert.equal(note.until, phrase[i].until + last)
        assert.equal(note.pitch, phrase[i].pitch + 12)
        assert.equal(note.heard, reprise[i].pitch)
        assert.equal(note.hit, i !== 7)
        assert.equal(note.support, i === 7 ? 0 : 1)
    }
    const between = await inspect(audio, 15)
    assert.equal(between.matched, 0)
    assert.ok(between.notes.every(n => n.heard === undefined && n.support === 0 && !n.hit))
})

test('inspection uses the original coverage and rest tests, including missing and short notes', async () => {
    const song = phrase.map((s, i) => i === 2 ? {...s, until: s.from + .15} : s).filter((_, i) => i !== 4)
    const audio = synth(song, {offset: .175, shift: -12, tail: 1})
    const result = await inspect(audio, 0)
    assert.ok(Math.abs(result.offset - .175) <= .025)
    assert.equal(result.matched, (await review(audio)).matched)
    assert.equal(result.matched, 6)
    assert.equal(result.notes[2].pitch, phrase[2].pitch - 12)
    assert.equal(result.notes[2].heard, undefined) // too little sustained sound for a majority
    assert.ok(result.notes[2].support > 0 && result.notes[2].support < .52)
    assert.equal(result.notes[2].hit, false)
    assert.equal(result.notes[4].heard, undefined)
    assert.equal(result.notes[4].support, 0)
    assert.equal(result.notes[4].hit, false)
    const repeated = phrase.flatMap(s => [{...s, until: s.from + .13}, {...s, from: s.until - .13}])
    const held = await inspect(synth(phrase), 0, repeated)
    assert.ok(held.notes.some(note => note.support === 1 && !note.hit))
    const ornaments = [...phrase, {from: 3.2, until: 3.26, pitch: 64, velocity: .5}]
    assert.equal((await inspect(audio, 0, ornaments)).total, phrase.length)
})

test('a brief competing note or a drone does not establish a melody or a clear substitution', async () => {
    const mixed = synth(phrase.map((s, i) => i === 3 ? {...s, pitch: 55, until: s.from + .1} : s))
    const {notes} = await inspect(mixed, 0)
    assert.equal(notes[3].heard, undefined)
    assert.equal(notes[3].hit, false)
    const drone = await inspect(synth(phrase.map(s => ({...s, pitch: 60}))), 0)
    assert.equal(drone.matched, 0)
    assert.ok(drone.notes.every(n => !n.hit && n.heard === 60))
    assert.equal(drone.notes[0].support, 1)
})

test('inspection bounds the common shift and honours cancellation', async () => {
    const audio = synth(phrase, {offset: .725, tail: 1})
    assert.equal((await review(audio)).matched, phrase.length)
    const local = await inspect(audio, 0)
    assert.ok(Math.abs(local.offset) <= .2)
    assert.ok(local.matched < phrase.length)
    assert.equal((await inspect(audio, 42.5)).matched, 0)
    await assert.rejects(inspect(audio, -1), RangeError)
    const control = new AbortController()
    const pending = inspectHumPhrase(phrase, audio, 0, control.signal)
    control.abort()
    await assert.rejects(pending, {name: 'AbortError'})
})

test('Listening cues locate isolated wrong notes, grouping adjacent misses',async()=>{
    const voice=synth(phrase.map((note,i)=>[2,3,6].includes(i)?{...note,pitch:note.pitch+6}:note))
    const cues=(await review(voice)).cues
    assert.equal(cues.length,2)
    assert.ok(Math.abs(cues[0]-.8)<.1 && Math.abs(cues[1]-2.4)<.1)
    assert.equal((await review(voice,false)).cues,undefined)
})

test('signed offset, octave shift, intonation, phase inversion and unchanged PCM', async () => {
    for (const shift of [-12, 0, 12]) {
        const audio = synth(phrase, {shift, rate: 44100, offset: 6.73, tail: .9, vibrato: .34, invert: true})
        const pcm = audio.getChannelData(0).slice()
        const result = await review(audio)
        assert.equal(result.state, 'match')
        assert.equal(result.matched, phrase.length)
        assert.equal(result.total, phrase.length)
        assert.ok(Math.abs(result.offset - 6.73) <= .05, JSON.stringify(result))
        assert.deepEqual(audio.getChannelData(0), pcm)
        assert.deepEqual(audio.getChannelData(1), pcm.map(x => -x))
    }
    const pickup = phrase.map(s => ({...s, from: s.from + .5, until: s.until + .5}))
    assert.equal((await review(synth(phrase), true, pickup)).offset, -.5)
})

test('a prominent melody over backing can be located in a mix', async () => {
    const result = await review(synth(phrase, {rate: 48000, offset: 2.15, tail: 4, backing: .09, noise: .03}), false)
    assert.equal(result.state, 'match')
    assert.ok(Math.abs(result.offset - 2.15) <= .05, JSON.stringify(result))
})

test('small performance variations and sub-100 ms slides leave the reference clock intact', async () => {
    const source = phrase.map((s, i) => ({...s, from: s.from + (i % 2) * .035}))
    const score = phrase.map((s, i) => i === 1 ? {...s, until: s.until - .04} : s)
    score.splice(2, 0, {from: score[1].until, until: score[2].from, pitch: 64, velocity: .4})
    const result = await review(synth(source, {vibrato: .22}), true, score)
    assert.deepEqual(result, {state: 'match', matched: 8, total: 8, offset: 0})
})

test('harmony, masking, silence, broadband noise and sparse evidence do not confirm a melody', async () => {
    for (const audio of [
        synth(phrase, {chord: [4, 7]}), synth(phrase, {backing: .3}),
        synth(phrase, {noise: .2, volume: 0}), synth(phrase.slice(0, 2))
    ]) assert.equal((await review(audio, false)).state, 'uncertain')
    const empty = synth(phrase)
    empty.getChannelData(0).fill(0)
    assert.deepEqual(await review(empty), {state: 'uncertain', matched: 0, total: phrase.length, offset: 0})
    const drone = phrase.map(s => ({...s, pitch: 60}))
    assert.equal((await review(synth(drone), true, drone)).state, 'uncertain')
    assert.equal((await review(synth(drone))).state, 'uncertain')
})

test('wrong-key scales cannot pass by shifting one note, or sustained notes by covering rests', async () => {
    const scale = phrase.map((s, i) => ({...s, pitch: 60 + i}))
    const staccato = phrase.map(s => ({...s, until: s.from + .14}))
    const repeated = phrase.flatMap(s => [{...s, until: s.from + .13}, {...s, from: s.until - .13}])
    for (const isolated of [false, true]) {
        for (const shift of [-1, 1]) {
            const audio = synth(scale, {offset: 1, tail: 1, shift})
            assert.notEqual((await review(audio, isolated, scale)).state, 'match')
        }
        for (const notes of [staccato, repeated]) {
            assert.notEqual((await review(synth(phrase), isolated, notes)).state, 'match')
            assert.equal((await review(synth(notes), isolated, notes)).state, 'match')
        }
    }
})

test('transposition, wrong notes and changed rhythm are not restored melodies', async () => {
    for (const shift of [1, 5]) {
        const audio = synth(phrase, {shift, offset: 2, tail: 1})
        assert.equal((await review(audio)).state, 'mismatch')
        assert.equal((await review(audio, false)).state, 'uncertain')
    }
    const reversed = phrase.map((s, i) => ({...s, pitch: phrase.at(-i-1).pitch}))
    assert.equal((await review(synth(reversed))).state, 'mismatch')
    assert.notEqual((await review(synth(phrase, {speed: 1.37}))).state, 'match')
    const octaves = phrase.map((s, i) => ({...s, pitch: s.pitch + 12*(i%2)}))
    assert.notEqual((await review(synth(octaves))).state, 'match')
})

test('a 60 s reference is checked through the final note and review can be cancelled', async () => {
    const long = Array.from({length: 150}, (_, i) =>
        ({...phrase[i % phrase.length], from: i * .4, until: (i+1)*.4}))
    const audio = synth(long, {offset: 1, rate: 8000})
    const control = new AbortController()
    const pending = reviewHumMelody(long, audio, control.signal, true)
    control.abort()
    await assert.rejects(pending, {name: 'AbortError'})
    await assert.rejects(reviewHumMelody(long, audio, control.signal, true), {name: 'AbortError'})
    assert.deepEqual(await review(audio, true, long), {state: 'match', matched: long.length, total: long.length, offset: 1})
})
