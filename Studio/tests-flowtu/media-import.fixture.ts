import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID} = await import('@opendaw/lib-std')
const {PPQN} = await import('@opendaw/lib-dsp')
const {MetaData,ProjectSkeleton,NoteRegionBoxAdapter,AudioRegionBoxAdapter} = await import('@opendaw/studio-adapters')
const {Project} = await import('@opendaw/studio-core')
const {importMedia,importTargets,mediaKind,assetOnlyUnitOrigin} = await import('../src/flowtu/media-import')
const {takeRegion,deleteScoringRegion} = await import('../src/flowtu/scoring-model')
const {projectAssets,deleteProjectAsset,placeAssetParts} = await import('../src/flowtu/scoring-assets')
const {saveDeckVersion} = await import('../src/flowtu/flowdeck-model')
const env={audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},audioWorklets:undefined,sampleManager:{getOrCreate:(uuid:unknown)=>({get data(){return Option.None},get peaks(){return Option.None},get uuid(){return uuid},get state(){return {type:'idle'}},invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},soundfontManager:{getOrCreate:()=>({soundfont:Option.None, subscribe:()=>Terminable.Empty})},sampleService:undefined,soundfontService:undefined} as never

const project = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const sample = {name:'Test tone',uuid:UUID.toString(UUID.generate()),duration:.5,bpm:0}
const service = {hasProfile:true, project,engine:{position:{getValue:()=>0}},sampleService:{importFile: async()=>sample},sampleManager:{getAudioData:async()=>{}}} as never
function midiFile(tracks:number[][],division=96){
    const h=[77,84,104,100,0,0,0,6,0,tracks.length>1?1:0,0,tracks.length,division>>8,division&255]
    for(const events of tracks){const t=[...events,0,255,47,0];h.push(77,84,114,107,0,0,0,t.length,...t)}
    return new File([new Uint8Array(h)],'Session.mid')
}
const track1=[0,144,60,100,96,144,60,0], track2=[48,145,64,55,96,129,64,0]
const song=midiFile([track1,track2]), audio=new File(['mock-decoded-PCM'],'Tone.wav')
assert.equal(mediaKind(song),'midi');assert.equal(mediaKind(audio),'audio');assert.equal(mediaKind(new File([],'movie.mp4',{type:'video/mp4'})),undefined)
await assert.rejects(importMedia(service,midiFile([[]]),{kind:'new'}),/no playable notes/)
await assert.rejects(importMedia(service,midiFile([track1],0xe728),{kind:'new'}),/SMPTE/)
assert.deepEqual(importTargets(project,'midi'),[])
const stored=await importMedia(service,song,{kind:'assets'})
assert.deepEqual(importTargets(project,'midi'),[])
const source=takeRegion(project,stored);assert.ok(source instanceof NoteRegionBoxAdapter)
const storage=source.trackBoxAdapter.unwrap()
assert.equal(storage.enabled.getValue(),false)
assert.equal(MetaData.read(storage.audioUnit, assetOnlyUnitOrigin),true)
assert.deepEqual(project.regionSelection.selected(),[])
assert.deepEqual(projectAssets(project).map(a=>[a.id,a.stored]),[[stored,true]])
const Q=PPQN.Quarter
assert.deepEqual(source.optCollection.unwrap().events.asArray().map(n=>[n.box.pitch.getValue(),n.position,n.duration]),[[60,0,Q],[64,Q/2,Q]])
assert.equal(source.duration,Q*1.5)
const version=saveDeckVersion(project,stored,{kind:'midi',transpose:2,velocity:90})
assert.ok(takeRegion(project,version))
const active=await importMedia(service,song,{kind:'new'},Q*8)
const options=importTargets(project,'midi');assert.equal(options.length,1)
assert.equal(takeRegion(project,active)!.position,Q*8)
assert.equal(UUID.toString(project.regionSelection.selected()[0].uuid),active)
const dest={kind:'existing',trackId:options[0].id} as const
const early=await importMedia(service,song,dest,Q);assert.equal(takeRegion(project,early)!.position,Q)
const collision=await importMedia(service,song,dest,Q*8);assert.equal(takeRegion(project,collision)!.position,Q*9.5)
const end=await importMedia(service,song,dest);assert.equal(takeRegion(project,end)!.position,Q*11)
project.editing.undo();assert.equal(takeRegion(project,end),undefined);project.editing.redo();assert.ok(takeRegion(project,end))
await assert.rejects(importMedia(service,audio,dest),/destination track/)
const audioAsset=await importMedia(service,audio,{kind:'assets'})
const wave=takeRegion(project,audioAsset);assert.ok(wave instanceof AudioRegionBoxAdapter)
assert.equal(wave.trackBoxAdapter.unwrap().enabled.getValue(),false)
assert.equal(importTargets(project,'audio').length,0)
const waveId=await importMedia(service,audio,{kind:'new',songKey:'Em'},Q*2)
assert.equal(MetaData.read(project.rootBox,'flowtu:workbench:key'),'Em')
project.editing.undo()
assert.ok(!MetaData.read(project.rootBox,'flowtu:workbench:key'))
project.editing.redo()
assert.equal(MetaData.read(project.rootBox,'flowtu:workbench:key'),'Em')
const audioTrack=importTargets(project,'audio')[0]
const {liteTracks}=await import('../src/flowtu/lite-track-edit')
assert.equal(takeRegion(project,waveId)!.position,Q*2)
const comparison=await importMedia(service,audio,{kind:'new',below:audioTrack.id,muted:true,trimDb:-7.4},Q*2)
const comp=liteTracks(project).find(row=>row.clips.some(c=>c.id===comparison))!
assert.equal(comp.unit.box.mute.getValue(),true)
assert.ok(Math.abs(comp.unit.box.volume.getValue()+7.4)<.01)
assert.equal(liteTracks(project).find(r=>r.id===audioTrack.id)!.unit.box.mute.getValue(),false)
project.editing.undo()
assert.equal(takeRegion(project,comparison),undefined)
assert.ok(takeRegion(project,waveId))
const {mixSnapshot,prepareMix}=await import('../src/flowtu/StudioMixPlan')
const initial=mixSnapshot(project,audioTrack.id)
assert.equal(initial.length,2)
const mix=prepareMix(project,initial,[{track:1,field:'volume',value:-2},{track:2,field:'panning',value:0.15}])
mix.apply()
assert.equal(mixSnapshot(project)[0].wire.volume,-2)
assert.equal(mixSnapshot(project)[1].wire.panning,.15)
assert.throws(()=>mix.apply(),/变化/)
project.editing.undo()
assert.deepEqual(mixSnapshot(project,audioTrack.id).map(m=>m.wire),initial.map(m=>m.wire))
const moreAudio=await importMedia(service,audio,{kind:'existing',trackId:audioTrack.id},Q*2)
assert.equal(takeRegion(project,moreAudio)!.position,Math.ceil(takeRegion(project,waveId)!.complete))
const reopened=Project.load(env,project.toArrayBuffer() as ArrayBuffer)
assert.deepEqual(projectAssets(reopened).map(a=>[a.id,a.stored]).sort(),projectAssets(project).map(a=>[a.id,a.stored]).sort())
// Deleting the channel keeps every clip, including multiple regions backed by the same sample.
const {deleteTracksWithMedia} = await import('../src/flowtu/track-delete')
deleteTracksWithMedia(reopened,[takeRegion(reopened,waveId)!.trackBoxAdapter.unwrap()])
const restoredMedia=Project.load(env,reopened.toArrayBuffer() as ArrayBuffer)
for(const id of [waveId,moreAudio]) {
    const retained=takeRegion(restoredMedia,id)
    assert.ok(retained instanceof AudioRegionBoxAdapter)
    assert.equal(retained.trackBoxAdapter.unwrap().enabled.getValue(),false)
    assert.equal(UUID.toString(retained.box.file.targetAddress.unwrap().uuid),sample.uuid)
}
assert.deepEqual(importTargets(restoredMedia,'audio'),[])
assert.ok(deleteProjectAsset(restoredMedia,waveId))
assert.equal(takeRegion(restoredMedia,waveId),undefined)
assert.ok(takeRegion(restoredMedia,moreAudio))
assert.ok(takeRegion(restoredMedia,audioAsset))
restoredMedia.editing.undo()
assert.ok(takeRegion(restoredMedia,waveId))
// Erasing a timeline-only clip keeps its media. Erasing its new placement reuses that entry.
const scene=Project.load(env,project.toArrayBuffer() as ArrayBuffer)
const original=takeRegion(scene,waveId)!
const destination=original.trackBoxAdapter.unwrap()
const beforeDelete=new Set(projectAssets(scene).map(item=>item.id))
scene.editing.modify(()=>deleteScoringRegion(scene,original),true)
const saved=projectAssets(scene).find(item=>!beforeDelete.has(item.id))
assert.ok(saved?.stored)
assert.equal(takeRegion(scene,waveId),undefined)
const count=projectAssets(scene).length
assert.equal(placeAssetParts(scene,[saved.id],destination,0),true)
const placement=scene.regionSelection.selected()[0]
scene.editing.modify(()=>deleteScoringRegion(scene,placement),true)
assert.equal(projectAssets(scene).length,count)
assert.ok(takeRegion(scene,saved.id))
scene.editing.undo()
assert.ok(takeRegion(scene,UUID.toString(placement.uuid)))
// A previously imported MIDI keeps its unit, clips, timings, routing and effects across sound changes.
const {midiTrackName,setMidiTrackName} = await import('../src/flowtu/track-name')
const {setUnitTone, setUnitDx7Voice, setUnitSoundfont} = await import('../src/flowtu/track-sound')
const {Dx7Sysex, TubularPreset} = await import('@opendaw/studio-adapters')
const {TubularDeviceBox, SoundfontDeviceBox} = await import('@opendaw/studio-boxes')
const {EffectFactories} = await import('@opendaw/studio-core')
const importedTrack = takeRegion(project,active)!.trackBoxAdapter.unwrap()
const unit = importedTrack.audioUnit
assert.equal(midiTrackName(unit), 'Session')
project.editing.modify(() => setMidiTrackName(unit,'Opening motif'), true)
const unchanged = () => ({
    clips: importedTrack.regions.collection.asArray().map(r => [UUID.toString(r.uuid), r.position, r.duration,
        (r as InstanceType<typeof NoteRegionBoxAdapter>).optCollection.unwrap().events.asArray().map(n => [n.position,n.duration,n.box.pitch.getValue()])]),
    trackName: midiTrackName(unit), output: unit.output.targetAddress.unwrap().toString(), fader: unit.volume.getValue(),
    effects: unit.audioEffects.pointerHub.incoming().map(p => UUID.toString(p.box.address.uuid)),
    units: project.rootBoxAdapter.audioUnits.adapters().map(u => UUID.toString(u.uuid))
})
project.editing.modify(() => {project.api.insertEffect(unit.audioEffects, EffectFactories.Reverb); unit.volume.setValue(-8)}, true)
const snapshot = unchanged(), originalSound = unit.input.pointerHub.incoming()[0].box
project.editing.modify(() => setUnitTone(project, unit, 'keys'), true)
const tubular = unit.input.pointerHub.incoming()[0].box
assert.ok(tubular instanceof TubularDeviceBox)
const electricPiano = TubularPreset.read(tubular)
assert.deepEqual(unchanged(),snapshot)
const fixturePath = resolve(existsSync('public/tubular/cartridges/Tubular_Classics.syx') ? '.' : 'opendaw', 'public/tubular/cartridges/Tubular_Classics.syx')
const voices = Dx7Sysex.decode(readFileSync(fixturePath))
const voice = voices.find(v => v.name === 'Rhodes')!
project.editing.modify(() => setUnitDx7Voice(project, unit, voice), true)
assert.deepEqual(TubularPreset.read(tubular),voice.data)
assert.deepEqual(unchanged(),snapshot)
const font = {uuid:UUID.toString(UUID.generate()),name:'Local Piano',size:42,origin:'import',url:'unknown',license:'test'} as const
project.editing.modify(() => setUnitSoundfont(project,unit,font), true)
const sampler = unit.input.pointerHub.incoming()[0].box
assert.ok(sampler instanceof SoundfontDeviceBox)
assert.equal(UUID.toString(sampler.file.targetAddress.unwrap().uuid), font.uuid)
assert.deepEqual(unchanged(),snapshot)
project.editing.undo()
assert.deepEqual(TubularPreset.read(unit.input.pointerHub.incoming()[0].box as InstanceType<typeof TubularDeviceBox>),voice.data)
project.editing.undo()
assert.equal((unit.input.pointerHub.incoming()[0].box as InstanceType<typeof TubularDeviceBox>).label.getValue(), 'Electric Piano')
project.editing.undo()
assert.ok(UUID.equals(unit.input.pointerHub.incoming()[0].box.address.uuid, originalSound.address.uuid))
assert.deepEqual(unchanged(),snapshot)
project.editing.redo()
project.editing.redo()
project.editing.redo()
assert.equal(UUID.toString((unit.input.pointerHub.incoming()[0].box as InstanceType<typeof SoundfontDeviceBox>).file.targetAddress.unwrap().uuid),font.uuid)
project.editing.undo()
project.editing.modify(() => setUnitTone(project, unit, 'keys'), true)
assert.deepEqual(TubularPreset.read(unit.input.pointerHub.incoming()[0].box as InstanceType<typeof TubularDeviceBox>),electricPiano)
assert.deepEqual(unchanged(),snapshot)
// A stem batch is decoded before any placements are committed. All results
// start at the same musical position and survive undo/redo and project reload.
{
    const {importStemGroup}=await import('../src/flowtu/media-import')
    const session=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const stems=['Drums','Bass'].map(name=>new File(['mock-decoded-PCM'],name+'.wav'))
    const context={hasProfile:true,project:session,
        sampleService:{importFile:async({name}:{name:string})=>({...sample,name,uuid:UUID.toString(UUID.generate()),duration:name==='Invalid'?0:3})},
        sampleManager:{getAudioData:async()=>{}}}
    const svc=context as never
    await assert.rejects(importStemGroup(svc,[stems[0],new File(['bad'],'Invalid.wav')],5),/playable duration/)
    assert.equal(liteTracks(session).length,0)
    // The active area may change while decoded samples are loading. No stale tracks are committed.
    let valid=true
    const inserting=importMedia(svc,stems[0],{kind:'new',valid:()=>valid},4*Q)
    const splitting=importStemGroup(svc,stems,5,undefined,[],()=>valid)
    valid=false
    await Promise.all([assert.rejects(inserting,/选区/),assert.rejects(splitting,/选区/)])
    assert.equal(liteTracks(session).length,0)
    const ids=await importStemGroup(svc,stems,5,undefined,['lyria-instrument','mureka-instrument'])
    // Finished background audio keeps its submission time. A later focus
    // change must survive decoding, one-step adoption and undo.
    const focus=session.regionSelection.selected()[0]
    let moved=false
    const adding=importMedia(svc,stems[0],{kind:'new',valid:()=>true,preserveSelection:()=>moved},Q*7)
    moved=true
    const lateId=await adding
    assert.equal(takeRegion(session,lateId)?.position,Q*7)
    assert.equal(session.regionSelection.selected()[0],focus)
    session.editing.undo()
    assert.equal(liteTracks(session).length,2)
    assert.equal(session.regionSelection.selected()[0],focus)
    const {timelineSources}=await import('../src/flowtu/StudioSource')
    const sources=timelineSources()
    assert.equal(ids.length,2)
    for(const [i,id] of ids.entries()){
        sources.placed(session,id,{version:'branch-'+i,history:'signed',duration:3,trim:false,target:3})
        const lane=liteTracks(session).find(r=>r.clips.some(c=>c.id===id))!
        const pos={trackId:lane.id,clipId:id,start:5.5,end:6.5}
        const exact=sources.selected(session,pos)!
        assert.equal(exact.version,undefined)
        assert.equal(exact.position,5.5)
        assert.equal(exact.duration,1)
        assert.equal(exact.audioOrigin,i?'mureka-instrument':'lyria-instrument')
        const signed=sources.selected(session,{...pos,clipId:undefined},true)!
        assert.equal(signed.version,'branch-'+i)
        assert.ok(Math.abs(signed.cutAt!-.5)<.001)
        assert.equal(sources.selected(session,{...pos,clipId:ids[1-i]},true),undefined)
        assert.equal(sources.selected(session,{...pos,start:11,end:12},true),undefined)
        const selection=sources.find(session,pos)!
        assert.equal(selection.version,'branch-'+i)
        assert.equal(sources.find(session,{...pos,clipId:undefined})?.version,'branch-'+i)
        assert.ok(Math.abs(selection.window!.offset-.5)<.001)
        assert.equal(selection.window!.length,1)
        sources.forget(id)
        assert.equal(sources.find(session,pos)?.version,undefined)
        assert.equal(sources.selected(session,pos,true)?.version,undefined)
        assert.equal(sources.selected(session,pos,true)?.audioOrigin,exact.audioOrigin)
        // A signature for an already cropped take uses the original model clock,
        // while inspiration and expired handles must render only this one second.
        const cropped={version:'full-'+i,history:'signed' as const,duration:60,trim:true,target:3,offset:21}
        sources.placed(session,id,cropped)
        assert.ok(Math.abs(sources.selected(session,pos,true)!.cutAt!-21.5)<.001)
        assert.deepEqual(sources.selected(session,pos),exact)
        sources.expire(cropped.version)
        assert.deepEqual(sources.selected(session,pos,true),exact)
        sources.placed(session,id,{...cropped,created:Date.now()-3600000})
        assert.equal(sources.selected(session,pos,true)?.version,cropped.version)
        sources.placed(session,id,{...cropped,created:Date.now()-8*3600000})
        assert.deepEqual(sources.selected(session,pos,true),exact)
        assert.equal(sources.find(session,pos)?.version,undefined)
        assert.equal(sources.selected(session,{...pos,placement:'footer'},true),undefined)
        let store=''
        const tab={setItem:(_key:string,v:string)=>{store=v},getItem:()=>store}
        const version=crypto.randomUUID()
        timelineSources(tab).placed(session,id,{...cropped,version,part:'Private user-entered part name'})
        assert.ok(!store.includes('Private'))
        const restored=timelineSources(tab)
        assert.equal(restored.selected(session,pos,true)?.version,version)
        assert.equal(restored.find(session,{...pos,clipId:undefined})?.window?.offset,21.5)
        restored.expire(version)
        assert.equal(timelineSources(tab).selected(session,pos,true)?.version,undefined)
    }
    const verify=(project:typeof session)=>{
        const lanes=liteTracks(project)
        assert.equal(lanes.length,2)
        assert.deepEqual(lanes.map(lane=>lane.clips.length),[1,1])
        assert.ok(lanes.every(lane=>Math.abs(lane.clips[0].start-5)<.001))
        assert.equal(new Set(lanes.map(lane=>lane.id)).size,2)
        const reloaded=timelineSources()
        for(const [i,clipId] of ids.entries()){
            const source=reloaded.selected(project,{clipId,start:5.5,end:6.5},true)!
            assert.equal(source.version,undefined)
            assert.equal(source.audioOrigin,i?'mureka-instrument':'lyria-instrument')
        }
    }
    verify(session)
    session.editing.undo()
    assert.equal(liteTracks(session).length,0)
    session.editing.redo()
    verify(session)
    const reload=Project.load(env,session.toArrayBuffer() as ArrayBuffer)
    verify(reload)
    reload.terminate()
    // A corrected vocal, its signed parent and the editable piano guide are
    // committed together only after both files decode and the target is current.
    session.editing.undo()
    const {studioMelody}=await import('../src/flowtu/StudioMidi')
    const {bindHumTarget,humTarget}=await import('../src/flowtu/HumTarget')
    const {installLyriaAssets}=await import('../src/flowtu/lyria-portable')
    const {readLink}=await import('../src/flowtu/lyria-project')
    const version='p1-'+UUID.toString(UUID.generate())
    const assets=new Map([[version,new Blob(['signed'])]])
    installLyriaAssets(session,assets)
    const guide=studioMelody(session,{start:5,end:8},[60,63,65,67].map((pitch,i)=>({
        pitch,velocity:.85,from:i*.6,until:i*.6+.5
    })),'hum')
    let companion=0
    const insertPair=()=>importStemGroup(svc,stems,5,undefined,['lyria-voice','lyria-voice'],()=>valid,
        ['主唱修正版 · 2','哼唱成歌 · 1'],[undefined,{version,placedLength:3,placedOffset:0,duration:3}],{
            songKey:'Fm',companion:()=>{
                companion++
                const midi=guide.write(session,true)
                bindHumTarget(session,version,midi.selection.clipId!,0)
            }
        })
    await assert.rejects(insertPair(),/选区/)
    assert.equal(companion,0)
    assert.equal(liteTracks(session).length,0)
    valid=true
    const [fixedId,parentId]=await insertPair()
    const verifyPair=(project:typeof session)=>{
        const tracks=liteTracks(project)
        assert.equal(tracks.length,3)
        assert.equal(MetaData.read(project.rootBox,'flowtu:workbench:key'),'Fm')
        for(const id of [fixedId,parentId]){
            const row=tracks.find(track=>track.clips.some(c=>c.id===id))!
            const clip=row.clips[0]
            assert.equal(clip.start,5)
            assert.equal(row.unit.box.mute.getValue(),id===parentId)
            assert.ok(clip.region instanceof AudioRegionBoxAdapter)
            const link=readLink(clip.region.optFile.unwrap().box)
            assert.equal(link?.version,id===parentId?version:undefined)
            const target=humTarget(project,{trackId:row.id,clipId:id,start:5,end:8})
            assert.equal(target?.version,id===parentId?version:undefined)
        }
    }
    verifyPair(session)
    session.editing.undo()
    assert.equal(liteTracks(session).length,0)
    session.editing.redo()
    verifyPair(session)
    assert.equal(companion,1)
    const savedPair=Project.load(env,session.toArrayBuffer() as ArrayBuffer)
    installLyriaAssets(savedPair,assets)
    verifyPair(savedPair)
    savedPair.terminate()
    session.terminate()
}
// Generated parts must retain their hidden tail and the full signed source clock,
// including picks from the middle of a reference and re-adoption from history.
{
    const {trimLiteClip,liteTrimBoundary}=await import('../src/flowtu/lite-track-edit')
    const {timelineSources}=await import('../src/flowtu/StudioSource')
    const {projectLink,readLink}=await import('../src/flowtu/lyria-project')
    const {selectedTake,takeMedia}=await import('../src/flowtu/StudioRedraw')
    const {planPlacement,actualWindow}=await import('../src/flowtu/lyria-actions')
    for(const [kind,offset] of [['stem',3.25],['add-part',0],['add-part',1.5]] as const){
        const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
        const duration=8.450375 // a fractional timeline tick at the end of a 48 kHz recording
        const version=(kind==='stem'?'p1-':'')+UUID.toString(UUID.generate())
        const area={start:2,end:4}
        const plan=planPlacement({kind,start:0,duration:10},area,{duration:6,cutAt:offset,range:area})
        const file=new File(['complete original recording'],'Layer.wav')
        const take={layer:true,file,version,history:'signed' as const,duration,start:plan.begin,...actualWindow(plan,duration)}
        const {stored,sourceWindow}=takeMedia(take,false)
        assert.equal(stored.file,file)
        assert.equal(stored.trim,false)
        assert.equal(take.trim,true)
        assert.deepEqual(sourceWindow,{offset,length:2})
        assert.equal(takeMedia(take,true).sourceWindow,undefined)
        assert.deepEqual(takeMedia({...take,layer:false},false).sourceWindow,{offset,length:2})
        assert.equal(takeMedia({...take,layer:false,version:undefined},false).sourceWindow,undefined)
        const shorter=selectedTake(take,{start:1,end:1.75})
        assert.deepEqual(takeMedia(shorter,false).sourceWindow,{offset,length:.75})
        const service={hasProfile:true,project:p,
            sampleService:{importFile:async({arrayBuffer,bpm}:{arrayBuffer:ArrayBuffer,bpm:number})=>{
                assert.equal(new TextDecoder().decode(arrayBuffer),'complete original recording')
                assert.equal(bpm,0)
                return {...sample,uuid:UUID.toString(UUID.generate()),duration}
            }},sampleManager:{getAudioData:async()=>{}}} as never
        await assert.rejects(importMedia(service,file,{kind:'new',sourceWindow:{offset:duration-.5,length:1}},4*Q),/未覆盖/)
        assert.equal(liteTracks(p).length,0)
        const id=await importMedia(service,stored.file,{kind:'new',sourceWindow,lyriaLink:projectLink(stored),
            audioOrigin:'lyria-instrument',muted:kind==='add-part'},4*Q)
        const sources=timelineSources()
        sources.placed(p,id,stored,sourceWindow?.offset)
        const verify=(project:typeof p,length:number)=>{
            const row=liteTracks(project)[0]
            const {region,start,end}=row.clips[0]
            assert.ok(region instanceof AudioRegionBoxAdapter&&region.isPlayModeNoStretch)
            assert.equal(row.unit.box.mute.getValue(),kind==='add-part')
            assert.equal(start,2)
            assert.ok(Math.abs(end-start-length)<1e-6)
            assert.equal(region.waveformOffset.getValue(),offset)
            assert.equal(region.loopOffset,0)
            assert.ok(Math.abs(region.box.loopDuration.getValue()-(duration-offset))<1e-6)
            assert.ok(region.box.duration.getValue()<=region.box.loopDuration.getValue())
            const sample=region.optFile.unwrap()
            assert.ok(Math.abs(sample.endInSeconds-duration)<1e-6)
            if(kind==='stem'){
                const link=readLink(sample.box)
                assert.equal(link?.placedLength,duration)
                assert.equal(link?.placedOffset,0)
            }
            const selection={start,end,trackId:row.id,clipId:id}
            const handles=kind==='stem'?timelineSources():sources
            const signed=handles.selected(project,selection,true)
            assert.equal(signed?.version,version)
            assert.equal(signed?.cutAt,offset)
            assert.equal(signed?.duration,duration)
            assert.equal(handles.find(project,{...selection,start:start+.5})?.window?.offset,offset+.5)
            return region
        }
        const region=verify(p,2)
        assert.ok(region.fading.out>0)
        assert.equal(region.fading.in>0,offset>0)
        if(offset>0){
            assert.equal(liteTrimBoundary(region,'trim-start',-Q,p),Math.max(0,(2-offset)*2*Q))
            trimLiteClip(p,region,'trim-start',3*Q)
            const row=liteTracks(p)[0]
            assert.equal(region.waveformOffset.getValue(),offset-.5)
            assert.equal(region.loopOffset,0)
            assert.equal(row.clips[0].end,4)
            const reopened=sources.selected(p,{start:1.5,end:4,trackId:row.id,clipId:id},true)
            assert.equal(reopened?.version,version)
            assert.equal(reopened?.cutAt,offset-.5)
            p.editing.undo()
            verify(p,2)
        }
        trimLiteClip(p,region,'trim-end',10*Q)
        verify(p,3)
        trimLiteClip(p,region,'trim-end',liteTrimBoundary(region,'trim-end',100*Q))
        verify(p,duration-offset)
        p.editing.undo()
        verify(p,3)
        p.editing.redo()
        verify(p,duration-offset)
        const reload=Project.load(env,p.toArrayBuffer() as ArrayBuffer)
        verify(reload,duration-offset)
        reload.terminate()
        p.editing.undo()
        trimLiteClip(p,region,'trim-start',5*Q)
        trimLiteClip(p,region,'trim-end',100*Q)
        assert.ok(Math.abs(p.tempoMap.ppqnToSeconds(region.complete)-(2+duration-offset))<1e-6)
        const cropped=liteTracks(p)[0]
        const {start,end}=cropped.clips[0]
        assert.equal(sources.selected(p,{start,end,trackId:cropped.id,clipId:id},true)?.cutAt,offset+.5)
        p.terminate()
    }
}
// A selection can span multiple native cuts without changing the signed song.
// Both Arrange and Replace must still use the same parent and source offset.
{
    const {cutWithCrossfade}=await import('../src/flowtu/crossfades')
    const {timelineSources}=await import('../src/flowtu/StudioSource')
    const {AudioTimeStretchBox,WarpMarkerBox,AudioFileBox}=await import('@opendaw/studio-boxes')
    const {lyriaLinkKey}=await import('../src/flowtu/lyria-project')
    const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const duration=12.75,offset=2.5,version='p1-'+UUID.toString(UUID.generate())
    const service={hasProfile:true,project:p,
        sampleService:{importFile:async()=>({...sample,uuid:UUID.toString(UUID.generate()),duration})},
        sampleManager:{getAudioData:async()=>{}}} as never
    const id=await importMedia(service,audio,{kind:'new',sourceWindow:{offset,length:7.5},
        lyriaLink:{version,duration,placedOffset:0,placedLength:duration},audioOrigin:'lyria-voice'},2*Q)
    const a=takeRegion(p,id)
    assert.ok(a instanceof AudioRegionBoxAdapter)
    const cut=(r:typeof a,at:number)=>p.editing.modify(()=>cutWithCrossfade(p,r,at,true).unwrap(),true).unwrap()
    const b=cut(a,3*Q+39),c=cut(b,9*Q+71)
    const row=liteTracks(p)[0],ids=row.clips.map(c=>c.id)
    const area={start:1.25,end:8,trackId:row.id}
    const sources=timelineSources()
    const verify=(project:typeof p)=>{
        for(const clipId of [undefined,id]){
            const selection={...area,clipId}
            const signed=sources.selected(project,selection,true)!
            assert.equal(signed.version,version)
            assert.equal(signed.history,'signed')
            assert.equal(signed.cutAt,2.75)
            assert.equal(signed.position,-1.5)
            assert.equal(signed.duration,duration)
            assert.equal(sources.selected(project,selection,false)?.version,undefined)
            const redraw=sources.find(project,selection)!
            assert.equal(redraw.version,version)
            assert.deepEqual(redraw.window,{offset:2.75,length:6.75,position:-1.5,duration,parts:ids})
            assert.equal(sources.find(project,selection,true)?.version,undefined)
        }
        const atCut=sources.find(project,{...area,start:row.clips[1].start,end:row.clips[2].start})!
        assert.deepEqual(atCut.window?.parts,[ids[1]])
        assert.equal(atCut.version,version)
    }
    verify(p)
    const reload=Project.load(env,p.toArrayBuffer() as ArrayBuffer)
    verify(reload)
    reload.terminate()
    assert.equal(sources.selected(p,{...area,clipId:'unrelated'},true),undefined)
    const changed=(edit:()=>void)=>{
        p.editing.modify(edit,true)
        assert.equal(sources.selected(p,area,true)?.version,undefined)
        assert.equal(sources.find(p,area)?.version,undefined)
        p.editing.undo()
        verify(p)
    }
    changed(()=>c.position++)
    changed(()=>c.position--)
    changed(()=>{b.loopOffset=0})
    changed(()=>{const original=b.loopOffset;b.loopOffset=c.loopOffset;c.loopOffset=original})
    changed(()=>{b.loopDuration=b.loopOffset+b.duration-1})
    changed(()=>{b.waveformOffset.setValue(offset+.00025)})
    changed(()=>{b.box.mute.setValue(true)})
    changed(()=>{b.gain.setValue(-6)})
    changed(()=>{b.fading.outField.setValue(80)})
    changed(()=>{
        const other=AudioFileBox.create(p.boxGraph,UUID.generate(),box=>box.endInSeconds.setValue(duration))
        MetaData.store(other,{version,duration,placedOffset:0,placedLength:duration},lyriaLinkKey)
        b.box.file.refer(other)
    })
    changed(()=>{
        const stretch=AudioTimeStretchBox.create(p.boxGraph,UUID.generate(),box=>box.playbackRate.setValue(1.2))
        for(const t of [0,3])WarpMarkerBox.create(p.boxGraph,UUID.generate(),marker=>{
            marker.owner.refer(stretch.warpMarkers)
            marker.position.setValue(t*Q*2)
            marker.seconds.setValue(t)
        })
        b.box.playMode.refer(stretch)
    })
    p.terminate()
}
// A calibration print is a new sample, but cuts, edits and saved projects
// must still resolve the original signed audio on its own non-linear clock.
{
    const {AudioFileBox}=await import('@opendaw/studio-boxes')
    const {calibrationSource,originalTime}=await import('../src/flowtu/LyriaCalibration')
    const {collectLyriaAssets,readLink,lyriaLinkKey}=await import('../src/flowtu/lyria-project')
    const {installLyriaAssets}=await import('../src/flowtu/lyria-portable')
    const {timelineSources}=await import('../src/flowtu/StudioSource')
    const {songInfo}=await import('../src/flowtu/SongInfo')
    const {trimLiteClip}=await import('../src/flowtu/lite-track-edit')
    const {cutWithCrossfade}=await import('../src/flowtu/crossfades')
    const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const version='p1-'+UUID.toString(UUID.generate()),asset=new Blob(['signed original'])
    installLyriaAssets(p,new Map([[version,asset]]))
    const original={...sample,uuid:UUID.toString(UUID.generate()),duration:12}
    const print={...sample,uuid:UUID.toString(UUID.generate()),duration:8.5}
    const host={hasProfile:true,project:p,sampleService:{importFile:async()=>original},
        sampleManager:{getAudioData:async()=>{}}} as never
    const info={origin:'studio' as const,prompt:'Acoustic',lyrics:'First line',analysisStyle:'Folk'}
    const link={version,duration:15,placedOffset:2,placedLength:12}
    const id=await importMedia(host,audio,{kind:'new',sourceWindow:{offset:1.5,length:8},
        lyriaLink:link,audioOrigin:'lyria-voice',songInfo:info},4*Q)
    const r=takeRegion(p,id)
    assert.ok(r instanceof AudioRegionBoxAdapter)
    const before=r.optFile.unwrap().box,carry=calibrationSource(p,r)
    assert.ok(carry)
    const clock=[{source:0,target:0},{source:4,target:3.5},{source:8,target:8.5}]
    const expected=[{source:3.5,target:0},{source:7.5,target:3.5},{source:11.5,target:8.5}]
    p.editing.modify(()=>{
        const file=AudioFileBox.create(p.boxGraph,UUID.parse(print.uuid),box=>box.endInSeconds.setValue(print.duration))
        p.trackUserCreatedSample(file.address.uuid)
        carry(file,clock)
        r.box.file.refer(file)
        r.box.waveformOffset.setValue(0)
        r.box.duration.setValue(print.duration)
        r.box.loopDuration.setValue(print.duration)
        r.fading.inField.setValue(0)
        r.fading.outField.setValue(0)
    },true)
    assert.equal(UUID.toString(r.optFile.unwrap().uuid),print.uuid)
    assert.deepEqual(readLink(before),link)
    p.editing.undo()
    assert.equal(UUID.toString(r.optFile.unwrap().uuid),original.uuid)
    assert.equal(r.waveformOffset.getValue(),1.5)
    assert.deepEqual(songInfo(p,id),info)
    p.editing.redo()
    trimLiteClip(p,r,'trim-start',5*Q)
    trimLiteClip(p,r,'trim-end',17*Q)
    const right=p.editing.modify(()=>cutWithCrossfade(p,r,11*Q,true).unwrap(),true).unwrap()
    const other=UUID.toString(right.uuid)
    const verify=(project:typeof p)=>{
        const sources=timelineSources()
        const row=liteTracks(project)[0]
        assert.deepEqual(row.clips.map(c=>[c.id,c.start,c.end]),[[id,2.5,5.5],[other,5.5,8.5]])
        for(const {id:clipId,region,start,end} of row.clips){
            assert.ok(region instanceof AudioRegionBoxAdapter)
            const file=region.optFile.unwrap()
            assert.equal(UUID.toString(file.uuid),print.uuid)
            assert.equal(file.endInSeconds,print.duration)
            assert.equal(readLink(file.box),undefined)
            assert.deepEqual(readLink(file.box,true),{version,duration:15,placedOffset:0,placedLength:8.5,stemClock:expected})
            assert.deepEqual(songInfo(project,clipId),info)
            const area={start,end,clipId,trackId:row.id}
            const signed=sources.selected(project,area,true)!
            assert.equal(signed.version,version)
            assert.equal(signed.audioOrigin,'lyria-voice')
            assert.equal(signed.cutAt,start-2)
            assert.equal(signed.duration,8.5)
            assert.deepEqual(signed.stemClock,expected)
            assert.equal(sources.selected(project,area,false)?.version,undefined)
        }
        const span={trackId:row.id,start:3,end:8}
        const redraw=sources.find(project,span)!
        assert.equal(redraw.version,version)
        assert.deepEqual(redraw.window,{position:2,duration:8.5,offset:1,length:5,parts:[id,other]})
        assert.deepEqual(redraw.stemClock,expected)
        assert.equal(originalTime(redraw.stemClock,3.5),7.5)
        assert.equal(originalTime(redraw.stemClock,6),9.5)
        assert.equal(collectLyriaAssets(project).get(version),asset)
    }
    verify(p)
    // Saving must retain the signed asset even if its former sample is gone.
    p.editing.modify(()=>MetaData.clear(before,lyriaLinkKey),true)
    const saved=collectLyriaAssets(p)
    assert.deepEqual([...saved.keys()],[version])
    const reload=Project.load(env,p.toArrayBuffer() as ArrayBuffer)
    installLyriaAssets(reload,saved)
    verify(reload)
    const tail=takeRegion(reload,other)
    assert.ok(tail instanceof AudioRegionBoxAdapter)
    trimLiteClip(reload,tail,'trim-end',100*Q)
    assert.equal(reload.tempoMap.ppqnToSeconds(tail.complete),10.5)
    const extended=timelineSources().selected(reload,{clipId:other,start:5.5,end:10.5},true)!
    assert.equal(extended.version,version)
    assert.equal(originalTime(extended.stemClock,extended.cutAt!+5),11.5)
    reload.terminate()
    p.terminate()
}
const {checkRetainedPresetArchive} = await import('./retained-preset-archive.fixture')
await checkRetainedPresetArchive(env)
console.log('MEDIA_IMPORT_OK')
