import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
// Run the app's actual AudioWorklet and WASM DSP on a stereo test tone.
// Only the audio device, browser clock and fetch are supplied by this process.
const [root,wasm,processorUrl]=process.argv.slice(2)
let Processor, renderFrame, port, processor
Object.assign(globalThis,{
    sampleRate:48000,currentFrame:0,
    AudioContext:class {},
    Worker:class {postMessage(){} terminate(){}},
    AudioWorkletNode:class extends EventTarget{
        constructor(ctx,name,options){
            super()
            const {port1,port2}=new MessageChannel()
            this.port=port1
            port=port2
            this.context=ctx
            processor=new Processor(options)
        }
        connect(){} disconnect(){}
    },
    AudioWorkletProcessor:class{constructor(){this.port=port}},
    registerProcessor:(_,ctor)=>Processor=ctor,
    fetch:async path=>new Response(await readFile(path.endsWith('/wasm/engine.wasm')?join(root,'engine/engine.wasm'):path)),
    ErrorEvent:class extends Event {constructor(name,data){super(name);throw data.error}}
})
const {ProjectSkeleton,InstrumentFactories}=await import('@opendaw/studio-adapters')
const {EngineWorklet,Project,AudioContentFactory,EffectFactories}=await import('@opendaw/studio-core')
const {AnimationFrame}=await import('@opendaw/lib-dom')
const {Option,UUID,Terminable}=await import('@opendaw/lib-std')
const {AudioData}=await import('@opendaw/lib-dsp')
const {AudioFileBox}=await import('@opendaw/studio-boxes')
const {WasmEngine}=await import('@opendaw/studio-core-wasm')
const {paintStudioMeters,watchStudioMeter}=await import('../src/flowtu/StudioMeters.ts')
const context={sampleRate:48000,currentTime:0,audioWorklet:{addModule:url=>import(url)},
createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}}),
createChannelSplitter:()=>({connect(){},disconnect(){}})}
const tone=AudioData.create(48000,48000*3,2)
const id=UUID.generate()
tone.frames[0].forEach((_,i,c)=>{c[i]=.5*Math.sin(i/12)})
tone.frames[1].forEach((_,i,c)=>{c[i]=.25*Math.sin(i/12)})
const env={audioContext:context,sampleManager:{register:()=>Terminable.Empty,getOrCreate:()=>({
    uuid:id, data:Option.wrap(tone),peaks:Option.None,state:{type:'loaded'},
    subscribe:fn=>{queueMicrotask(()=>fn({type:'loaded'}));return Terminable.Empty}
})}}
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
p.editing.modify(()=>{
    const tape=p.api.createInstrument(InstrumentFactories.Tape,{name:'Bass'})
    tape.audioUnitBox.volume.setValue(0)
    const file=AudioFileBox.create(p.boxGraph,id,box=>{box.fileName.setValue('Bass');box.endInSeconds.setValue(3)})
    AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:tape.trackBox,audioFileBox:file,
        sample:{name:'Bass',uuid:UUID.toString(id),duration:3,bpm:0},name:'Bass',position:0})
})
const units=p.rootBoxAdapter.audioUnits.adapters(), bass=units.find(x=>x.label==='Bass'), out=units.find(x=>x.isOutput)
const {createRoutingBus,connectRoute}=await import('../src/flowtu/routing-graph.ts')
createRoutingBus(p,EffectFactories.Reverb)
const sub=p.rootBoxAdapter.audioUnits.adapters().find(x=>x.isBus && !x.isOutput)
connectRoute(p,bass,sub,'out')
p.editing.modify(()=>{
    sub.box.volume.setValue(0)
    for(const x of sub.audioEffects.unwrap().adapters())x.enabledField.setValue(false)
    p.api.createInstrument(InstrumentFactories.Tape,{name:'Empty'})
})
const other=p.rootBoxAdapter.audioUnits.adapters().find(x=>x.label==='Empty')
AnimationFrame.start({requestAnimationFrame:fn=>{renderFrame=fn;return 1},cancelAnimationFrame(){}})
WasmEngine.install({processorUrl,wasmUrl:wasm,offlineWorkerUrl:'offline'})
assert.ok(await WasmEngine.ensureReady(context))
const engine=new EngineWorklet(context,p)
const peaks={}
for (const [name,unit] of [['track',bass],['master',out],['sub',sub]])watchStudioMeter(p,unit,(l,r,raw)=>{peaks[name]=[l,r,raw].map(v=>+v.toFixed(3))})
const outputs=[2,8].map(n=>Array.from({length:n},()=>new Float32Array(128)))
let time=0
const processBlock=()=>{
    for(const channels of outputs)for(const channel of channels)channel.fill(0)
    assert.ok(processor.process([[]],outputs,{}))
    globalThis.currentFrame+=128
    context.currentTime=globalThis.currentFrame/48000
}
const frame=async()=>{
    for(let i=0;i<8;i++)processBlock()
    await new Promise(resolve=>setImmediate(resolve))
    renderFrame(time+=20)
    paintStudioMeters(p,engine.isPlaying.getValue(),time)
}
const waitFrames=async count=>{for(let i=0;i<count;i++) await frame()}
await waitFrames(24)
await engine.isReady()
engine.play()
await waitFrames(28)
assert.equal(engine.isPlaying.getValue(),true)
function checkLevels() {
    const peak=outputs[0].map(samples=>Math.max(...samples.map(Math.abs)))
    for (const [name,db] of Object.entries(peaks)) {
        for(let i=0;i<2;i++){
            assert.ok(Math.abs(peak[i]-(i===0?.5:.25))<.001)
            assert.ok(Math.abs(db[i]-20*Math.log10(peak[i]))<.02,name+' matches rendered level')
        }
    }
}
checkLevels()
for (const solo of [bass,sub]){
    p.editing.modify(()=>{for(const unit of [bass,sub])unit.box.solo.setValue(solo===unit)})
    await waitFrames(14)
    checkLevels()
}
const silent=[-Infinity,-Infinity,-Infinity]
p.editing.modify(()=>{sub.box.solo.setValue(false);other.box.solo.setValue(true)})
await waitFrames(10)
assert.deepEqual(peaks.track,silent)
assert.ok(outputs[0].every(c=>c.every(v=>v===0)))
p.editing.modify(()=>other.box.solo.setValue(false))
await waitFrames(10)
checkLevels()
p.editing.modify(()=>bass.box.mute.setValue(true))
await waitFrames(10)
assert.deepEqual(peaks.track,silent)
assert.ok(outputs[0].every(c=>c.every(v=>v===0)))
engine.stop()
await waitFrames(8)
assert.equal(engine.isPlaying.getValue(),false)
for(const level of Object.values(peaks))assert.deepEqual(level,silent)
const {checkMaster}=await import('./studio-master-live.mjs')
await checkMaster({p,bass,engine,outputs,peaks,waitFrames,processBlock,addTrack(name){
    const tape=p.api.createInstrument(InstrumentFactories.Tape,{name})
    tape.audioUnitBox.volume.setValue(0)
    AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:tape.trackBox,
        audioFileBox:p.boxGraph.findBox(id).unwrap(),sample:{name,uuid:UUID.toString(id),duration:3,bpm:0},name,position:0})
}})
console.log('METERS_OK')
process.exit(0)
