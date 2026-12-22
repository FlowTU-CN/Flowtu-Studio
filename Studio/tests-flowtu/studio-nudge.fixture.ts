import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {PPQN,Interpolation}=await import('@opendaw/lib-dsp')
const {ProjectSkeleton,InstrumentFactories,AudioRegionBoxAdapter}=await import('@opendaw/studio-adapters')
const {AudioFileBox}=await import('@opendaw/studio-boxes')
const {Project,AudioContentFactory}=await import('@opendaw/studio-core')
const {nudgeAudioClip,nudgeSeconds}=await import('../src/flowtu/StudioClipNudge')
const {editAudioClip}=await import('../src/flowtu/StudioClipTools')
const {setTempoPoint}=await import('../src/ui/timeline/tracks/primary/conductor-points')
const {crossfades,cutWithCrossfade,maintainCrossfades}=await import('../src/flowtu/crossfades')
const {displayTrack}=await import('../src/flowtu/playback-lanes')
const {getAudioRange,setTimelineSelection,stepTimelineHistory,followSelectedClips}=await import('../src/flowtu/timeline-selection')

const arrow={key:'ArrowRight',altKey:false,metaKey:false,ctrlKey:false,shiftKey:false,defaultPrevented:false,isComposing:false}
assert.equal(nudgeSeconds(arrow),.01)
assert.equal(nudgeSeconds({...arrow,key:'ArrowLeft',shiftKey:true}),-.001)
for(const flag of ['ctrlKey','metaKey','altKey','defaultPrevented','isComposing'])
    assert.equal(nudgeSeconds({...arrow,[flag]:true}),undefined)
assert.equal(nudgeSeconds({...arrow,key:'ArrowUp'}),undefined)

const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},subscribe:()=>Terminable.Empty}),
        register:()=>Terminable.Empty}
} as never
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const Q=PPQN.Quarter
const sync=maintainCrossfades(p)
const [a,b,c]=p.editing.modify(()=>{
    p.api.setBpm(120)
    const tape=p.api.createInstrument(InstrumentFactories.Tape,{name:'Nudge'})
    const file=AudioFileBox.create(p.boxGraph,UUID.generate(),box=>box.endInSeconds.setValue(6))
    const audio=AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:tape.trackBox,
        audioFileBox:file,sample:{name:'Test',duration:6,bpm:0} as never,position:0})
    const a=p.boxAdapters.adapterFor(audio,AudioRegionBoxAdapter)
    const b=cutWithCrossfade(p,a,4*Q,true).unwrap()
    const c=cutWithCrossfade(p,b,8*Q,true).unwrap()
    p.regionSelection.select(b)
    return [a,b,c] as const
},true).unwrap()
const main=a.trackBoxAdapter.unwrap()
const state=()=>[b.position,b.complete,getAudioRange(p)?.start,getAudioRange(p)?.end,crossfades(p).length]
const undo=()=>assert.ok(stepTimelineHistory(p,'undo'))
const redo=()=>assert.ok(stepTimelineHistory(p,'redo'))
setTimelineSelection(p,{start:5*Q,end:7*Q},main)
const initial=state()
nudgeAudioClip(p,b,.01,false)
const coarse=state(),distance=Math.round(Q*.02)
assert.deepEqual(coarse,[4*Q+distance,8*Q+distance,5*Q+distance,7*Q+distance,1])
assert.equal(displayTrack(b.trackBoxAdapter.unwrap()),main)
assert.equal(b.fading.out,distance)
assert.equal(c.fading.in,distance)
assert.equal(b.loopOffset,4*Q)
nudgeAudioClip(p,b,.001,false)
const fine=state(),total=distance+Math.round(Q*.002)
assert.deepEqual(fine,[4*Q+total,8*Q+total,5*Q+total,7*Q+total,1])
assert.equal(b.fading.out,total)
assert.equal(c.fading.in,total)
assert.equal(a.position,0)
assert.equal(c.position,8*Q)
undo();assert.deepEqual(state(),coarse)
undo();assert.deepEqual(state(),initial)
redo();assert.deepEqual(state(),coarse)
redo();assert.deepEqual(state(),fine)
nudgeAudioClip(p,b,.01,true)
assert.deepEqual(state(),fine)
assert.ok(Math.abs(b.waveformOffset.getValue()+.01)<1e-6)
assert.equal(c.fading.in,total)
undo();assert.equal(b.waveformOffset.getValue(),0)
// A later manual range deliberately breaks the link to the previous nudge.
setTimelineSelection(p,{start:6*Q,end:7*Q},main)
undo();assert.equal(getAudioRange(p)?.start,6*Q)
undo();assert.equal(getAudioRange(p)?.start,6*Q)
followSelectedClips(p)
assert.equal(nudgeAudioClip(p,a,-.01,false),undefined)
assert.equal(a.position,0)

// Move a recording whose selected part crosses a 120 -> 60 BPM change.
setTempoPoint(p,6*Q,60,Interpolation.None)
setTimelineSelection(p,{start:5*Q,end:6*Q+Q/2},b.trackBoxAdapter.unwrap())
const elapsed=()=>p.tempoMap.intervalToSeconds(b.position,getAudioRange(p)!.end)
const old=elapsed()
nudgeAudioClip(p,b,.01,false)
assert.ok(Math.abs(elapsed()-old)<.0006)
undo();assert.equal(elapsed(),old)
undo()
followSelectedClips(p)
editAudioClip(p,b,'speed',2)
const duration=b.duration
nudgeAudioClip(p,b,-.001,true)
assert.equal(b.duration,duration)
assert.ok(Math.abs(b.waveformOffset.getValue()-.002)<1e-6)
sync.terminate()
p.terminate()
console.log('STUDIO_NUDGE_OK')
