import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
// Run the app's actual AudioWorklet and WASM DSP on a stereo test tone.
// Only the audio device, browser clock and fetch are supplied by this process.
const [root,wasm,processorUrl]=process.argv.slice(2)
const hz=48000
let Processor, renderFrame, port, processor
Object.assign(globalThis,{
    sampleRate:hz,currentFrame:0,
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
const {ProjectSkeleton,InstrumentFactories,AudioRegionBoxAdapter}=await import('@opendaw/studio-adapters')
const {EngineWorklet,Project,AudioContentFactory}=await import('@opendaw/studio-core')
const {AnimationFrame}=await import('@opendaw/lib-dom')
const {Option,UUID,Terminable}=await import('@opendaw/lib-std')
const {AudioData}=await import('@opendaw/lib-dsp')
const {AudioFileBox}=await import('@opendaw/studio-boxes')
const {WasmEngine}=await import('@opendaw/studio-core-wasm')

const context={sampleRate:hz,currentTime:0,audioWorklet:{addModule:url=>import(url)},
createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}}),
createChannelSplitter:()=>({connect(){},disconnect(){}})}
// Each section has a distinct pitch. Duplicate DSP passes cause both block
// discontinuities and an early transition to the next section's frequency.
const duration=55, tone=AudioData.create(hz,hz*duration,2)
const id=UUID.generate()
for(let i=47*hz;i<tone.frames[0].length;i++){
    const frequency=i<48*hz?318:i<50*hz?637:1273
    const value=.5*Math.sin(2*Math.PI*frequency*i/hz)
    tone.frames[0][i]=value
    tone.frames[1][i]=value*.5
}
const env={audioContext:context,sampleManager:{register:()=>Terminable.Empty,getOrCreate:()=>({
    uuid:id,data:Option.wrap(tone),peaks:Option.None,state:{type:'loaded'},
    subscribe:fn=>{queueMicrotask(()=>fn({type:'loaded'}));return Terminable.Empty}
})}}
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const {cutWithCrossfade,maintainCrossfades,crossfades}=await import('../src/flowtu/crossfades')
const {editAudioClip,clipToolState}=await import('../src/flowtu/StudioClipTools')
const sync=maintainCrossfades(p)
const at=(seconds:number)=>Math.round(p.tempoMap.secondsToPPQN(seconds))
const middle=p.editing.modify(()=>{
    p.api.setBpm(120)
    const tape=p.api.createInstrument(InstrumentFactories.Tape,{name:'Test'})
    tape.audioUnitBox.volume.setValue(0)
    const file=AudioFileBox.create(p.boxGraph,id,box=>{box.fileName.setValue('Tone');box.endInSeconds.setValue(duration)})
    const box=AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:tape.trackBox,audioFileBox:file,
        sample:{name:'Tone',uuid:UUID.toString(id),duration,bpm:0},name:'Test',position:at(2)})
    const left=p.boxAdapters.adapterFor(box,AudioRegionBoxAdapter)
    const middle=cutWithCrossfade(p,left,at(50),true).unwrap()
    cutWithCrossfade(p,middle,at(52),true).unwrap()
    return middle
},true).unwrap()
const originalLane=middle.trackBoxAdapter.unwrap()
AnimationFrame.start({requestAnimationFrame:fn=>{renderFrame=fn;return 1},cancelAnimationFrame(){}})
WasmEngine.install({processorUrl,wasmUrl:wasm,offlineWorkerUrl:'offline'})
assert.ok(await WasmEngine.ensureReady(context))
const engine=new EngineWorklet(context,p)
const outputs=[2,8].map(n=>Array.from({length:n},()=>new Float32Array(128)))
let time=0
async function render(blocks:number,pcm?:number[]){
    for(let i=0;i<blocks;i++){
        await new Promise(resolve=>setImmediate(resolve))
        for(const channels of outputs)for(const channel of channels)channel.fill(0)
        assert.ok(processor.process([[]],outputs,{}),'The audio processor stopped')
        if(pcm)pcm.push(...outputs[0][0])
        globalThis.currentFrame+=128
        context.currentTime=globalThis.currentFrame/hz
        if(i%8===0)renderFrame(time+=20)
    }
}
await render(192)
await engine.isReady()

function checkTone(pcm:number[],from:number,to:number,expected:number,origin=49.6){
    const start=Math.round((from-origin)*hz),end=Math.round((to-origin)*hz)
    let crossings=0,step=0,power=0
    for(let i=start;i<end;i++){
        if(pcm[i]>0&&pcm[i-1]<=0)crossings++
        step=Math.max(step,Math.abs(pcm[i]-pcm[i-1]))
        power+=pcm[i]*pcm[i]
    }
    const frequency=crossings*hz/(end-start)
    const rms=Math.sqrt(power/(end-start))
    const details=JSON.stringify({from,to,frequency,step,rms})
    assert.ok(step<.12,'Adjacent-sample jump '+details)
    assert.ok(Math.abs(frequency-expected)<10,'Wrong pitch or wrong source window '+details)
    assert.ok(rms>.18&&rms<.48,'Silent or duplicated signal '+details)
}

async function checkPass(edit?:()=>void){
    const pcm:number[]=[]
    engine.setPosition(at(49.6))
    engine.play()
    await render(300,pcm) // 50.4 seconds, inside the middle section.
    assert.ok(engine.isPlaying.getValue())
    edit?.()
    await render(1000,pcm)
    let jump=0
    for(let i=295*128;i<323*128;i++)jump=Math.max(jump,Math.abs(pcm[i]-pcm[i-1]))
    assert.ok(jump<.12,'Live edit discontinuity '+jump)
    assert.ok(engine.isPlaying.getValue())
    engine.stop(true)
    await render(160)
    checkTone(pcm,49.7,49.95,318)
    // Stay clear of the edit transient but check the entire sustained tone,
    // including its last 300 ms before the real overlap starts at 52 seconds.
    for(let i=0;i<7;i++)checkTone(pcm,50.55+i*.2,50.75+i*.2,637)
    checkTone(pcm,52.7,53,1273)
}

// This transaction both creates the Signalsmith mode and changes the lane.
// A fresh engine initialized *after* this edit would miss the stale binding.
await checkPass(()=>editAudioClip(p,middle,'speed',.778))
assert.notEqual(middle.trackBoxAdapter.unwrap(),originalLane)
assert.equal(crossfades(p).length,1)
assert.ok(Math.abs(clipToolState(p,middle).duration-2.57)<.002)
await checkPass()
await checkPass(()=>editAudioClip(p,middle,'slip',.1))
await checkPass(()=>editAudioClip(p,middle,'stretch',2.3))
await checkPass(()=>p.editing.undo())
await checkPass(()=>p.editing.redo())
// A slip changes the read head even when the playback mode stays the same.
engine.setPosition(at(50.6))
engine.play()
await render(120)
editAudioClip(p,middle,'slip',1.2)
const slipped:number[]=[]
await render(150,slipped)
checkTone(slipped,.12,.32,318,0)
engine.stop(true)
await render(160)
sync.terminate()
console.log('LIVE_STRETCH_OK')
process.exit(0)
