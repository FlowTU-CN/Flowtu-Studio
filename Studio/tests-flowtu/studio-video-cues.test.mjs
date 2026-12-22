import test from 'node:test'
import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {videoCueHint} from '../src/flowtu/StudioVideoCues.ts'

function fixture(t,light,mode='ok'){
    const original=Object.getOwnPropertyDescriptor(globalThis,'document')
    const stop=new AbortController(),times=[]
    let opened=0,cleared=false
    const video=new class extends EventTarget{
        videoWidth=1920;videoHeight=1080;duration=60
        set src(url){
            this.url=url
            if(mode!=='stall')queueMicrotask(()=>this.dispatchEvent(new Event('loadedmetadata')))
        }
        set currentTime(value){
            times.push(value)
            if(mode==='cancel')stop.abort()
            else queueMicrotask(()=>this.dispatchEvent(new Event(mode==='error'?'error':'seeked')))
        }
        get currentTime(){return times.at(-1)??0}
        removeAttribute(name){if(name==='src')this.url=''}
        load(){cleared=!this.url}
    }()
    const canvas={
        getContext:()=>({
            drawImage(source){assert.equal(source,video)},
            getImageData:(_x,_y,w,h)=>({data:new Uint8ClampedArray(w*h*4).fill(light(video.currentTime))})
        })
    }
    Object.defineProperty(globalThis,'document',{configurable:true,value:{
        createElement(name){if(name==='canvas')return canvas;opened++;return video}
    }})
    t.after(()=>original?Object.defineProperty(globalThis,'document',original):delete globalThis.document)
    function clean(expected=1){
        assert.equal(opened,expected)
        if(expected){
            assert.equal(cleared,true)
            assert.equal(video.muted,true)
            for(const event of ['loadedmetadata','seeked','error'])assert.equal(getEventListeners(video,event).length,0)
        }
        assert.equal(getEventListeners(stop.signal,'abort').length,0)
    }
    return {times,clean,stop,signal:stop.signal}
}
test('A strong change is timed relative to the selected cue, never the film origin',async t=>{
    const {signal,times,clean}=fixture(t,time=>time<13?12:230)
    const hint=await videoCueHint('blob:local',10,18,signal)
    assert.match(hint,/mid-tone.*little visual change.*Possible cuts near/)
    const timing=hint.match(/near ([\d.]+)s from cue start/)
    assert.ok(timing&&Math.abs(Number(timing[1])-3)<=.05)
    assert.ok(times.every(time=>time>10&&time<18))
    assert.ok(times.length<=28)
    clean()
})
test('A brief flash does not produce two cuts',async t=>{
    const {signal,clean}=fixture(t,time=>time>2&&time<2.3?255:20)
    assert.equal(await videoCueHint('blob:local',0,4,signal),'Sampled picture is dark with little visual change.')
    clean()
})
test('A slow brightness ramp ends at source duration without inventing cut points',async t=>{
    const {signal,clean,times}=fixture(t,time=>180+Math.round((time-58)*30))
    assert.equal(await videoCueHint('blob:local',58,66,signal),'Sampled picture is bright with moderate visual change.')
    assert.ok(times.every(time=>time<60))
    clean()
})
test('No URL fetch for remote or invalid inputs, aborted work does not begin',async t=>{
    const {signal,stop,clean}=fixture(t,()=>255)
    assert.equal(await videoCueHint('https://example.invalid/clip',0,1,signal),'')
    assert.equal(await videoCueHint('blob:x',1,0,signal),'')
    stop.abort()
    await assert.rejects(videoCueHint('blob:x',0,1,signal),{name:'AbortError'})
    clean(0)
})
test('Abort during seek is propagated, decoder errors and timeouts fall back to text-only',async t=>{
    for(const mode of ['cancel','error','stall'])await t.test(mode,async t=>{
        const {signal,clean}=fixture(t,()=>0,mode)
        if(mode==='stall')t.mock.timers.enable({apis:['setTimeout']})
        const result=videoCueHint('blob:local',0,2,signal)
        if(mode==='stall')t.mock.timers.tick(2500)
        if(mode==='cancel')await assert.rejects(result,{name:'AbortError'})
        else assert.equal(await result,'')
        clean()
    })
})
