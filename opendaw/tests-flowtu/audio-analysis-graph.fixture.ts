import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {ProjectSkeleton,InstrumentFactories,MetaData,NoteRegionBoxAdapter}=await import('@opendaw/studio-adapters')
const {Project,SoundfontStorage}=await import('@opendaw/studio-core')
const {AudioData,Interpolation,TimeBase}=await import('@opendaw/lib-dsp')
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {AudioRegionBoxAdapter}=await import('@opendaw/studio-adapters')
const {SoundfontFileBox}=await import('@opendaw/studio-boxes')
const {configureChordRuler,readChordMarkers,writeChordMarkers}=await import('../src/flowtu/analysis/chord-ruler.js')
const {chordAnalysisWindow}=await import('../src/flowtu/analysis/chord-analysis.js')
const {configureDettato,insertDettatoTracks,noteRegions}=await import('../src/flowtu/analysis/dettato-studio.js')
const {captureConductor,writeConductor}=await import('../src/flowtu/analysis/tempo-calibration-conductor.js')
const {curve}=await import('../src/flowtu/analysis/tempo-calibration-map.js')
const {importAnalysisStems}=await import('../src/flowtu/analysis-stems')
const env={audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},sampleManager:{getOrCreate:()=>({data:Option.None,peaks:Option.None,state:{type:'idle'},subscribe:()=>Terminable.Empty}),register:()=>Terminable.Empty}} as never
Reflect.set(env,'soundfontManager',{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})})
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
configureChordRuler({metadata:MetaData})
writeChordMarkers(p,{start:0,end:2000,chords:[{start:0,end:2000,label:'C'}]})
writeChordMarkers(p,{start:500,end:1500,chords:[{start:500,end:1500,label:'Am'}]})
assert.deepEqual(readChordMarkers(p),[{start:0,end:500,label:'C'},{start:500,end:1500,label:'Am'},{start:1500,end:2000,label:'C'}])
p.editing.undo();assert.equal(readChordMarkers(p).length,1);p.editing.redo()
assert.throws(()=>writeChordMarkers(p,{start:0,end:20,chords:[{start:0,end:21,label:'C'}]}))
const restored=Project.load(env,p.toArrayBuffer());assert.deepEqual(readChordMarkers(restored),readChordMarkers(p));restored.terminate()

const tracks=[{name:'Piano',program:0,isDrum:false,notes:[{pitch:60,start:.25,duration:.5,velocity:90},{pitch:60,start:.5,duration:.1,velocity:100}]}]
const anchor=Math.round(p.tempoMap.secondsToPPQN(5)),duration=Math.round(p.tempoMap.secondsToPPQN(2))
const voices=noteRegions(p.tempoMap,anchor,duration,tracks)
assert.equal(voices[0].notes[0].position,480,'source seconds add the five-second anchor once')
const bank={id:UUID.toString(UUID.generate()),uuid:UUID.generate(),name:'QA piano',active:new Set([0]),presets:[{index:0,bank:0,program:0,name:'Piano'}]}
configureDettato({uuid:UUID,NoteRegion:NoteRegionBoxAdapter,AudioRegion:AudioRegionBoxAdapter,SoundfontFile:SoundfontFileBox,soundfont:InstrumentFactories.Soundfont,bankStore:SoundfontStorage,nameTrack:()=>{}})
const service={hasProfile:true,project:p} as never
const midi=await insertDettatoTracks(service,{name:'QA',anchor,durationTicks:duration,tracks},{notify:false,prepared:{voices,banks:[bank]}})
const region=p.rootBoxAdapter.audioUnits.adapters().flatMap(u=>u.tracks.values()).flatMap(t=>t.regions.collection.asArray()).find(r=>UUID.toString(r.uuid)===midi.regionIds[0])!
assert.equal(region.position,anchor);assert.equal(region.duration,duration)
p.editing.undo();assert.equal(p.rootBoxAdapter.audioUnits.adapters().flatMap(u=>u.tracks.values()).flatMap(t=>t.regions.collection.asArray()).some(r=>UUID.toString(r.uuid)===midi.regionIds[0]),false,'MIDI import must undo in one step');p.editing.redo()

const analysis={beats:[0,.5,1,1.5,2],downbeats:[0,2],meters:[{time:0,numerator:4,denominator:4,beatQuarters:1}],tempos:[{time:0,bpm:120}],bpm:120,confidence:1,warnings:[]}
const plan=curve(p,analysis,0,3840,2,0),before=captureConductor(p)
const snap=p.copy()
try{
 snap.editing.modify(()=>writeConductor(snap,plan,captureConductor(snap),{noInterpolation:Interpolation.None,uuid:UUID}))
 assert.equal(snap.timelineBox.tempoTrack.enabled.getValue(),true)
 assert.equal(p.timelineBox.tempoTrack.enabled.getValue(),before.tempoEnabled,'preview copy leaves live conductor unchanged')
}finally{snap.terminate()}

const imports={hasProfile:true,project:p,sampleService:{importFile:async()=>({uuid:UUID.toString(UUID.generate()),name:'QA stem',duration:2,bpm:0})},sampleManager:{getAudioData:async()=>{}}}
const count=()=>p.rootBoxAdapter.audioUnits.adapters().length
const old=count(),stems=['drums','bass','other','vocals'].map(name=>({name,audio:new ArrayBuffer(44)}))
const ids=await importAnalysisStems(imports as never,p,stems,new AbortController().signal)
assert.equal(ids.length,4);assert.equal(count(),old+4)
const reference=p.rootBoxAdapter.audioUnits.adapters().flatMap(unit=>unit.tracks.values())
 .flatMap(track=>track.regions.collection.asArray()).find(region=>UUID.toString(region.uuid)===ids[0])!
const midpoint=Math.round(p.tempoMap.secondsToPPQN(1)), finish=Math.round(reference.complete)
const firstScene=chordAnalysisWindow({region:reference},{start:0,end:midpoint})!
const nextScene=chordAnalysisWindow({region:reference},{start:midpoint,end:finish+100})!
assert.deepEqual(firstScene,{regions:[reference],start:0,end:midpoint})
assert.deepEqual(nextScene,{regions:[reference],start:midpoint,end:finish})
assert.equal(chordAnalysisWindow({region:reference},{start:finish+1,end:finish+100}),undefined)
writeChordMarkers(p,{start:firstScene.start,end:firstScene.end,chords:[{start:0,end:midpoint,label:'F'}]})
writeChordMarkers(p,{start:nextScene.start,end:nextScene.end,chords:[{start:midpoint,end:finish,label:'G'}]})
assert.deepEqual(readChordMarkers(p).slice(0,2),[{start:0,end:midpoint,label:'F'},{start:midpoint,end:finish,label:'G'}])
p.editing.undo();p.editing.undo()
p.editing.undo();assert.equal(count(),old);p.editing.redo();assert.equal(count(),old+4)
const old2=count();let n=0
imports.sampleService.importFile=async()=>{if(++n===2)throw Error('decode failed');return {uuid:UUID.toString(UUID.generate()),name:'QA',duration:2,bpm:0}}
await assert.rejects(importAnalysisStems(imports as never,p,stems,new AbortController().signal),/decode failed/)
assert.equal(count(),old2,'a partial preparation must not create partial tracks')
await assert.rejects(importAnalysisStems(imports as never,p,stems,new AbortController().signal,()=>false),/context/)
assert.equal(count(),old2)
p.terminate()
console.log('AUDIO_ANALYSIS_GRAPH_OK')
