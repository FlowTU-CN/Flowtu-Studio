import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

const [root, workerFile, wasmDist] = process.argv.slice(2)
Reflect.set(globalThis, 'AudioWorkletNode', class {})
// Run the same worker and WASM plugins used by the browser. Only Worker messaging and
// fetch are adapted to Node; the graph, transport, DSP, WAV and ZIP encoders are real.
Reflect.set(globalThis, 'Worker', class {
    readonly worker = new Worker(`
        const {parentPort,workerData} = require('node:worker_threads')
        globalThis.self = parentPort
        globalThis.fetch = async path => new Response(await require('node:fs/promises').readFile(
            path.endsWith('/wasm/engine.wasm') ? workerData.engine : path))
        import(workerData.worker)
    `, {eval: true, workerData: {engine: join(root, 'engine/engine.wasm'), worker: pathToFileURL(workerFile).href}})
    onmessage?: (message: object) => void
    constructor() {this.worker.on('message', data => this.onmessage?.({data}))}
    postMessage(message: unknown, ports: never[]) {this.worker.postMessage(message, ports)}
    terminate() {this.worker.terminate()}
})
const {Option, Terminable, UUID} = await import('@opendaw/lib-std')
const {PPQN, WavFile, AudioData} = await import('@opendaw/lib-dsp')
const {ProjectSkeleton,InstrumentFactories,MetaData}=await import('@opendaw/studio-adapters')
const {Project,OfflineEngineRenderer,AudioContentFactory}=await import('@opendaw/studio-core')
const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const {captureProducer}=await import('../src/flowtu/ProducerCapture')
const {audioOriginKey}=await import('../src/flowtu/music-separation')
const {exportArea}=await import('../src/flowtu/work-area-render')
OfflineEngineRenderer.install('worker', {wasmUrl: wasmDist})
const {AudioFileBox} = await import('@opendaw/studio-boxes')
const tone = AudioData.create(48000, 72000, 1)
tone.frames[0].forEach((_, i, channel) => {channel[i] = 0.4 * Math.sin(i / 12)})
const sampleId = UUID.generate()
const sample = {name: 'Tone', uuid: UUID.toString(sampleId), duration: 1.5, bpm: 0}
const env = {audioContext: {currentTime: 0, sampleRate: 48000, createGain: () => ({connect(){},disconnect(){},gain:{value:1}}),
    createStereoPanner: () => ({connect(){},disconnect(){},pan:{value:0}})}, audioWorklets: undefined,
    sampleManager: {register: () => Terminable.Empty, getOrCreate: () => ({
        uuid: sampleId, data: Option.wrap(tone), peaks: Option.None, state: {type: 'loaded'},
        subscribe: (observer: (state: {type: string}) => void) => {observer({type:'loaded'}); return Terminable.Empty}
    })}} as never
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
p.editing.modify(()=>{
    p.api.setBpm(100)
    p.timelineBox.loopArea.enabled.setValue(true)
    const audioFileBox=AudioFileBox.create(p.boxGraph,sampleId,box=>{
        box.fileName.setValue(sample.name)
        box.endInSeconds.setValue(sample.duration)
    })
    MetaData.store(audioFileBox,'mureka-instrument',audioOriginKey)
    for(const [index,name] of ['Vocal','Drums','Keys'].entries()) {
        const tape=p.api.createInstrument(InstrumentFactories.Tape,{name})
        tape.audioUnitBox.volume.setValue(-7-index)
        AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:tape.trackBox,
            sample,audioFileBox,name,position:(index+1)*PPQN.Quarter})
    }
},true)
const rows=liteTracks(p)
const voice=rows[0].id, drums=rows[1].id, keys=rows[2].id

