import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {TimeBase}=await import('@opendaw/lib-dsp')
const {ProjectSkeleton,AudioRegionBoxAdapter,MetaData}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')
const {audioGenerationTarget}=await import('../src/flowtu/audio-generation-target')
const {setTimelineSelection,clearAudioRange}=await import('../src/flowtu/timeline-selection')
const {clearScoringSelection}=await import('../src/flowtu/scoring-selection')
const {importMedia}=await import('../src/flowtu/media-import')
const {placeGeneratedAudio,generatedAudioOrigin}=await import('../src/flowtu/generated-audio')
const {takeRegion}=await import('../src/flowtu/scoring-model')
const {projectAssets}=await import('../src/flowtu/scoring-assets')
const env={audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},subscribe:()=>Terminable.Empty}),register:()=>Terminable.Empty},soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}} as never
const project=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const pulse=(seconds:number)=>Math.round(project.tempoMap.secondsToPPQN(seconds))
;(project.engine.position as unknown as {setValue(n:number):void}).setValue(pulse(3))
assert.deepEqual(audioGenerationTarget(project,{ready:false,offset:0,duration:0}),{start:3,end:11,source:'playhead'})
assert.deepEqual(audioGenerationTarget(project,{ready:true,offset:2,duration:30}),{start:3,end:32,source:'playhead'})
setTimelineSelection(project,{start:pulse(10),end:pulse(14)})
assert.deepEqual(audioGenerationTarget(project,{ready:true,offset:0,duration:30},{start:0,end:9}),{start:10,end:14,source:'selection'})
clearAudioRange(project)
assert.deepEqual(audioGenerationTarget(project,{ready:true,offset:0,duration:30},{start:0,end:9}),{start:0,end:9,source:'cue'})
clearScoringSelection(project)
assert.equal(audioGenerationTarget(project,{ready:false,offset:0,duration:0},{start:0,end:9}).source,'playhead')
let sampleSeconds=12,downloads=0
const service={hasProfile:true,project,engine:{position:{getValue:()=>0}},sampleService:{importFile:async()=>({uuid:UUID.toString(UUID.generate()),name:'Source',duration:sampleSeconds,bpm:0})},sampleManager:{getAudioData:async()=>{}}} as never
const original=await importMedia(service,new File(['audio'],'Original.wav'),{kind:'new'},pulse(10))
project.regionSelection.select(takeRegion(project,original)!)
assert.deepEqual(audioGenerationTarget(project,{ready:false,offset:0,duration:0}),{start:10,end:22,source:'selection'})
const originalRegion=takeRegion(project,original)!, originalDuration=originalRegion.duration
const nativeFetch=globalThis.fetch
try {
    globalThis.fetch=async()=>{downloads++;return new Response(new Blob(['audio'],{type:'audio/wav'}))}
    const song={songKey:'generated',title:'Generated piano',playUrl:'/api/e/me/songs/generated/audio'}
    const placement={generationKey:'generation-1',start:10,end:14}
    const [id,duplicate]=await Promise.all([placeGeneratedAudio(service,song,placement),placeGeneratedAudio(service,song,placement)])
    assert.equal(id,duplicate);assert.equal(downloads,1)
    const region=takeRegion(project,id)!
    assert.ok(region instanceof AudioRegionBoxAdapter)
    assert.equal(project.tempoMap.ppqnToSeconds(region.position),10)
    assert.equal(project.tempoMap.ppqnToSeconds(region.complete),14)
    assert.equal(region.box.timeBase.getValue(),TimeBase.Seconds)
    assert.equal(region.box.duration.getValue(),4)
    assert.equal(region.box.loopDuration.getValue(),12)
    assert.notEqual(region.trackBoxAdapter.unwrap(),originalRegion.trackBoxAdapter.unwrap())
    assert.equal(originalRegion.duration,originalDuration)
    const source=projectAssets(project).find(a=>a.stored&&a.name==='Generated piano')!
    assert.equal(source.seconds,12)
    project.editing.undo()
    assert.equal(takeRegion(project,id),undefined)
    assert.ok(takeRegion(project,source.id))
    project.editing.redo()
    assert.equal(await placeGeneratedAudio(service,song,placement),id)
    assert.equal(downloads,1)
    const restored=Project.load(env,project.toArrayBuffer() as ArrayBuffer)
    Reflect.set(service,'project',restored)
    assert.equal(await placeGeneratedAudio(service,song,placement),id)
    assert.equal(downloads,1)
    assert.equal((MetaData.read(takeRegion(restored,id)!.box,generatedAudioOrigin) as {generationKey:string}).generationKey,'generation-1')
    Reflect.set(service,'project',project)
    sampleSeconds=.5
    const short=await placeGeneratedAudio(service,{...song,songKey:'short'}, {generationKey:'generation-2',start:30,end:38})
    assert.equal(project.tempoMap.ppqnToSeconds(takeRegion(project,short)!.complete),30.5)
    const before=downloads
    await assert.rejects(placeGeneratedAudio(service,song,{generationKey:'bad',start:4,end:4}),/valid generation range/)
    assert.equal(downloads,before)
    globalThis.fetch=async()=>{Reflect.set(service,'project',restored);return new Response(new Blob(['audio'],{type:'audio/wav'}))}
    const count=projectAssets(restored).length
    await assert.rejects(placeGeneratedAudio(service,{...song,songKey:'changed'}, {generationKey:'changed',start:20,end:24}),/open project changed/)
    assert.equal(projectAssets(restored).length,count)
    restored.terminate()
} finally {globalThis.fetch=nativeFetch;Reflect.set(service,'project',project);project.terminate()}
console.log('AUDIO_GENERATION_OK')
