import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {setImmediate as turn} from 'node:timers/promises'
import {readFileSync} from 'node:fs'

const entry=new URL('../src/flowtu/GeneratedSongKey.ts',import.meta.url).href
const stubs={
    '@opendaw/lib-dsp':'export const WavFile={encodeInts16:v=>v}',
    './StudioConductor':'export const keyName=v=>v',
    './StudioHarmony':'export const analyzeAudio=(input,signal)=>globalThis.analyse(input,signal)',
    './StudioHarmonyMusic':'export const interpretHarmony=({audio})=>audio'
}
const hook=registerHooks({
    resolve(spec,ctx,next){
        if(ctx.parentURL===entry&&Object.hasOwn(stubs,spec))
            return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(stubs[spec])}
        return next(spec,ctx)
    },
    load(url,ctx,next){
        if(url!==entry)return next(url,ctx)
        return {format:'module-typescript',shortCircuit:true,source:readFileSync(new URL(url),'utf8')
            .replace('import.meta.env.VITE_STUDIO_PRIVATE_ANALYSIS',"'0'")}
    }
})
const {generatedSongKey}=await import(entry).finally(()=>hook.deregister())

function setup(t){
    t.mock.timers.enable({apis:['setTimeout']})
    const render=Promise.withResolvers(),calls=[],controller=new AbortController()
    globalThis.location={hostname:'127.0.0.1'}
    globalThis.OfflineAudioContext=class {
        createBufferSource(){return {connect(){},start(){}}}
        startRendering(){return render.promise}
    }
    globalThis.analyse=async()=>({key:'G',keyConfidence:.8})
    t.after(()=>{delete globalThis.location;delete globalThis.OfflineAudioContext;delete globalThis.analyse})
    t.mock.method(globalThis,'fetch',async (url,init)=>{
        calls.push({url,signal:init.signal})
        return {ok:true,json:async()=>url.endsWith('/status')?{'chord-analysis':true}:
            {tonality:{root:'E',mode:'minor',confidence:.72}}}
    })
    const buffer={numberOfChannels:1,duration:200,sampleRate:48000,getChannelData:()=>new Float32Array(4)}
    return {render,calls,controller,run:()=>generatedSongKey(buffer,100,controller.signal)}
}

test('a timely local key is retained and the fallback is not invoked',async t=>{
    const {render,calls,run}=setup(t)
    render.resolve({})
    assert.equal(await run(),'Em')
    assert.deepEqual(calls.map(c=>c.url),['/api/e/me/studio/analysis/status','/api/e/me/studio/analysis/chord-analysis'])
    t.mock.timers.tick(12000)
    assert.equal(calls[1].signal.aborted,false)
})
test('a stalled offline render falls back to the worker and cannot submit late audio',async t=>{
    const {render,calls,run}=setup(t)
    const result=run()
    await turn()
    t.mock.timers.tick(8000)
    assert.equal(await result,'G')
    assert.equal(calls[0].signal.aborted,true)
    render.resolve({})
    await turn()
    assert.equal(calls.length,1)
})
test('a stuck worker releases the take without a guessed key and ignores late failures',async t=>{
    const {calls,controller,run}=setup(t)
    globalThis.location.hostname='public.example'
    const worker=Promise.withResolvers()
    let child
    globalThis.analyse=(input,signal)=>{child=signal;return worker.promise}
    const result=run()
    t.mock.timers.tick(4000)
    assert.equal(await result,'')
    assert.equal(controller.signal.aborted,false)
    assert.equal(child.aborted,true)
    assert.equal(calls.length,0)
    worker.reject(Error('late worker failure'))
    await turn()
})
test('cancelling the parent while rendering stops immediately and never starts another stage',async t=>{
    const {render,controller,run}=setup(t)
    const result=run()
    await turn()
    const reason=Error('creator cancelled')
    controller.abort(reason)
    await assert.rejects(result,e=>e===reason)
    await assert.rejects(run(),e=>e===reason)
    render.reject(Error('late render failure'))
    await turn()
})
