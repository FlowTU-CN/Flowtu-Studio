import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {ProjectSkeleton,InstrumentFactories,MetaData}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')
const {Option,Terminable}=await import('@opendaw/lib-std')
const {importMedia}=await import('../src/flowtu/media-import')
const {setWorkAreaPictureEnd,setWorkArea,projectExtent}=await import('../src/flowtu/work-area')
const {installPlaybackEnd}=await import('../src/flowtu/playback-end')
const env={audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},sampleManager:{getOrCreate:()=>({data:Option.None,peaks:Option.None,state:{type:'idle'},subscribe:()=>Terminable.Empty}),register:()=>Terminable.Empty}} as never
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const pulse=(s:number)=>Math.round(p.tempoMap.secondsToPPQN(s))
const {engine}=p
let stops=0,located:number|undefined
Reflect.set(engine,'stop',(reset?:boolean)=>{assert.equal(reset,false);stops++})
Reflect.set(engine,'setPosition',(position:number)=>{located=position})
const set=(observable:unknown,value:number|boolean)=>(observable as {setValue(v:number|boolean):void}).setValue(value)
const report=(seconds:number)=>set(engine.position,pulse(seconds))
const restart=()=>{set(engine.isPlaying,false);set(engine.position,0);located=undefined;set(engine.isPlaying,true)}
const guard=installPlaybackEnd(p)
restart();report(1);assert.equal(stops,0,'empty timeline keeps metronome/recording workflow')
let seconds=5
const service={hasProfile:true,project:p,engine,sampleService:{importFile:async()=>({uuid:crypto.randomUUID(),name:'Tone',duration:seconds,bpm:0})},sampleManager:{getAudioData:async()=>{}}} as never
const audio=await importMedia(service,new File(['audio'],'Short.wav'),{kind:'new'},pulse(2))
setWorkAreaPictureEnd(p,12)
restart();report(7.1);assert.equal(stops,0,'audio ending first must not cut off video')
report(12.1);assert.equal(stops,1);assert.equal(located,pulse(12))
report(12.2);assert.equal(stops,1,'wait for stop acknowledgement without duplicate commands')
seconds=30
await importMedia(service,new File(['audio'],'Library.wav'),{kind:'assets'},0)
assert.equal(projectExtent(p).end,pulse(12),'assets-only source does not extend playback')
seconds=15
const long=await importMedia(service,new File(['audio'],'Long.wav'),{kind:'new'},pulse(3))
restart();report(12.1);assert.equal(stops,1,'video ending first must not cut off later audio')
report(18.1);assert.equal(stops,2);assert.equal(located,pulse(18))
const track=p.rootBoxAdapter.audioUnits.adapters().flatMap(u=>u.tracks.values()).find(t=>t.regions.collection.asArray().some(r=>r.box.label.getValue()==='Long'))!
const region=track.regions.collection.asArray()[0]
p.editing.modify(()=>region.box.duration.setValue(2),true)
setWorkAreaPictureEnd(p,0)
restart();report(7.1);assert.equal(stops,3);assert.equal(located,pulse(7),'trimmed extent is refreshed during edits')
p.editing.undo()
setWorkArea(p,{start:0,end:pulse(2)})
restart();report(3);assert.equal(stops,3,'manual export out is not a playback limit')
report(18.1);assert.equal(stops,4)
setWorkArea(p,{start:0,end:pulse(20)},true)
restart();report(19);assert.equal(stops,4,'an enabled loop continues beyond content end')
p.editing.modify(()=>p.timelineBox.loopArea.enabled.setValue(false),true)
restart();set(engine.isRecording,true);report(25);assert.equal(stops,4,'recording may extend past old content')
set(engine.isRecording,false);set(engine.isCountingIn,true);report(26);assert.equal(stops,4)
set(engine.isCountingIn,false);report(27);assert.equal(stops,5)
p.editing.modify(()=>{const notes=p.api.createInstrument(InstrumentFactories.Vaporisateur,{name:'MIDI'});p.api.createNoteRegion({trackBox:notes.trackBox,position:pulse(20),duration:pulse(4),name:'MIDI ending'});p.api.setBpm(90)},true)
restart();report(24);assert.equal(stops,5,'MIDI and tempo changes extend the real timeline end')
const end=projectExtent(p).end;set(engine.position,end+1);assert.equal(stops,6);assert.equal(located,end)
guard.terminate();restart();set(engine.position,end+2);assert.equal(stops,6,'old project subscriptions are released')
p.terminate()
console.log('PLAYBACK_END_OK')
