// Run: node scripts/verify-producer-voice.mjs plan.json review.json vocal.mp3 guitar.mp3 drums.mp3 bass.mp3 keys.mp3
// Uses ffmpeg + Node only. No file writes, generation requests or new model calls.
// The vocal fixture is a mastered song, not an isolated singer. This verifies
// preservation of an entire protected channel, not source separation quality.
import {execFileSync} from 'node:child_process'
import {readFileSync, realpathSync} from 'node:fs'
import assert from 'node:assert/strict'
import {renderProducer, measureProducer} from '../src/flowtu/producer-engine.mjs'
import {combine, replaceRange} from '../src/flowtu/producer-audio.mjs'

const args = process.argv.slice(2)
if (args.length !== 7) {
    console.error('Expected plan.json review.json vocal.mp3 guitar.mp3 drums.mp3 bass.mp3 keys.mp3')
    process.exit(2)
}
const [planPath,reviewPath,vocalPath,...parts] = args.map(p => realpathSync(p))
const plan = JSON.parse(readFileSync(planPath,'utf8'))
const review = JSON.parse(readFileSync(reviewPath,'utf8'))
assert.equal(plan.action,'apply')
assert.equal(review.action,'revise')
assert.ok(!plan.cloud && !plan.midi, 'This fixture checks the four existing tracks only')
const rate = 48000, first = Math.round(19.3 * rate), end = Math.round(28.9 * rate)
const n = end - first, channelIds = ['1','2','3','4']
const fadeMs = 35
const bytes = x => Buffer.from(x.buffer,x.byteOffset,x.byteLength)
const cut = channels => channels.map(c => c.slice(first,end))
const same = (a,b) => a.every((ch,i)=>bytes(ch).equals(bytes(b[i])))
const db = value => value > 0 ? +(20*Math.log10(value)).toFixed(3) : null
function readAudio(file, gain) {
    // Decode from the start to avoid frame offsets from compressed seeking.
    const raw = execFileSync('ffmpeg', [
        '-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',file,
        '-map','0:a:0','-t','38','-ar',String(rate),'-ac','2','-f','f32le','pipe:1'
    ],{maxBuffer:20*1024*1024})
    const pcm = new Float32Array(raw.buffer,raw.byteOffset,raw.length/4)
    assert.ok(pcm.length >= 2 * (end + rate), 'Insufficient material around selection')
    return [0,1].map(c => Float32Array.from({length:pcm.length/2},(_,i)=>gain*pcm[i*2+c]))
}
const backing = parts.map(p=>readAudio(p,.76)) // Native Night Ferry track levels.
const vocal = readAudio(vocalPath,1)
const source = [...backing, vocal]
function controls(changes) {
    const perTrack = new Map()
    for (const {track,control,value} of changes) {
        assert.ok(channelIds.includes(String(track)), 'Unexpected master, protected or missing track')
        assert.ok(Number.isFinite(value) && /^[a-z]+[A-Za-z]*$/.test(control))
        const id = String(track)
        const step = perTrack.get(id) ?? {id}
        step[control] = ['solo','mute'].includes(control) ? Boolean(value) : value
        perTrack.set(id,step)
    }
    return [...perTrack.values()]
}
function validate(tracks,whole,changes) {
    const reference = tracks[4].channels.map(c => c.slice())
    const out = renderProducer({
        sampleRate:rate, tracks, plan:controls(changes), bpm:100, fadeMs,
        ceilingDb:-1, returnStems:true
    })
    const stem = out.stems.find(t => t.id === 'voice')
    const protectedStemExact = same(reference,stem.channels)
    const protectedInputExact = same(reference,tracks[4].channels)
    const patch = replaceRange(whole,out.channels,first)
    const outsideExact = patch.every((c,i) =>
        bytes(c.subarray(0,first)).equals(bytes(whole[i].subarray(0,first))) &&
        bytes(c.subarray(end)).equals(bytes(whole[i].subarray(end))))
    assert.ok(protectedStemExact && protectedInputExact && outsideExact)
    assert.ok(same(cut(whole),out.original))
    // Null-test the protected contribution by subtracting just the printed bus
    // from the actual float32 output (one final stereo sum, no MP3 roundtrip).
    const bus = out.accompaniment
    let biggest = 0, power = 0, zeros = 0, dryPower = 0, limitedPower = 0
    const pre = combine(out.stems.slice(0,4).map(t=>t.channels))
    const fade = Math.round(fadeMs*rate/1000)
    for (let i = 0; i < n; ++i) {
        let before = 0, after = 0
        const pos = Math.min(i,n-1-i,fade)
        const wet = .5 - .5*Math.cos(Math.PI*pos/fade)
        for (const c of [0,1]) {
            const delta = (out.channels[c][i] - bus[c][i]) - reference[c][i]
            biggest = Math.max(biggest,Math.abs(delta))
            power += delta*delta
            const x = Math.fround(wet*pre[c][i]+(1-wet)*(out.original[c][i]-reference[c][i]))
            before += x*x
            after += bus[c][i]**2
        }
        if (before > 1e-14 && after === 0) zeros++
        dryPower += before
        limitedPower += after
    }
    assert.ok(biggest < 6e-8, 'Protected signal changed beyond float32 addition precision')
    assert.equal(out.metrics.clipCount,0)
    assert.ok(dryPower > 0 && limitedPower > 0)
    return {
        protectedInputExact, protectedStemExact, outsideExact, residualMax:biggest,
        residualPeakDb:db(biggest), residualRmsDb:db(Math.sqrt(power/(n*2))),
        mixBefore:out.before, mixAfter:out.metrics,
        backingMaxReductionDb:out.gainReductionDb, backingSuppressedFrames:zeros,
        backingRmsReductionDb:db(Math.sqrt(dryPower/limitedPower)),
        exceedsSixDbGuard:out.gainReductionDb > 6
    }
}
function run(initialTrimDb) {
    // Fixed, explicitly reported input calibration *before* any processing.
    // In each scenario the original and both versions use the very same signal.
    const trim = 10**(initialTrimDb/20)
    const inputs = source.map(pcm => pcm.map(ch=>Float32Array.from(ch,v=>v*trim)))
    const tracks = inputs.map((pcm,i) => ({
        id:channelIds[i] ?? 'voice', channels:cut(pcm), protected:i===4
    }))
    const whole = combine(inputs)
    const firstPass = validate(tracks,whole,plan.steps)
    const revised = validate(tracks,whole,[...plan.steps,...review.steps])
    assert.ok(tracks.every((t,i)=>same(t.channels,cut(inputs[i]))))
    return {initialTrimDb, allInputsExact:true, voice:measureProducer(tracks[4].channels,rate),firstPass,revised}
}
const stress = run(0)
const withHeadroom = run(-5)
assert.ok(!withHeadroom.revised.exceedsSixDbGuard)
console.log(JSON.stringify({rangeSeconds:[first/rate,end/rate],frames:n,rate,
    planSteps:plan.steps.length,reviewSteps:review.steps.length,stress,withHeadroom},null,2))
