import test from 'node:test'
import assert from 'node:assert/strict'
import {matchCalibration} from '../src/flowtu/CalibrationMatch.ts'

// Independent, deterministic acoustic fixtures. No user audio or project
// metadata is read by these tests.
function phrase(t,key=0){
    const i=Math.floor(t/.24),u=t-i*.24
    const freq=110*2**(((i*i+7*i+Math.floor(i/5)*9+key)%29)/12)
    const attack=(1-Math.exp(-u*180))*Math.exp(-u*(4+i%6))
    const voice=Math.sin(2*Math.PI*freq*u)+.28*Math.sin(6*Math.PI*freq*u)
    const beat=Math.sin((510-280*u)*u)*Math.exp(-u*(i%4?70:15))
    return (.4+.15*Math.sin(1.17*t))*attack*voice+.17*beat
}
function pcm(seconds,sampleRate,f){
    const samples=Float32Array.from({length:Math.round(seconds*sampleRate)},(_,i)=>f(i/sampleRate))
    return {sampleRate,frames:[samples]}
}
function at(points,t){
    const i=points.findIndex(p=>p.target>=t)
    if(i===0)return points[0].source
    const a=points[i-1],b=points[i]
    return a.source+(b.source-a.source)*(t-a.target)/(b.target-a.target)
}

test('aligns full file clocks across sample rates, channel count, gain and a small nonuniform time change',()=>{
    const original=pcm(24,48000,phrase)
    const end=23.98
    const source=t=>t*24/end+.009*Math.sin(t/end*Math.PI*2)
    const calibrated=pcm(end,44100,t=>.6*phrase(source(t)))
    calibrated.frames.push(calibrated.frames[0])
    const points=matchCalibration(original,calibrated)
    assert.ok(points?.length>=7)
    assert.deepEqual(points[0],{source:0,target:0})
    assert.deepEqual(points.at(-1),{source:24,target:end})
    for(let i=1;i<points.length;i++){
        assert.ok(points[i-1].source<points[i].source)
        assert.ok(points[i-1].target<points[i].target)
    }
    for(let t=0;t<end;t+=.13)assert.ok(Math.abs(at(points,t)-source(t))<.008)
})

test('rejects silence, an unrelated song, identical rhythm with different notes, and unsupported lengths',()=>{
    const a=pcm(18,16000,phrase)
    for(const b of [
        pcm(18,16000,()=>0),
        pcm(18,16000,t=>phrase(t*1.172+3,4)),
        pcm(18,16000,t=>phrase(t,9)),
        pcm(18,16000,t=>Math.sin(t*2*Math.PI*440)),
        pcm(17,16000,phrase),
        pcm(3,16000,phrase),
        {sampleRate:16000,frames:[]},
        {sampleRate:0,frames:a.frames}
    ])assert.equal(matchCalibration(a,b),undefined)
})

test('rejects ambiguous loops, rearrangements and stretches of unidentifiable audio',()=>{
    const loop=pcm(24,16000,t=>phrase(t%4))
    assert.equal(matchCalibration(loop,loop),undefined)
    const a=pcm(24,16000,phrase)
    assert.equal(matchCalibration(a,pcm(24,16000,t=>phrase(t<12?t:t+2))),undefined)
    assert.equal(matchCalibration(a,pcm(24,16000,t=>t>=8&&t<=16?0:phrase(t))),undefined)
    assert.equal(matchCalibration(a,pcm(24,16000,t=>t>18?NaN:phrase(t))),undefined)
})
