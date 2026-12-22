import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {execFileSync,spawnSync} from 'node:child_process'
import {createContext,runInContext} from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../src/flowtu/StemVocalCheck.ts',import.meta.url),'utf8')
const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
const {checkStemVocals} = await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))
const base = 'https://local.invalid/studio-vocals/'
const directory = new URL('../public/studio-vocals/',import.meta.url)

// A classic worker host with local files only. The JS, WASM and model being
// exercised are the production assets, including the transport restrictions.
class LocalWorker {
    static requests = []
    intervals = new Set()
    constructor(url) {
        const asset = url => {
            const resolved = new URL(url,base)
            LocalWorker.requests.push(resolved.href)
            assert.ok(resolved.href.startsWith(base))
            return readFileSync(new URL(resolved.href.slice(base.length),directory))
        }
        const context = createContext({
            location:new URL(url,base), navigator:{userAgent:'Chrome',language:'en'}, WorkerGlobalScope:class {},
            URL,Response,Request,Headers,TextEncoder,TextDecoder,WebAssembly,Uint8Array,Float32Array,Int32Array,
            ArrayBuffer,DataView,performance,crypto,AbortController,AbortSignal,atob,btoa,Blob,MessageChannel,
            setTimeout,clearTimeout,queueMicrotask,clearInterval,
            setInterval:(...args)=>{const id=setInterval(...args).unref();this.intervals.add(id);return id},
            importScripts:script=>runInContext(asset(script).toString(),context),
            fetch:async url=>new Response(asset(url),{headers:{'Content-Type':url.endsWith('.wasm')?'application/wasm':'application/octet-stream'}}),
            postMessage:data=>this.onmessage({data})
        })
        context.self=context
        context.importScripts(url)
        this.context=context
    }
    postMessage(payload,transfer) {
        this.context.onmessage({data:structuredClone(payload,{transfer})}).catch(()=>this.onerror())
    }
    terminate() {for(const id of this.intervals)clearInterval(id)}
}

function audio(rate,...channels) {
    return {sampleRate:rate,numberOfChannels:channels.length,length:channels[0].length,
        duration:channels[0].length/rate,getChannelData:i=>channels[i]}
}
function install(t,Worker=LocalWorker) {
    const previous=globalThis.Worker
    globalThis.Worker=Worker
    LocalWorker.requests=[]
    t.after(()=>{if(previous)globalThis.Worker=previous;else delete globalThis.Worker})
}
test('short clips and silence abstain without fetching a model',async t=>{
    install(t)
    assert.equal(await checkStemVocals(audio(16000,new Float32Array(1600))),'unknown')
    assert.deepEqual(LocalWorker.requests,[])
    assert.equal(await checkStemVocals(audio(16000,new Float32Array(48000))),'unknown')
    assert.deepEqual(LocalWorker.requests,[base+'detect.js'])
})
test('bounded copies preserve the original buffer and release the worker on error and cancellation',async t=>{
    let released=0
    const channel=new Float32Array(90*16000).fill(.3)
    const controller=new AbortController()
    let data
    install(t,class {
        postMessage(value,transfer) {data=structuredClone(value,{transfer});queueMicrotask(()=>this.onerror())}
        terminate(){released++}
    })
    assert.equal(await checkStemVocals(audio(16000,channel)),'unknown')
    assert.equal(data.windows.length,14)
    assert.equal(channel.length,90*16000)
    const task=checkStemVocals(audio(16000,channel),controller.signal)
    controller.abort()
    await assert.rejects(task,{name:'AbortError'})
    assert.equal(released,2)
})

const ffmpeg=spawnSync('ffmpeg',['-version']).status===0
for (const [expected,file] of [
    ['instrumental',fileURLToPath(new URL('../public/flowtu-simple/night-song.mp3',import.meta.url))],
    ['vocals',process.env.FLOWTU_VOCAL_FIXTURE]
]) {
    test('local YAMNet on phase-inverted stereo · '+expected,{skip:!ffmpeg||!file},async t=>{
        install(t)
        const bytes=execFileSync('ffmpeg',['-loglevel','error','-i',file,'-ac','1','-ar','44100','-f','f32le','-'],{maxBuffer:64<<20})
        const mono=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4)
        assert.equal(await checkStemVocals(audio(44100,mono,mono.map(v=>-v))),expected)
        assert.deepEqual(LocalWorker.requests.sort(),['detect.js','audio_bundle.js','wasm/audio_wasm_internal.js',
            'wasm/audio_wasm_internal.wasm','yamnet.tflite'].map(path=>base+path).sort())
    })
}