const service={hasProfile:true,project:p} as never
const signal=new AbortController().signal
const origin={trackId:drums,start:1.25,end:2.75}
const intent={scope:'ensemble' as const,kind:'production',protectVoice:true}
const progress=()=>{}
const capture=()=>captureProducer(service,origin,intent,signal,progress)
const graph=()=>Buffer.from(p.toArrayBuffer())
const before=graph()
const result=await capture()
assert.ok(before.equals(graph()))
assert.deepEqual(result.area,origin)
assert.deepEqual(result.trackIds,[drums,keys])
assert.deepEqual(result.protectedIds,[voice])
assert.equal(result.bpm,100)
assert.equal(result.beats,2.5)
assert.deepEqual(result.tracks.map(t=>t.id),['1','2','3'])
assert.deepEqual(result.channels.map(c=>c.selected),[false,true,false])
assert.equal(result.instrumental,true)
assert.equal(result.reference,result.focus)
assert.equal(result.focus,result.tracks[1].channels)
assert.equal(result.mix[0].length,72000)
assert.equal(result.overview[0].length,129600)
assert.equal(result.borders[0][0].length,31200)
assert.equal(result.borders[1][0].length,26400)
assert.ok(result.context.length<=4000)
const dry=WavFile.decodeFloats(await (await exportArea(p,{start:p.tempoMap.secondsToPPQN(1.25),end:p.tempoMap.secondsToPPQN(2.75)},'mix',true,signal,()=>{})).arrayBuffer())
for (let c=0;c<2;c++){
    assert.ok(result.mix[c].every((v,i)=>Math.abs(v-dry.frames[c][i])<1e-6))
    const [v,d,k]=result.tracks.map(t=>t.channels[c])
    assert.ok(k.slice(0,24000).every(s=>s===0))
    assert.ok(d.slice(0,24000).some(s=>Math.abs(s)>.01))
    assert.ok(v.slice(-18000).every(s=>s===0))
    assert.ok(result.mix[c].every((s,i)=>Math.abs(s-v[i]-d[i]-k[i])<1e-6))
}
const focus=await captureProducer(service,origin,{...intent,scope:'focus'},signal,progress)
assert.deepEqual(focus.trackIds,[drums])
assert.deepEqual(focus.protectedIds,[voice,keys])
const selectedVoice=await captureProducer(service,{...origin,trackId:voice},intent,signal,progress)
assert.equal(selectedVoice.instrumental,false)
assert.equal(selectedVoice.reference,selectedVoice.tracks[0].channels)
const listen=await captureProducer(service,{start:0,end:0},{...intent,scope:'project',kind:'listen'},signal,progress)
assert.equal(listen.reference,listen.mix)
assert.equal(listen.instrumental,false)
assert.ok(listen.channels.every(c=>!c.editable))
assert.equal(listen.area.start,.6)
assert.ok(Math.abs(listen.area.end-3.3)<.001)
await assert.rejects(captureProducer(service,origin,intent,AbortSignal.abort(),progress))
assert.ok(before.equals(graph()))
const master=p.rootBoxAdapter.audioUnits.adapters().find(u=>u.isOutput)!
p.editing.modify(()=>master.box.volume.setValue(-6),true)
const reduced=await capture()
assert.ok(reduced.mix[0].every((v,i)=>Math.abs(v-result.mix[0][i]*10**(-6/20))<1e-5))
assert.ok(reduced.reference[0].every((v,i)=>Math.abs(v-result.reference[0][i])<1e-6))
p.editing.undo()
assert.ok(before.equals(graph()))
p.editing.modify(()=>rows[0].unit.box.mute.setValue(true),true)
const muted=await capture()
assert.deepEqual(muted.tracks.map(t=>t.id),['2','3'])
assert.equal(muted.channels[0].audible,false)
p.editing.modify(()=>rows[1].unit.box.solo.setValue(true),true)
const solo=await capture()
assert.deepEqual(solo.tracks.map(t=>t.id),['2'])
assert.deepEqual(solo.trackIds,[drums])
p.editing.undo()
p.editing.undo()
assert.ok(before.equals(graph()))
const source=p.boxGraph.findBox(UUID.parse(sample.uuid)).unwrap()
p.editing.modify(()=>{
    const added=p.api.createAudioTrack(rows[1].unit.box)
    AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:added,sample,
        audioFileBox:source,name:'Drums second lane',position:4*PPQN.Quarter})
    AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:added,sample,
        audioFileBox:source,name:'Final hit',position:100*PPQN.Quarter})
},true)
const long=await capture()
assert.equal(long.tracks.length,4)
assert.equal(long.overview[0].length,27*48000)
assert.ok(long.overview[0].slice(-20000).some(v=>Math.abs(v)>.01),'last excerpt retains ending')
assert.ok(long.overview[0].slice(9*48000,18*48000).every(v=>v===0),'middle excerpt retains silence')
assert.ok(long.tracks[2].channels[0].slice(0,48000).every(v=>v===0),'same channel lanes are isolated')
assert.ok(long.mix[0].every((v,i)=>Math.abs(v-long.tracks.reduce((a,t)=>a+t.channels[0][i],0))<1e-6))
p.editing.undo()
assert.ok(before.equals(graph()))
p.editing.modify(()=>MetaData.store(source,'lyria-mix',audioOriginKey),true)
const unknown=await capture()
assert.deepEqual(unknown.trackIds,[])
assert.equal(unknown.instrumental,false)
assert.ok(unknown.tracks.every(t=>t.protected))
p.terminate()
console.log('PRODUCER_CAPTURE_OK')
