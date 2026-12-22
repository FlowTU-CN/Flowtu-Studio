import test from 'node:test'
import assert from 'node:assert/strict'
import {renderProducer, measureProducer} from '../src/flowtu/producer-engine.mjs'

const rate = 24000
const pcm = (fn, n = rate) => Float32Array.from({length:n}, (_, i) => fn(i))
const sine = (hz, amplitude = .1, n = rate) => pcm(i => amplitude * Math.sin(2 * Math.PI * i * hz / rate), n)
const close = (a, b, tolerance = 1e-5) => assert.ok(Math.abs(a - b) < tolerance, a + ' != ' + b)
function render(channels, step, options = {}) {
    return renderProducer({
        sampleRate:rate, fadeMs:0, tracks:[{id:'a',channels}], plan:[{id:'a',...step}], ...options
    })
}

test('Producer metrics measure clipping by frame, gated silence, correlation and side energy', () => {
    const l = pcm(i => i < rate / 2 ? .25 : 0)
    const r = pcm(i => -l[i])
    const result = measureProducer([l,r],rate)
    close(result.peakDb, -12.0412)
    close(result.rmsDb, -15.0515)
    close(result.correlation, -1)
    close(result.sideDb, result.rmsDb)
    assert.equal(result.clipCount,0)
    assert.equal(result.silentRatio,.5)
    assert.equal(result.duration,1)
    const impulse = pcm(i => i === 17 ? 1 : 0)
    assert.equal(measureProducer([impulse,impulse],rate).clipCount,1)
    const quiet = measureProducer([new Float32Array(444)],rate)
    assert.ok(Object.values(quiet).every(Number.isFinite))
    assert.equal(quiet.silentRatio,1)
})

test('Neutral chain copies mono to stereo with no edits, drift or input mutation', () => {
    const x = sine(220), original = x.slice()
    const result = render([x], {}, {returnStems:true})
    assert.deepEqual(result.channels, [original,original])
    assert.deepEqual(result.before,result.metrics)
    assert.equal(result.metrics.sideDb,-120)
    assert.equal(result.stems[0].id,'a')
    result.channels[0][14] = 1
    assert.deepEqual(result.original,[original,original])
    assert.deepEqual(result.stems[0].channels,[original,original])
    assert.deepEqual(x,original)
})

test('New layer and its time effects are absent from dry audio; both edges meet the original', () => {
    const bed = pcm(() => .1), layer = pcm(() => .2)
    const {channels,original,stems} = renderProducer({
        tracks:[{id:'bed',channels:[bed]},{id:'layer',added:true,channels:[layer]}],
        sampleRate:rate,returnStems:true,plan:[{id:'layer',reverb:.6,delay:.5}]
    })
    assert.deepEqual(original[0],bed)
    assert.equal(channels[0].length,rate)
    for (const i of [0,rate-1]) assert.equal(channels[0][i],bed[i])
    for (const i of [1,rate-2]) close(channels[0][i],bed[i],.00001)
    close(channels[0][500],.3)
    assert.notEqual(stems[1].channels[1][rate-1],layer[rate-1])
    const dry = pcm(() => -.05)
    const custom = render([bed],{}, {fadeMs:30,original:[dry]})
    assert.equal(custom.channels[0][0],dry[0])
    assert.equal(custom.channels[0][rate-1],dry[rate-1])
    assert.equal(custom.channels[0][rate/2],bed[rate/2])
})

test('Protected vocal is outside the editable bus, including solo, master FX and limiting', () => {
    const voice = sine(450,.45), guitar = sine(640,.8), other = sine(175,.2)
    const tracks = [{id:'voice',protected:true,channels:[voice]},{id:'g',channels:[guitar]},{id:'k',channels:[other]}]
    const result = renderProducer({
        sampleRate:rate, tracks, fadeMs:0,returnStems:true,
        plan:[{id:'g',solo:true},{id:'voice',highpassHz:500,mute:true,gainDb:-12},{id:'g',pan:1}],
        master:{gainDb:8,saturate:.22,highpassHz:50,compress:.22}
    })
    const [a,b] = result.channels
    const [c,d] = result.accompaniment
    assert.deepEqual(a,voice)
    assert.ok(c.every(x => x === 0))
    assert.ok(result.stems[2].channels[0].every(x => x === 0))
    assert.deepEqual(result.stems[0].channels[0],voice)
    for(let i = 0; i < rate; ++i) close(b[i] - d[i], voice[i], .000001)
    assert.ok(result.metrics.peakDb <= -.999)
    assert.ok(result.gainReductionDb > 0)
    const onlyVoice = renderProducer({sampleRate:rate,tracks,fadeMs:0,master:{mute:true}})
    assert.deepEqual(onlyVoice.channels[1],voice)
    assert.ok(onlyVoice.accompaniment[0].every(x => x === 0))
})

