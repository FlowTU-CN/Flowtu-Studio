import test from 'node:test'
import assert from 'node:assert/strict'
import {RealtimeMaster} from '../engine/realtime-master.mjs'

const block = (a = 0, b = a) => [a, b].map(x => new Float32Array(128).fill(x))
const maxStep = (x, previous) => x.reduce((m, value, i) => Math.max(m, Math.abs(value - (i ? x[i-1] : previous))), 0)

test('In-range stereo is bit-exact, including full scale, high frequencies and quiet tails', () => {
    const master = new RealtimeMaster(48_000)
    master.transport(true, 0)
    master.process(block())
    for (let k = 0; k < 64; ++k) {
        const input = block()
        for (let i = 0; i < 128; ++i) {
            input[0][i] = Math.cos((128*k+i)*2.2)
            input[1][i] = (i%2 ? -1 : 1) * .5**k
        }
        const frames = input.map(x => x.slice())
        master.transport(true, k+1)
        master.process(frames)
        assert.deepEqual(frames, input)
    }
})

test('Peaks in either channel trigger linked gain, avoid flat clipping and recover to unity', () => {
    for (const rate of [44100, 48000, 96000]) {
        const master = new RealtimeMaster(rate)
        master.process(block())
        const frames = block(-.25, 1)
        frames[1][62] = 2
        frames[0][62] = -.5
        frames[1][63] = 1.5
        frames[0][63] = -.375
        master.process(frames)
        assert.equal(frames[1][62], 1)
        assert.equal(frames[1][63], .75)
        for (let i = 0; i < 128; ++i) assert.equal(frames[1][i], -4 * frames[0][i])
        let last = .25
        for (let i = 0; i < Math.ceil(rate * .16 / 128); ++i) {
            const quiet = block(.5)
            master.process(quiet)
            assert.ok(quiet[0][0] >= last && maxStep(quiet[0], last) < .001)
            last = quiet[0].at(-1)
        }
        assert.equal(last, .5)
    }
})

test('Invalid samples and extreme peaks do not poison following audio or escape full scale', () => {
    const master = new RealtimeMaster(48000)
    for (const position of [0, 1, 35, 126, 127]) {
        const frames = block(.02, -.08)
        frames[0][position] = 3e38
        frames[1][position] = Number.NaN
        frames[1][(position+1)%128] = -Infinity
        master.process(frames)
        for (const channel of frames) assert.ok(channel.every(x => Number.isFinite(x) && Math.abs(x) <= 1))
    }
    const recovered = block(.5)
    for (let i=0; i<64; ++i) master.process(block())
    master.process(recovered)
    assert.deepEqual(recovered, block(.5))
})

test('An intra-block loop wrap at the last sample and a sleep transition are smooth across quanta', () => {
    const master = new RealtimeMaster(96000)
    master.transport(true, 1000)
    master.process(block(.8))
    master.process(block(.8))
    const loop = block(.8)
    for (const c of loop) c[127] = -.8
    master.transport(true, 3)
    master.process(loop)
    assert.ok(maxStep(loop[0],.8) < .02)
    let last = loop[0].at(-1)
    for (let i = 0; i < 2; ++i) {
        const frames = block(-.8)
        master.transport(true, 6+i)
        master.process(frames)
        assert.ok(maxStep(frames[0],last) < .02)
        last = frames[0].at(-1)
    }
    assert.ok(last < -.79)
    for (let i = 0; i < 2; ++i) {
        const frames = block()
        master.sleep(frames)
        assert.ok(maxStep(frames[0],last) < .02)
        last = frames[0].at(-1)
    }
    assert.equal(last, 0)
})
