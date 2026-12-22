import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {WavFile,Interpolation,PPQN,LoopableRegion}=await import('@opendaw/lib-dsp')
const {ProjectSkeleton,AudioRegionBoxAdapter,NoteRegionBoxAdapter}=await import('@opendaw/studio-adapters')
const {CompressorDeviceBox,RevampDeviceBox,ReverbDeviceBox}=await import('@opendaw/studio-boxes')
const {EffectFactories,Project}=await import('@opendaw/studio-core')
const {importMedia}=await import('../src/flowtu/media-import')
const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const {insertProducerMix,insertProducerMidi,applyProducerChannels}=await import('../src/flowtu/ProducerInsert')

// The editor, clip splitting, MIDI, FX factories, graph and undo stack are real.
// No microphones, external APIs or system output are used by this test.
const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({gain:{value:1},connect(){},disconnect(){}}),
        createStereoPanner:()=>({pan:{value:0},connect(){},disconnect(){}})},
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}
} as never
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const buffer=(duration:number,value=.1)=>{
    const length=Math.round(duration*24000)
    const samples=[new Float32Array(length).fill(value),new Float32Array(length).fill(-value)]
    return {length,sampleRate:24000,numberOfChannels:2,getChannelData:(i:number)=>samples[i]} as AudioBuffer
}
let onDecode=()=>{}
const service={project:p,hasProfile:true,engine:p.engine,
    audioContext:{decodeAudioData:async(data:ArrayBuffer)=>{
        const wav=WavFile.decodeFloats(data)
        return {sampleRate:wav.sampleRate,numberOfChannels:wav.numberOfChannels,length:wav.numberOfFrames,
            getChannelData:(i:number)=>wav.frames[i]}
    }},
    sampleService:{importFile:async({name,arrayBuffer}:{name:string,arrayBuffer:ArrayBuffer})=>{
        const wav=WavFile.decodeFloats(arrayBuffer)
        assert.equal(wav.numberOfChannels,2)
        assert.equal(wav.frames[0][0],-wav.frames[1][0])
        return {name,uuid:UUID.toString(UUID.generate()),duration:wav.numberOfFrames/wav.sampleRate,bpm:0}
    }},
    sampleManager:{getAudioData:async()=>onDecode()}
} as never
const pulse=(s:number)=>Math.round(p.tempoMap.secondsToPPQN(s))
const rows=()=>liteTracks(p)
const row=(id:string)=>rows().find(r=>r.id===id)!
type Row=ReturnType<typeof rows>[number]
const spans=(r:Row)=>r.clips.map(({region})=>[region.position,Math.round(region.complete),region.mute])
const snapshot=()=>rows().map(r=>({id:r.id,volume:r.unit.box.volume.getValue(),mute:r.unit.box.mute.getValue(),
    spans:spans(r),ids:r.clips.map(c=>c.id)}))
const file=(duration:number)=>WavFile.encodeFloats(buffer(duration))
const add=(name:string,duration:number,start=0)=>importMedia(service,new File([file(duration)],name+'.wav',{type:'audio/wav'}),{kind:'new'},pulse(start))

p.editing.modify(()=>p.api.setBpm(100),true)
await add('Vocal',13)
const guitarClip=await add('Guitar',10,1)
await add('Drums',12)
await add('Bass',13)
const [voice,guitar,drums,bass]=rows().map(r=>r.id)
const area={trackId:guitar,clipId:guitarClip,start:2.5,end:7.3}
const options={valid:()=>true,trackIds:[guitar,drums],protectedIds:[voice]}
const before=snapshot()
const original=Buffer.from(p.toArrayBuffer())
const print=buffer(4.8)
const valid=()=>true
const model={tone:'bass' as const,bars:2,notes:[{beat:0,pitch:40,velocity:.8,length:1},{beat:7,pitch:35,velocity:.7,length:3}]}
const controller=new AbortController()
controller.abort()
await assert.rejects(insertProducerMix(service,area,print,{...options,signal:controller.signal}))
await assert.rejects(insertProducerMix(service,area,print,{...options,midi:{model:{notes:[]},prompt:'Bass'}}))
await assert.rejects(insertProducerMix(service,area,print,{...options,trackIds:[voice]}))
await assert.rejects(insertProducerMix(service,area,print,{...options,trackIds:['invalid']}))
await assert.rejects(insertProducerMix(service,area,buffer(2),options))
await assert.rejects(insertProducerMix(service,area,buffer(4.8,0),options))
await assert.rejects(insertProducerMix(service,area,buffer(4.8,NaN),options))
let fresh=true
onDecode=()=>{fresh=false}
await assert.rejects(insertProducerMix(service,area,print,{...options,valid:()=>fresh}))
onDecode=()=>{}
assert.deepEqual(before,snapshot())
assert.ok(original.equals(Buffer.from(p.toArrayBuffer())))

