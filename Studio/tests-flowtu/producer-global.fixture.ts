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
const {ProjectSkeleton,InstrumentFactories}=await import('@opendaw/studio-adapters')
const {Project,OfflineEngineRenderer,AudioContentFactory}=await import('@opendaw/studio-core')
const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const {previewChannels,toChannelSteps}=await import('../src/flowtu/ProducerGlobal')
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
    for(const [index,name] of ['Vocal','Drums','Keys'].entries()) {
        const tape=p.api.createInstrument(InstrumentFactories.Tape,{name})
        tape.audioUnitBox.volume.setValue(-7)
        AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:tape.trackBox,
            sample,audioFileBox,name,position:(index+1)*PPQN.Quarter})
    }
},true)
const rows=liteTracks(p)
const voice=rows[0].id, drums=rows[1].id, keys=rows[2].id
const wire=[
    {track:2,control:'gainDb',value:3},
    {track:2,control:'lowDb',value:4},
    {track:2,control:'pan',value:.25},
    {track:2,control:'compress',value:.45},
    {track:3,control:'reverb',value:.4},
    {track:3,control:'mute',value:0}
]
const steps=()=>toChannelSteps(p,wire)
const graph=()=>Buffer.from(p.toArrayBuffer())
const before=graph()
const [drumStep,keyStep]=steps()
assert.equal(drumStep.trackId,drums)
assert.equal(drumStep.volume,-4)
assert.equal(drumStep.panning,.25)
assert.equal(drumStep.eq?.hz,145)
assert.equal(keyStep.trackId,keys)
assert.equal(keyStep.mute,false)
assert.ok(keyStep.reverb!.wet<0)
assert.ok(drumStep.compressor!.ratio>1)
for (const [track,control,value] of [[0,'gainDb',3],[4,'pan',.1],[2,'volume',3],[2,'pan',1.1],
    [2,'mute',.5],[2,'reverb',-1],[2,'compress',NaN],[2,'midDb',20],[2,'solo',2],[2.1,'pan',0]] as const)
    assert.throws(()=>toChannelSteps(p,[{track,control,value}]))
assert.throws(()=>toChannelSteps(p,[...wire,{track:2,control:'highDb',value:2}]))
assert.throws(()=>toChannelSteps(p,[...wire,wire[0]]))
assert.equal(toChannelSteps(p,[{track:2,control:'highDb',value:2}])[0].eq?.hz,6500)
assert.equal(toChannelSteps(p,[{track:2,control:'midDb',value:-1}])[0].eq?.hz,1250)
assert.equal(toChannelSteps(p,[{track:2,control:'solo',value:1}])[0].solo,true)
assert.ok(before.equals(graph()))

const area={start:1.25,end:2.75}
const signal=new AbortController().signal
const preview=(s=signal)=>previewChannels(p,steps(),area,s,[voice])
await assert.rejects(previewChannels(p,steps(),{start:-1,end:2},signal,[voice]))
await assert.rejects(previewChannels(p,steps(),area,signal,[drums]))
await assert.rejects(previewChannels(p,[{trackId:keys,solo:true}],area,signal,[voice]))
await assert.rejects(preview(AbortSignal.abort()))
const audible=async()=>WavFile.decodeFloats(await (await exportArea(p,
    {start:p.tempoMap.secondsToPPQN(area.start),end:p.tempoMap.secondsToPPQN(area.end)},
    'mix',true,signal,()=>{})).arrayBuffer())
const dry=await audible()
const invalid=await preview()
assert.throws(()=>invalid.commit(()=>false))
const late=new AbortController()
const expired=await preview(late.signal)
late.abort()
assert.throws(()=>expired.commit(()=>true))
assert.ok(before.equals(graph()))
const rendering=preview()
p.editing.modify(()=>rows[1].unit.box.volume.setValue(-9),true)
await assert.rejects(rendering)
assert.equal(rows[1].unit.box.volume.getValue(),-9)
p.editing.undo()
assert.ok(before.equals(graph()))
const stale=await preview()
p.editing.modify(()=>rows[2].unit.box.volume.setValue(-9),true)
assert.throws(()=>stale.commit(()=>true))
assert.equal(rows[1].unit.box.volume.getValue(),-7)
p.editing.undo()
assert.ok(before.equals(graph()))
const actions=steps()
const running=previewChannels(p,actions,area,signal,[voice])
actions[0].volume=6
actions[0].eq!.db=-5
const result=await running
assert.ok(before.equals(graph()))
assert.equal(result.channels[0].length,72000)
assert.equal(result.channels[1].length,72000)
assert.ok(result.channels[0].slice(0,1024).some(x=>Math.abs(x)>.001),'pre-roll preserves active clips')
assert.ok(result.channels[0].some((s,i)=>Math.abs(s-dry.frames[0][i])>.001),'preview changes audio')
assert.ok(result.channels[0].some((s,i)=>Math.abs(s-result.channels[1][i])>.001),'stereo panning is audible')
result.commit(()=>true)
assert.equal(rows[0].unit.box.volume.getValue(),-7)
assert.equal(rows[1].unit.box.volume.getValue(),-4)
assert.equal(rows[1].unit.box.panning.getValue(),.25)
assert.equal(rows[1].unit.box.audioEffects.pointerHub.incoming().length,2)
assert.equal(rows[2].unit.box.audioEffects.pointerHub.incoming().length,1)
assert.throws(()=>result.commit(()=>true))
const wet=await audible()
for(let c=0;c<2;c++)
    assert.ok(result.channels[c].every((v,i)=>Math.abs(v-wet.frames[c][i])<1e-6),'committed channel matches preview')
assert.ok(p.editing.undo())
assert.ok(before.equals(graph()))
assert.ok(p.editing.redo())
assert.equal(rows[1].unit.box.volume.getValue(),-4)
assert.equal(rows[1].unit.box.audioEffects.pointerHub.incoming().length,2)
p.terminate()
console.log('PRODUCER_GLOBAL_OK')
