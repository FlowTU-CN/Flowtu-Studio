import test from 'node:test'
import assert from 'node:assert/strict'
import {continuationOffset} from '../src/flowtu/ContinuationOffset.ts'

function audio(rate,seconds,fn){
    const left = new Float32Array(Math.floor(rate*seconds))
    for(let i=0;i<left.length;++i)left[i]=fn(i/rate,i)
    return {sampleRate:rate,duration:left.length/rate,numberOfChannels:1,getChannelData:i=>{assert.equal(i,0);return left}}
}
// Chirps and AM components are distinguishable at each instant even when resampled.
function tune(t){
    return .2*Math.sin(2*Math.PI*(220*t+190*t*t))+.15*Math.sin(2*Math.PI*(514*t+397*t*t))+
        .13*Math.sin(2*Math.PI*(909*t+77*t*t))*Math.sin(91*t)
}
const noise=i=>Math.sin(Math.cos(i*107.7)*387.13)*.001
test('Copied audio before the continuation allows an encoder delay correction despite sample-rate, channel and volume changes',()=>{
    const src=audio(44100,7,tune)
    const delay=2257/48000
    const generated=audio(48000,10,(t,i)=>t<delay?0:t>7+delay ? .4 : tune(t-delay)*1.25+noise(i))
    const right=audio(48000,10,(t,i)=>t<delay?0:t>7+delay ? .4 : tune(t-delay)*.8+noise(i))
    const stereo={...generated,numberOfChannels:2,getChannelData:i=>(i?right:generated).getChannelData(0)}
    const result=continuationOffset(src,stereo,7)
    assert.ok(Math.abs(result-7-delay)<2/48000,result+' failed to account for the 2257 samples')
    assert.equal(continuationOffset(src,src,7),7)
})
test('Uncorrelated, re-performed, periodic, quiet and insufficient prefixes keep the intended absolute cut',()=>{
    for(const [a,b] of [
        [()=>0,()=>0],
        [t=>.000001*tune(t),t=>tune(t-.05)],
        [t=>Math.sin(880*Math.PI*t),t=>Math.sin(880*Math.PI*(t-.05))],
        [t=>Math.sin(80*Math.PI*t),t=>Math.sin(80*Math.PI*(t-.05))],
        [tune,t=>tune(t*1.035)],
        [tune,t=>tune(t-.3)],
        [tune,t=>tune(t-(t<2 ? .01 : t<4 ? .05 : .09))],
    ]){
        assert.equal(continuationOffset(audio(44100,6,a),audio(44100,9,b),6),6)
    }
    assert.equal(continuationOffset(audio(48000,.1,tune),audio(48000,3,t=>tune(t-.04)),.1),.1)
    assert.equal(continuationOffset(audio(48000,6,tune),audio(48000,3,t=>tune(t-.04)),6),6)
})
test('A small early start can also be corrected from two matching windows. Music after the chosen cut is irrelevant',()=>{
    const src=audio(44100,9,tune)
    const result=audio(44100,10,t=>t<1.4||t>=5?0:tune(t+.019))
    assert.ok(Math.abs(continuationOffset(src,result,5)-4.981)<2/44100)
})