const take=await insertProducerMix(service,area,print,{...options,midi:{model,prompt:'Bass'}})
const after=snapshot()
assert.equal(after.length,6)
assert.deepEqual(snapshot().find(r=>r.id===voice),before[0])
assert.deepEqual(snapshot().find(r=>r.id===bass),before[3])
const start=pulse(2.5),end=pulse(7.3)
for (const [id,from,to] of [[guitar,1,11],[drums,0,12]] as const){
    const r=row(id)
    assert.deepEqual(spans(r),[[pulse(from),start,false],[start,end,true],[end,pulse(to),false]])
    assert.ok(r.clips[0].region.complete<=start+1e-9)
    assert.ok(r.clips[1].region.complete<=end+1e-9)
    assert.deepEqual(r.clips.map(c=>c.region.loopOffset),[0,start-pulse(from),end-pulse(from)])
}
const newRow=row(take.trackId!)
assert.equal(newRow.clips[0].id,take.clipId)
assert.ok(newRow.clips[0].region instanceof AudioRegionBoxAdapter)
assert.deepEqual(spans(newRow),[[start,end,false]])
assert.ok(newRow.clips[0].region.complete<=end+1e-9)
assert.equal(newRow.unit.box.volume.getValue(),0)
assert.equal(newRow.unit.box.mute.getValue(),false)
const backup=rows().find(r=>r.clips[0].region instanceof NoteRegionBoxAdapter)!
assert.equal(backup.unit.box.mute.getValue(),true)
assert.deepEqual(spans(backup),[[start,end,false]])
const events=backup.clips[0].region.optCollection.unwrap().events.asArray()
assert.equal(events.length,2)
assert.equal(events[1].complete,end-start)
assert.ok(p.editing.undo())
assert.deepEqual(snapshot(),before)
assert.ok(p.editing.redo())
assert.deepEqual(snapshot(),after)
p.editing.undo()
const layer=await insertProducerMix(service,area,new Blob([file(4.8)]),{valid,trackIds:[]})
assert.deepEqual(snapshot().filter(r=>r.id!==layer.trackId),before)
p.editing.undo()
const midi=insertProducerMidi(p,area,model,'Bass',valid)
assert.deepEqual(spans(row(midi.trackId!)),[[start,end,false]])
assert.equal(row(midi.trackId!).unit.box.mute.getValue(),false)
const withMidi=snapshot()
const part={...midi,start:3.1,end:6.7}
await insertProducerMix(service,part,buffer(3.6),{valid,trackIds:[midi.trackId!,guitar]})
assert.deepEqual(spans(row(midi.trackId!)),[[start,pulse(3.1),false],[pulse(3.1),pulse(6.7),true],[pulse(6.7),end,false]])
assert.equal(row(midi.trackId!).clips[2].region.optCollection.unwrap().events.asArray().length,2)
p.editing.undo()
assert.deepEqual(snapshot(),withMidi)
p.editing.undo()
assert.deepEqual(snapshot(),before)

const box=row(guitar).unit.box
const fx=()=>box.audioEffects.pointerHub.incoming().map(p=>p.box)
const originalVerb=p.editing.modify(()=>p.api.insertEffect(box.audioEffects,EffectFactories.Reverb),true).unwrap()
assert.ok(originalVerb instanceof ReverbDeviceBox)
const wet=originalVerb.wet.getValue()
const steps=[{trackId:guitar,volume:-3,panning:.2,eq:{hz:3200,db:2,q:1.5},
    compressor:{threshold:-18,ratio:3,attack:10,release:100,makeup:2},reverb:{wet:-18,decay:.6}},{trackId:drums,volume:-5}]
assert.throws(()=>applyProducerChannels(p,[...steps,{trackId:voice,mute:true}],options))
assert.throws(()=>applyProducerChannels(p,[...steps,{trackId:bass,solo:true}],options))
assert.throws(()=>applyProducerChannels(p,[...steps,{trackId:bass,eq:{hz:20,db:3}}],options))
assert.throws(()=>applyProducerChannels(p,steps,{valid:()=>false}))
assert.deepEqual(snapshot(),before)
applyProducerChannels(p,steps,options)
assert.equal(fx().length,4)
assert.equal(originalVerb.wet.getValue(),wet)
assert.equal(fx().find(d=>d instanceof CompressorDeviceBox)?.ratio.getValue(),3)
assert.equal(fx().find(d=>d instanceof RevampDeviceBox)?.midBell.gain.getValue(),2)
assert.equal(row(drums).unit.box.volume.getValue(),-5)
assert.equal(box.volume.getValue(),-3)
applyProducerChannels(p,[{trackId:guitar,reverb:{wet:-10}}],options)
assert.equal(fx().length,4,'revision reuses only producer-owned inserts')
assert.equal(originalVerb.wet.getValue(),wet)
p.editing.undo()
assert.equal(fx().find(d=>d instanceof ReverbDeviceBox&&d!==originalVerb)?.wet.getValue(),-18)
p.editing.undo()
assert.equal(fx().length,1)
assert.deepEqual(snapshot(),before)
// A tempo drop can make the tail's new loop duration shorter than its
// source offset. Reconstruct its native loop at the original musical time.
p.editing.modify(()=>{
    p.timelineBox.tempoTrack.enabled.setValue(true)
    p.timelineBoxAdapter.tempoTrackEvents.unwrap().createEvent({position:0,index:0,value:180,interpolation:Interpolation.None})
    p.timelineBoxAdapter.tempoTrackEvents.unwrap().createEvent({position:18*PPQN.Quarter,index:0,value:60,interpolation:Interpolation.None})
},true)
const variable=snapshot()
const late={trackId:drums,start:4.25,end:8}
const pos=pulse(8.1)
const origin=(r:Row,index:number)=>LoopableRegion.locateLoops(r.clips[index].region,pos,pos+1).next().value!.rawStart
const zero=origin(row(drums),0)
const corrected=await insertProducerMix(service,late,buffer(3.75),{valid,trackIds:[drums]})
assert.deepEqual(spans(row(corrected.trackId!)),[[pulse(4.25),pulse(8),false]])
assert.equal(origin(row(drums),2),zero)
p.editing.undo()
assert.deepEqual(snapshot(),variable)
p.terminate()
console.log('PRODUCER_INSERT_OK')