test('Linked limiter caps stereo peaks with zero latency and leaves gain independent of stem count', () => {
    const x = pcm(i => i === 888 ? 1.3 : .04)
    const y = pcm(i => x[i] * .5)
    const result = render([x,y],{gainDb:6},{ceilingDb:-2.5})
    assert.equal(result.before.clipCount,1)
    assert.equal(result.metrics.clipCount,0)
    close(result.metrics.peakDb,-2.5)
    assert.equal(result.channels[0].indexOf(Math.max(...result.channels[0])),888)
    const [a,b] = result.channels
    assert.ok(a[860] < a[600] && a[930] < a[600])
    close(a[930], 2*b[930])
    close(a[rate-1],a[600])
    const dry = render([sine(330)],{gainDb:2})
    close(dry.metrics.peakDb - dry.before.peakDb,2)
    const muted = render([x],{mute:true})
    assert.equal(muted.metrics.silentRatio,1)
})

test('Band controls change the indicated bands; no channel leakage or DC instability', () => {
    for(const [hz,step,effect] of [
        [35,{highpassHz:200},-25], [40,{lowDb:5},4.5],
        [1250,{midDb:6},5.9], [10500,{highDb:-6},-5.5]
    ]) {
        const result = render([sine(hz),new Float32Array(rate)],step)
        const change = result.metrics.rmsDb-result.before.rmsDb
        assert.ok(effect < 0 ? change < effect : change > effect, hz+'Hz delta '+change)
        assert.ok(result.channels[1].every(x => x === 0))
    }
    const mono = render([sine(700),sine(130)],{width:0})
    assert.deepEqual(mono.channels[0],mono.channels[1])
    const wide = render([sine(700),sine(130)],{width:2})
    close(wide.metrics.sideDb - wide.before.sideDb,6.0206,.0002)
})

test('Dynamics, transient shaper and saturation all affect the signal independent of gain', () => {
    const x = pcm(i => i % (rate/4) < rate / 16 ? .68 : .035)
    const compressed = render([x],{compress:.84})
    assert.ok(compressed.channels[0][1020] < .6)
    assert.ok(compressed.channels[0][1020] > .1)
    const saturated = render([x],{saturate:.8})
    assert.ok(saturated.channels[0][23] < .55)
    const y = pcm(i => .14 * x[i])
    const attack = render([y],{transient:.65})
    assert.ok(attack.channels[0][12] > y[12] * 1.4)
    const dipped = render([y],{transient:-.4})
    assert.ok(dipped.channels[0][12] < y[12] * .9)
})

test('Tempo-synced echo and room are deterministic and respect cut boundaries', () => {
    const impulse = pcm(i => i === 0 ? .5 : 0)
    for (const bpm of [90,120]) {
        const taps = render([impulse],{delay:.8},{bpm})
        const tap = Math.round(rate*45/bpm)
        assert.equal(taps.channels[0][tap-1],0)
        assert.ok(taps.channels[0][tap] > .1)
    }
    const room = render([impulse],{reverb:.5})
    assert.notDeepEqual(room.channels[0],room.channels[1])
    assert.deepEqual(room.channels,render([impulse],{reverb:.5}).channels)
    assert.ok(room.channels[0].slice(650).some(x => Math.abs(x)>.01))
    assert.equal(room.channels[0].length,impulse.length)
})

test('Invalid input and dangling plan references fail closed without mutating any input', () => {
    const x = sine(160), orig = x.slice()
    assert.throws(() => render([x, x.subarray(0,8)]),RangeError)
    assert.throws(() => render([x], {}, {sampleRate:0}),RangeError)
    assert.throws(() => render([x], {}, {plan:[{id:'missing'}]}),RangeError)
    assert.throws(() => render([Float32Array.of(NaN)]),RangeError)
    assert.throws(() => render([x], {}, {tracks:[{id:'a',channels:[x]},{id:'a',channels:[x]}]}),RangeError)
    assert.deepEqual(x,orig)
})

test('Limiter release cannot open a discontinuity at the last sample of an edit', () => {
    const x = pcm(i => i === rate - 450 ? .72 : .2)
    const result = render([x],{gainDb:7},{fadeMs:15})
    assert.ok(result.gainReductionDb > 4)
    assert.ok(result.metrics.peakDb <= -.999)
    assert.equal(result.channels[0].at(-1),x.at(-1))
    close(result.channels[0].at(-2),x.at(-2),.0001)
})
