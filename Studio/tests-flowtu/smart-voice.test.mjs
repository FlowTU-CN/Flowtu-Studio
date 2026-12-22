import assert from 'node:assert/strict'
import {test} from 'node:test'
import {inspectMusicVoice} from '../src/flowtu/SmartVoice.ts'

// YAMNet and its local fetch policy have independent tests. Model the observed
// false negative on a clear, softly modulated melody labeled Music.
function classifier(t,verdict){
    const previous=globalThis.Worker
    let terminated=0
    globalThis.Worker=class {
        constructor(url){assert.equal(url,'/studio-vocals/detect.js')}
        postMessage(){if(verdict)queueMicrotask(()=>this.onmessage({data:verdict}))}
        terminate(){terminated++}
    }
    t.after(()=>{if(previous)globalThis.Worker=previous;else delete globalThis.Worker})
    return ()=>terminated
}
function buffer(sampleRate,...channels){
    const length=channels[0].length
    return {sampleRate,length,numberOfChannels:channels.length,duration:length/sampleRate,getChannelData:i=>channels[i]}
}
function phrase(rate,{depth=.14,intervals=[0,3,5,7,5,3],harmonic=.32}={}){
    const pcm=new Float32Array(5*rate)
    let phase=0
    for(let i=0;i<pcm.length;i++){
        const elapsed=i/rate, t=elapsed%.5
        const pitch=intervals[Math.floor(2*elapsed)%intervals.length]+depth*Math.sin(2*Math.PI*5.4*t)
        phase+=2*Math.PI*196*Math.pow(2,pitch/12)/rate
        const gain=Math.min(1,t/.025,(.5-t)/.04)
        pcm[i]=.25*gain*(Math.sin(phase)+harmonic*Math.sin(2*phase))
    }
    return pcm
}

test('A clear modulated single melody can recover a missed hum, including opposite phase stereo',async t=>{
    const closed=classifier(t,'instrumental')
    for(const rate of [16000,44100,48000]){
        const pcm=phrase(rate),original=pcm.slice()
        assert.equal(await inspectMusicVoice(buffer(rate,pcm,pcm.map(v=>-v))),'vocals')
        assert.equal(await inspectMusicVoice(buffer(rate,new Float32Array(pcm.length),pcm)),'vocals')
        assert.deepEqual(pcm,original)
    }
    assert.equal(closed(),6)
})

test('Unmodulated melody, a single sustained pitch or plain sine do not override a music verdict',async t=>{
    classifier(t,'instrumental')
    for(const attributes of [{depth:0},{intervals:[0]},{harmonic:0}]){
        assert.equal(await inspectMusicVoice(buffer(44100,phrase(44100,attributes))),'instrumental')
    }
})

test('Short, quiet and ambiguous selections do not become confident vocal estimates',async t=>{
    const closed=classifier(t,'unknown')
    assert.equal(await inspectMusicVoice(buffer(16000,new Float32Array(1000))),'unknown')
    assert.equal(closed(),0)
    assert.equal(await inspectMusicVoice(buffer(16000,new Float32Array(60000))),'unknown')
    assert.equal(await inspectMusicVoice(buffer(16000,phrase(16000,{depth:0}))),'unknown')
})

test('Existing positive verdicts stand, even when a stem has no pitch modulation',async t=>{
    classifier(t,'vocals')
    assert.equal(await inspectMusicVoice(buffer(16000,phrase(16000,{depth:0}))),'vocals')
})

test('Changing the selection cancels inference and releases the worker without fallback',async t=>{
    const closed=classifier(t,undefined), controller=new AbortController()
    const audio=buffer(16000,phrase(16000))
    const result=inspectMusicVoice(audio,controller.signal)
    controller.abort()
    await assert.rejects(result,{name:'AbortError'})
    await assert.rejects(inspectMusicVoice(audio,controller.signal),{name:'AbortError'})
    assert.equal(closed(),1)
})
