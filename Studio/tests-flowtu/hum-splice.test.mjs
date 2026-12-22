import test from 'node:test'
import assert from 'node:assert/strict'
import {humShift,spliceHum} from '../src/flowtu/HumSplice.ts'

// Simulate only Web Audio's PCM storage. No audio context, network or files.
class PCM {
    constructor({length,sampleRate,numberOfChannels}){
        Object.assign(this,{length,sampleRate,numberOfChannels,duration:length/sampleRate})
        this.data=Array.from({length:numberOfChannels},()=>new Float32Array(length))
    }
    getChannelData(channel){return this.data[channel]}
}
const saved=globalThis.AudioBuffer
test.before(()=>{globalThis.AudioBuffer=PCM})
test.after(()=>{if(saved===undefined)delete globalThis.AudioBuffer;else globalThis.AudioBuffer=saved})
function audio(rate=16000,seconds=2,channels=1,seed=12){
    const pcm=new PCM({sampleRate:rate,length:Math.round(rate*seconds),numberOfChannels:channels})
    for(const ch of pcm.data)for(let i=0;i<pcm.length;i++){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0
        ch[i]=.25*(seed/2**31-1)+.25*Math.sin(2*Math.PI*220*i/rate)
    }
    return pcm
}
const region={start:.8,end:1.2}
function moved(source,frames,window=region){
    const rate=source.sampleRate
    const take=audio(rate,source.duration,source.numberOfChannels,67)
    for(let c=0;c<take.numberOfChannels;c++)for(let i=0;i<source.length;i++){
        if(i/rate>=window.start&&i/rate<window.end)continue
        const j=i+frames
        if(j>=0&&j<take.length)take.data[c][j]=source.data[c][i]*.72+.02+take.data[c][j]*.042
    }
    return take
}

test('Shifted replacements merge overlaps and preserve exterior PCM bit for bit',()=>{
    const rate=44100,original=audio(rate,2,2),take=audio(rate,2,2,99)
    const windows=[{start:1.3,end:1.79991},{start:.603,end:.9},{start:.20004,end:.7}]
    original.data[0][1]=-0
    original.data[1][2]=1.75
    const old=original.data.map(ch=>ch.slice()),candidate=take.data.map(ch=>ch.slice())
    for(const delta of [1019,-378]){
        const result=spliceHum(original,take,windows,delta/rate)
        assert.notEqual(result,original)
        assert.equal(result.length,original.length)
        assert.equal(result.sampleRate,rate)
        assert.equal(result.numberOfChannels,2)
        for(let c=0;c<2;c++){
            const pcm=result.data[c]
            for(let i=0;i<pcm.length;i++){
                if(!windows.some(w=>i/rate>=w.start&&i/rate<w.end))
                    assert.equal(pcm[i],old[c][i],'untouched frame '+i)
            }
            for(const time of [.603,.7,1.5]){
                const i=Math.round(time*rate)
                assert.equal(pcm[i],candidate[c][i+delta])
            }
        }
    }
    assert.deepEqual(original.data,old)
    assert.deepEqual(take.data,candidate)
})

test('Fades stay inside the edit, with stereo-linked peak control and no gain on other repairs',()=>{
    const original=audio(16000,2,2),take=audio(16000,2,2)
    for(const ch of original.data)ch.fill(-.25)
    take.data[0].fill(2);take.data[1].fill(1)
    take.data[0][6000]=NaN
    take.data[1][6001]=Infinity
    for(const ch of take.data)ch.fill(.35,17000)
    const {data:[left,right]}=spliceHum(original,take,[{start:.25,end:.75},{start:1.25,end:1.75}])
    assert.equal(left[4000],-.25);assert.equal(left[11999],-.25)
    for(let i=1;i<=192;i++){
        assert.ok(left[4000+i]>=left[3999+i]&&left[4000+i]-left[3999+i]<.011)
        assert.equal(left[4000+i],left[11999-i])
    }
    assert.equal(left[6000],-.25);assert.equal(right[6001],-.25)
    assert.ok(left.every(x=>Math.abs(x)<=1)&&right.every(x=>Math.abs(x)<=1))
    assert.equal(left[7700],2*right[7700])
    assert.equal(left[24000],Math.fround(.35))
})

test('Shorter candidates never pad with silence or alter the original channel layout',()=>{
    const original=audio(16000,1,2),mono=audio(16000,.6)
    mono.data[0].fill(.4)
    const result=spliceHum(original,mono,[{start:-1,end:2}],-.1)
    for(let c=0;c<2;c++){
        assert.deepEqual(result.data[c].slice(0,1601),original.data[c].slice(0,1601))
        assert.deepEqual(result.data[c].slice(11199),original.data[c].slice(11199))
        assert.equal(result.data[c][8000],Math.fround(.4))
    }
    const stereo=audio(16000,1,2)
    stereo.data[0].fill(.2);stereo.data[1].fill(.6)
    assert.equal(spliceHum(mono,stereo,[{start:0,end:.6}]).data[0][4000],Math.fround(.4))
    const empty=spliceHum(original,mono,[{start:NaN,end:.2},{start:.4,end:.2},{start:0,end:2/16000}])
    assert.deepEqual(empty.data,original.data)
    assert.throws(()=>spliceHum(original,audio(8000),[region]),RangeError)
    assert.throws(()=>spliceHum(original,mono,[region],NaN),RangeError)
})

test('Adjacent non-periodic audio identifies signed delays to one sample, including the search limits',()=>{
    for(const rate of [8000,44100,48000]){
        const original=audio(rate,2,2)
        original.data[1].set(original.data[0].map(x=>-x))
        for(const frames of [rate/4,-rate/4,1,407,-919,0]){
            const take=moved(original,frames)
            const delay=humShift(original,take,region)
            assert.equal(delay,frames/rate)
            const i=rate
            assert.equal(spliceHum(original,take,[region],delay).data[0][i],take.data[0][i+frames])
        }
    }
})

test('A cut at the start or end can use two consistent probes on its remaining side',()=>{
    const original=audio(16000,2,2)
    original.data[0].fill(0)
    for(const window of [{start:0,end:.4},{start:1.6,end:2}])for(const frames of [-2381,3000])
        assert.equal(humShift(original,moved(original,frames,window),window),frames/16000)
})

test('Short flanks adapt to available audio without measuring inside the repair',()=>{
    const original=audio(16000,1),window={start:.25,end:.75}
    for(const frames of [-1451,1989]){
        const take=moved(original,frames,window)
        take.data[0].fill(0,4000,12000)
        assert.equal(humShift(original,take,window),frames/16000)
    }
})

test('Silence, repeated tones, incompatible sides and matches only inside the edit provide no alignment',()=>{
    const original=audio(),take=moved(original,347)
    take.data[0].set(moved(original,-714).data[0].subarray(16000),16000)
    assert.equal(humShift(original,take,region),0)
    assert.equal(humShift(original,audio(16000,2,1,55),region),0)
    assert.equal(humShift(original,audio(44100),region),0)
    assert.equal(humShift(original,moved(original,4379),region),0)
    assert.equal(humShift(original,moved(original,801),{start:0,end:2}),0)
    original.data[0].fill(0,0,12800);original.data[0].fill(0,19200)
    assert.equal(humShift(original,moved(original,701,{start:0,end:0}),region),0)
    for(let i=0;i<original.length;i++)original.data[0][i]=.36*Math.sin(2*Math.PI*220*i/16000)
    assert.equal(humShift(original,moved(original,420),region),0)
    original.data[0].fill(.2)
    assert.equal(humShift(original,moved(original,1100),region),0)
})
