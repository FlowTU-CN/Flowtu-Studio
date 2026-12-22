import test from 'node:test'
import {fixture} from './music-platform.fixture.mjs'
import assert from 'node:assert/strict'
import {realpathSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath,pathToFileURL} from 'node:url'

test('A failed B7 is the only new music request, then the actual patched PCM is analysed again',async t=>{
    const tmp=mkdtempSync(join(tmpdir(),'score-workflow-'))
    t.after(()=>rmSync(tmp,{recursive:true,force:true}))
    const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    const out=join(tmp,'review.mjs')
    require('esbuild').buildSync({entryPoints:[fileURLToPath(new URL('../src/flowtu/StudioScoreLock.ts',import.meta.url))],
        outfile:out,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
    globalThis.AudioWorkletNode=class{}
    globalThis.location={hostname:'127.0.0.1'}
    const {reviewRedraw}=await import(pathToFileURL(out))
    const rate=44100,service={
        project:{rootBoxAdapter:{audioUnits:{adapters:()=>[]}},tempoMap:{
            secondsToPPQN:t=>t*1000,ppqnToSeconds:t=>t/1000,intervalToSeconds:(a,b)=>(b-a)/1000}},
        audioContext:{async decodeAudioData(bytes){
            const pcm=new Float32Array(rate*9).fill(new Uint8Array(bytes)[0]/100)
            return {sampleRate:rate,numberOfChannels:1,getChannelData:()=>pcm}
        }}
    }
    // The source starts at project second 12.1. Its local edit starts at 4.8,
    // while the listening bus has ten seconds of preceding material.
    const score={start:4.8,end:7.2,bpm:100,meter:'4/4',chords:[
        {start:4.8,end:6,name:'Am7'},{start:6,end:7.2,name:'B7'}],
        beats:[4.8,5.4,6,6.6].map((start,i)=>({start,end:start+.6,bar:8,down:i===0}))}
    const {requests:calls,fetch}=fixture({kinds:['replace'],audio:()=>new Response(new Uint8Array([35]),{headers:{'content-type':'audio/wav'}})})
    const heard=[]
    globalThis.confirm=()=>true
    t.after(()=>{delete globalThis.confirm})
    let alwaysWrong=false,stale=false,expire=false
    const previous=globalThis.fetch
    t.after(()=>{globalThis.fetch=previous;delete globalThis.location;delete globalThis.AudioWorkletNode})
    globalThis.fetch=async(url,init)=>{
        if(url.startsWith('/api/e/'))return fetch(url,init)
        if(url==='/api/chord-analysis'){
            const arr=new DataView(await init.body.arrayBuffer())
            const sample=sec=>arr.getInt16(44+4*Math.round(rate*sec),true)/32768
            const a=sample(10.45),b=sample(11.7)
            heard.push([a,b])
            return Response.json({chords:[{start:10,end:11.2,label:'Am7'},{start:11.2,end:12.4,label:b>.28&&!alwaysWrong?'B7':'Bm7'}]})
        }
        assert.equal(url,'/api/beat-calibration')
        if(expire)stale=true
        return Response.json({confidence:.92,beats:[10,10.6,11.2,11.8],downbeats:[10]})
    }
    const run=()=>reviewRedraw({service,score,begin:16.9,input:{kind:'replace',prompt:'softer',parent:'lyria-original',guide:'Fixed score. Ensemble: bass, drums'},
        first:{file:new Blob([new Uint8Array([15])]),version:'failed'},signal:new AbortController().signal,
        progress:()=>{},valid:()=>!stale})
    const take=await run()
    assert.equal(take.passed,true)
    assert.equal(take.version,undefined)
    assert.equal(calls.length,1)
    assert.equal(calls[0].source.id,'lyria-original')
    assert.equal(calls[0].source.startSec,6)
    assert(Math.abs(calls[0].source.endSec-7.2)<1e-6)
    assert.match(calls[0].prompt,/B7 \(B D# F# A\).*bass, drums/)
    assert.equal(heard.length,2)
    assert(Math.abs(heard[0][0]-.15)<.001&&Math.abs(heard[0][1]-.15)<.001)
    assert(Math.abs(heard[1][0]-.15)<.001&&Math.abs(heard[1][1]-.35)<.001)
    calls.length=0;alwaysWrong=true
    assert.equal((await run()).passed,false)
    assert.equal(calls.length,2)
    calls.length=0;expire=true
    await assert.rejects(run(),/变更/)
    assert.equal(calls.length,0)
})
