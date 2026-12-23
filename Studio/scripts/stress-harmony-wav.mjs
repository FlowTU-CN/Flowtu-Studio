// node --expose-gc scripts/stress-harmony-wav.mjs
// Isolate WAV mixing from the offline engine, Chrome's audio cache and HTTP.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

const {outputFiles}=buildSync({
    entryPoints:[fileURLToPath(new URL('../src/flowtu/analysis/reference-wav.ts',import.meta.url))],
    bundle:true,write:false,platform:'node',format:'esm',logLevel:'silent'
})
const {referenceWav,referenceRate}=await import('data:text/javascript;base64,'+
    Buffer.from(outputFiles[0].contents).toString('base64'))
const allocated=()=>process.memoryUsage().arrayBuffers
const mib=bytes=>Number((bytes/2**20).toFixed(2))
const frames=seconds=>{
    const n=seconds*referenceRate,buffer=new SharedArrayBuffer(n*8)
    return [new Float32Array(buffer,0,n),new Float32Array(buffer,n*4,n)]
}

async function measure(seconds,count){
    const n=referenceRate*seconds
    const inputs=Array.from({length:count},()=>frames(seconds))
    inputs[0][0].fill(.75)
    inputs[0][1].fill(-.75)
    if(count>1){
        inputs[1][0].fill(-.25)
        inputs[1][1].fill(.25)
    }
    globalThis.gc()
    const start=performance.now(),before=allocated()
    let max=before,rendered=0
    const sample=()=>{max=Math.max(max,allocated())}
    const wav=await referenceWav(count,new AbortController().signal,async index=>{
        sample()
        assert.equal(index,rendered++)
        return inputs[index]
    })
    sample()
    const elapsedMs=Math.round(performance.now()-start)
    const pcm=new DataView(wav)
    assert.equal(rendered,count)
    assert.equal(wav.byteLength,44+n*4)
    assert.equal(pcm.getUint32(40,true),n*4)
    const level=count===1 ? 0.75 : 0.25
    for(const i of [0,1_048_575,1_048_576,n/2,n-1]){
        assert.equal(pcm.getInt16(44+4*i,true),Math.round(32767*level))
        assert.equal(pcm.getInt16(46+4*i,true),Math.round(-32767*level))
        assert.equal(inputs[0][0][i],level)
        assert.equal(inputs[0][1][i],-level)
    }
    // Keep the original stems live for this measurement. Only the PCM output
    // and small runtime allocations should be added to those render buffers.
    assert.ok(Math.abs(max-before-wav.byteLength)<=2**20,'buffer delta should match the output WAV')
    console.log({seconds,count,elapsedMs,wavMiB:mib(wav.byteLength),additionalBufferMiB:mib(max-before)})
}

if(process.argv[2]==='--case'){
    await measure(Number(process.argv[3]),Number(process.argv[4]))
}else{
    // Releasing an earlier render during the next measurement would mask
    // allocations. Run each case with a fresh heap and array-buffer counter.
    for(const [seconds,count] of [[300,1],[600,1],[600,2]]){
        execFileSync(process.execPath,['--expose-gc',process.argv[1],'--case',String(seconds),String(count)],{stdio:'inherit'})
    }
    const abort=new AbortController()
    let calls=0
    await assert.rejects(referenceWav(2,abort.signal,async()=>{
        calls++
        setTimeout(()=>abort.abort(),0)
        return frames(600)
    }),{name:'AbortError'})
    assert.equal(calls,1)
    console.log('Cancellation during a long mix prevented rendering the next track.')
}
