import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {buildSync} from 'esbuild'
import JSZip from 'jszip'

const src=fileURLToPath(new URL('../src/flowtu',import.meta.url))
const {outputFiles}=buildSync({
    stdin:{resolveDir:src,contents:`
        export * from './ImportCommunityTemplate'
        export * from './TemplateProject'
        export * from './Airwindows'
        export {AudioFileBox} from '@opendaw/studio-boxes'
        export {InstrumentFactories,ProjectSkeleton,MetaData} from '@opendaw/studio-adapters'
        export {Project,ProjectProfile,ProjectMeta,EffectFactories,AudioContentFactory} from '@opendaw/studio-core'
        export {AudioData,WavFile} from '@opendaw/lib-dsp'
        export {UUID,Terminable,Option} from '@opendaw/lib-std'
        export {songKeyId,pickupInfo,seedSongTempo} from './StudioConductor'
        export {liteTracks} from './lite-track-edit'
    `},banner:{js:"import {createRequire} from 'node:module';const require=createRequire(import.meta.url)"},loader:{'.css':'empty'},bundle:true,write:false,format:'esm',platform:'node',logLevel:'silent'
})
globalThis.AudioWorkletNode=class {}
const folder=mkdtempSync(join(tmpdir(),'flowtu-template-')),entry=join(folder,'template.mjs')
writeFileSync(entry,outputFiles[0].contents)
const {airwindowsId,airwindowsControls,insertAirwindowsBox,importCommunityTemplate,importDownloadedTemplate,isCommunityTemplate,templateWaves,ProjectSkeleton,Project,AudioData,WavFile,Option,UUID,Terminable,
    MetaData,liteTracks,songKeyId,pickupInfo,seedSongTempo,exportTemplateProject,openTemplateProject,AudioFileBox,
    AudioContentFactory,InstrumentFactories,EffectFactories,ProjectProfile,ProjectMeta}=await import(pathToFileURL(entry).href).finally(()=>rmSync(folder,{recursive:true,force:true}))
const id='0123456789abcdef0123456789abcdef',path='/api/e/me/studio/templates/'+id
const meta={id,access:'remix',seconds:.5,bpm:95,key:'F#m',title:'Blank project template'}
const wave=frames=>WavFile.encodeFloats(AudioData.create(48000,frames,2))
const stems={'01 - 吉他.wav':wave(24000),'02 - Drums.wav':wave(24000)}
async function zip(files,compression='STORE'){
    const archive=new JSZip()
    for(const [name,data] of Object.entries(files))archive.file(name,data)
    return archive.generateAsync({type:'uint8array',compression})
}
const good=await zip(stems)
function session(t){
    const env={audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
        sampleManager:{getOrCreate:uuid=>({data:Option.None,peaks:Option.None,uuid,state:{type:'idle'},subscribe:()=>Terminable.Empty}),
            record(){},invalidate(){},remove(){},register:()=>Terminable.Empty,getAudioData:async()=>{}}}
    const project=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    t.after(()=>project.terminate())
    project.editing.modify(()=>project.api.setBpm(120),true)
    project.editing.markSaved()
    const calls=[],messages=[]
    const service={...env,project,hasProfile:true,engine:{stop(){}},projectProfileService:{setValue(value){
        service.profile=value.unwrap();service.project=service.profile.project
    }},profile:{updateMetaData(k,v){this[k]=v}},
        sampleService:{importFile:async({name,arrayBuffer,uuid})=>({name,uuid:UUID.toString(uuid),duration:(arrayBuffer.byteLength-44)/384000,bpm:0})},
        timeline:{range:{showUnitInterval(){}}}}
    const state={meta,valid:true,zip:()=>new Response(good,{headers:{'Content-Type':'application/zip'}})}
    t.mock.method(globalThis,'fetch',async(url,options)=>{
        calls.push(url)
        assert.equal(options.redirect,'error')
        assert.equal(options.mode,'same-origin')
        assert.equal(options.credentials,'same-origin')
        if(url===path)return Response.json(state.meta)
        if(url===path+'/remix.zip'||url===path+'/project.flowtu')return state.zip()
        throw Error('Unexpected request')
    })
    return {service,project,calls,messages,state,run:(slug=id)=>importCommunityTemplate(service,slug,()=>state.valid,m=>messages.push(m))}
}
test('A remix loads aligned native WAV regions at unity gain, preserves the clock and key, and undoes in one edit',async t=>{
    const {run,project,service,calls,messages}=session(t)
    await run()
    assert.deepEqual(calls,[path,path+'/remix.zip'])
    const tracks=liteTracks(project)
    assert.deepEqual(tracks.map(track=>track.label),['吉他','Drums'],messages.join('\n'))
    assert.equal(service.profile.name,meta.title)
    assert.equal(project.tempoMap.getTempoAt(0),95)
    assert.equal(MetaData.read(project.rootBox,songKeyId),'F♯m')
    for(const track of tracks){
        assert.equal(track.unit.box.volume.getValue(),0)
        assert.equal(track.clips.length,1)
        assert.equal(track.clips[0].start,0)
        assert.equal(track.clips[0].region.box.duration.getValue(),.5)
    }
    assert.ok(project.editing.hasUnsavedChanges())
    await run()
    assert.equal(calls.length,2)
    project.editing.undo()
    assert.equal(liteTracks(project).length,0)
    assert.equal(project.tempoMap.getTempoAt(0),120)
})
test('The original downbeat and meter follow the pickup without shifting any WAV region',async t=>{
    const {run,state,project}=session(t)
    state.meta={...meta,onset:.1,bpm:100,key:'E♭m',meter:[6,8]}
    await run()
    const first=pickupInfo(project).first
    assert.ok(first>0)
    assert.ok(Math.abs(project.tempoMap.ppqnToSeconds(first)-.1)<1/48000)
    assert.equal(project.tempoMap.getTempoAt(first),100)
    assert.deepEqual(project.timelineBoxAdapter.signatureTrack.signatureAt(first),[6,8])
    assert.equal(MetaData.read(project.rootBox,songKeyId),'E♭m')
    assert.deepEqual(liteTracks(project).map(track=>track.clips[0].start),[0,0])
})
test('Existing projects, invalid IDs, listen-only links, denied and oversized responses never create tracks',async t=>{
    const {run,state,calls,project,messages}=session(t)
    state.valid=false
    await run()
    state.valid=true
    await run('../other')
    assert.deepEqual(calls,[])
    state.meta={...meta,access:'demo'}
    await run()
    assert.deepEqual(calls,[path])
    for(const bad of [{meter:[4,3]},{meter:[-1,4]},{onset:-.1},{onset:2}]){
        state.meta={...meta,...bad}
        await run()
        assert.equal(calls.at(-1),path)
    }
    state.meta=meta
    state.zip=()=>new Response('login',{status:401})
    await run()
    assert.match(messages.at(-1),/登录|sign in/i)
    state.zip=()=>new Response(null,{status:403})
    await run()
    assert.doesNotMatch(messages.at(-1),/登录|sign in/i)
    state.zip=()=>new Response(good,{headers:{'Content-Type':'application/zip','Content-Length':String(240*1024*1024+1)}})
    await run()
    assert.ok(messages.length>=5)
    assert.equal(liteTracks(project).length,0)
    assert.equal(project.editing.hasUnsavedChanges(),false)
})
test('Joining collaboration or changing a project mid-import cancels before the graph write',async t=>{
    const {run,state,service,project}=session(t)
    service.sampleManager.getAudioData=async()=>{state.valid=false}
    await run()
    assert.equal(liteTracks(project).length,0)
    assert.equal(project.tempoMap.getTempoAt(0),120)
    assert.equal(service.profile.name,undefined)
})
test('Reject compressed entries, hostile paths, mislabeled WAVs, bad CRCs, drift, incorrect size claims and excess stems',async()=>{
    const wrongRate=wave(24000)
    new DataView(wrongRate).setUint32(24,44100,true)
    const badCRC=good.slice()
    badCRC[10000]^=1
    const falseSize=good.slice()
    new DataView(falseSize.buffer).setUint32(22,0xffffffff,true)
    const first=wav=>zip({'01 - x.wav':wav})
    for(const bad of [await zip(stems,'DEFLATE'),await zip({'../01 - x.wav':wave(1)}),
        await zip({'01 - x.exe':wave(24000)}),await first(wrongRate),await first(new Uint8Array(200)),
        await zip({...stems,'02 - Drums.wav':wave(23999)}),badCRC,falseSize,
        await zip(Object.fromEntries(Array.from({length:65},(_,i)=>[String(i+1).padStart(2,'0')+' - a.wav',wave(1)])))])
        assert.throws(()=>templateWaves(bad,.5))
})

test('An editable template roundtrips native notes, mixer, automation, effects, audio offsets and tempo but no private data',async t=>{
    const {project:p,service}=session(t)
    const sourceProfile=new ProjectProfile(UUID.generate(),p,ProjectMeta.init('Private project name'),Option.None)
    const source=UUID.generate(),hidden=UUID.generate()
    const createAudio=(name,uuid,trackBox)=>{
        const file=AudioFileBox.create(p.boxGraph,uuid,b=>{b.fileName.setValue(name);b.endInSeconds.setValue(.5)})
        const clip=AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:trackBox,
            sample:{uuid:UUID.toString(uuid),duration:.5,bpm:0,name},audioFileBox:file,name,position:1920,waveformOffset:.125})
        clip.duration.setValue(.25)
        MetaData.store(file,{secret:'Private signature'},'flowtu:lyria-link-v1')
    }
    p.editing.modify(()=>{
        seedSongTempo(p,100,.1)
        const key=p.api.createInstrument(InstrumentFactories.Vaporisateur,{name:'Keys'})
        key.audioUnitBox.volume.setValue(-7)
        key.audioUnitBox.panning.setValue(.25)
        const note=p.api.createNoteRegion({trackBox:key.trackBox,position:960,duration:3840,name:'Keys'})
        p.api.createNoteEvent({owner:note,position:0,duration:960,pitch:65,velocity:.7})
        const automation=p.api.createAutomationTrack(key.audioUnitBox,key.audioUnitBox.volume)
        p.api.createTrackRegion(automation,0,3840).unwrap()
        p.api.insertEffect(key.audioUnitBox.audioEffects,EffectFactories.Reverb)
        const insert=insertAirwindowsBox(p,key.audioUnitBox,'totape6')
        airwindowsControls(insert)[2].value.setValue(.375)
        const wet=p.api.createAutomationTrack(key.audioUnitBox,airwindowsControls(insert)[5].value)
        p.api.createTrackRegion(wet,0,3840).unwrap()
        const tape=p.api.createInstrument(InstrumentFactories.Tape,{name:'Tape'})
        createAudio('Take',source,tape.trackBox)
        const assets=p.api.createAudioTrack(p.primaryAudioUnitBox)
        MetaData.store(assets,true,'flowtu:asset-storage')
        createAudio('Private library',hidden,assets)
        for(let i=0;i<3;i++){
            const lane=p.api.createInstrument(InstrumentFactories.Tape,{name:'Private asset '+i})
            MetaData.store(lane.trackBox,true,'flowtu:asset-storage')
            MetaData.store(lane.audioUnitBox,true,'flowtu:asset-only-unit')
            createAudio('Private library '+i,UUID.generate(),lane.trackBox)
        }
        MetaData.store(p.rootBox,{prompt:'Private brief'},'flowtu:composition-context:v1')
        MetaData.store(p.rootBox,'Em',songKeyId)
    },true)
    const effect=p.boxGraph.boxes().find(b=>b.name==='ReverbDeviceBox')
    p.editing.modify(()=>effect.dry.setValue(-18),true)
    service.sampleManager.getAudioData=async uuid=>{
        if(UUID.equals(source,uuid))return AudioData.create(48000,24000,2)
        assert.ok(!UUID.equals(hidden,uuid))
    }
    const blob=await exportTemplateProject(service,p)
    const bytes=new Uint8Array(await blob.arrayBuffer()),archive=await JSZip.loadAsync(bytes)
    const manifest=await archive.file('template.json').async('string')
    assert.doesNotMatch(manifest,/Private|signature|lyria-link|asset-storage/)
    assert.equal(Object.keys(archive.files).length,2)
    assert.equal(p.boxGraph.findBox(hidden).nonEmpty(),true)
    assert.equal(sourceProfile.meta.name,'Private project name')
    await openTemplateProject(service,bytes,'Public song',()=>{})
    const copy=service.project
    t.after(()=>copy.terminate())
    assert.notEqual(copy,p)
    assert.equal(service.profile.meta.name,'Public song')
    assert.ok(service.profile.hasUnsavedChanges())
    assert.ok(!UUID.equals(service.profile.uuid,sourceProfile.uuid))
    assert.equal(copy.tempoMap.getTempoAt(pickupInfo(copy).first),100)
    assert.equal(MetaData.read(copy.rootBox,songKeyId),'Em')
    const boxes=copy.boxGraph.boxes(),find=name=>boxes.find(b=>b.name===name)
    assert.equal(find('ReverbDeviceBox').dry.getValue(),-18)
    assert.equal(find('NoteEventBox').pitch.getValue(),65)
    assert.ok(find('ValueRegionBox'))
    assert.equal(find('AudioRegionBox').waveformOffset.getValue(),.125)
    assert.equal(find('AudioRegionBox').duration.getValue(),.25)
    assert.ok(!UUID.equals(find('AudioFileBox').address.uuid,source))
    assert.equal(liteTracks(copy).find(t=>t.label==='Keys').unit.box.volume.getValue(),-7)
    assert.equal(liteTracks(copy).find(t=>t.label==='Keys').unit.box.panning.getValue(),.25)
    const fx=find('WerkstattDeviceBox')
    assert.equal(airwindowsId(fx),'totape6')
    assert.equal(airwindowsControls(fx)[2].value.getValue(),.375)
    assert.ok(airwindowsControls(fx)[5].value.pointerHub.incoming().length)
    for(const change of [
        boxes=>boxes.find(b=>b.name==='WerkstattDeviceBox').fields[10]+='\n// invalid',
        boxes=>boxes.find(b=>b.name==='WerkstattParameterBox').fields[3]=0,
        boxes=>boxes.find(b=>b.name==='WerkstattParameterBox').fields[4]=1.4
    ]){
        const edited=JSON.parse(manifest)
        change(Object.values(edited.boxes))
        archive.file('template.json',JSON.stringify(edited))
        await assert.rejects(openTemplateProject(service,await archive.generateAsync({type:'uint8array'}),'Blocked',()=>{}))
        assert.equal(service.project,copy)
    }
    const malformed=JSON.parse(manifest)
    Object.values(malformed.boxes).find(b=>b.name==='AudioRegionBox').fields[11]=0
    archive.file('template.json',JSON.stringify(malformed))
    await assert.rejects(openTemplateProject(service,await archive.generateAsync({type:'uint8array'}),'Blocked',()=>{}))
    assert.equal(service.project,copy)
    for(const name of ['WclapDeviceBox','ApparatDeviceBox','ScriptBufferBox','ShadertoyBox','MIDIOutputDeviceBox']){
        const wire=JSON.parse(manifest)
        wire.boxes[UUID.toString(UUID.generate())]={name,fields:{}}
        archive.file('template.json',JSON.stringify(wire))
        await assert.rejects(openTemplateProject(service,await archive.generateAsync({type:'uint8array'}),'Blocked',()=>{}))
        assert.equal(service.project,copy)
    }
})

test('Full project links check authorization, length, project ownership and every asset before activation',async t=>{
    const {service,project:p,state,calls,run,messages}=session(t)
    const original=service.profile
    const source=Project.fromSkeleton(service,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:true}))
    t.after(()=>source.terminate())
    source.editing.modify(()=>{
        const product=source.api.createInstrument(InstrumentFactories.Vaporisateur,{name:'Melody'})
        const owner=source.api.createNoteRegion({trackBox:product.trackBox,position:0,duration:960,name:'Melody'})
        source.api.createNoteEvent({owner,position:0,duration:960,pitch:60,velocity:.75})
    },true)
    const archive=await exportTemplateProject(service,source)
    const header={'Content-Type':'application/octet-stream'}
    state.meta={...meta,access:'project'}
    state.zip=()=>new Response(null,{status:403})
    await run()
    assert.equal(calls.at(-1),path+'/project.flowtu')
    state.zip=()=>new Response(archive,{headers:{...header,'Content-Length':String(512*1024*1024+1)}})
    await run()
    assert.equal(service.profile,original)
    const bad=await JSZip.loadAsync(await archive.arrayBuffer())
    bad.file('unused.js','x'.repeat(100))
    const extra=await bad.generateAsync({type:'uint8array'})
    state.zip=()=>new Response(extra,{headers:header})
    await run()
    assert.equal(service.profile,original)
    state.zip=()=>{state.valid=false;return new Response(archive,{headers:header})}
    await run()
    assert.equal(service.profile,original)
    assert.equal(liteTracks(p).length,0)
    state.valid=true
    state.zip=()=>new Response(archive,{headers:header})
    await run()
    assert.notEqual(service.profile,original,messages.join(' / '))
    const copy=service.project
    t.after(()=>copy.terminate())
    assert.equal(service.profile.meta.name,meta.title)
    assert.equal(liteTracks(copy)[0].label,'Melody')
    assert.equal(copy.boxGraph.boxes().filter(b=>b.name==='MaximizerDeviceBox').length,1)
    assert.ok(service.profile.hasUnsavedChanges())
    const count=calls.length
    await run()
    assert.equal(calls.length,count)
})

test('A downloaded .flowtu opens independently offline, while private archives stay on the native path',async t=>{
    const {service,state,calls,messages}=session(t)
    const original=service.profile
    const source=Project.fromSkeleton(service,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    t.after(()=>source.terminate())
    source.editing.modify(()=>{source.api.createInstrument(InstrumentFactories.Vaporisateur,{name:'Synth'})},true)
    const blob=await exportTemplateProject(service,source)
    const file=new File([blob],'夜航.flowtu')
    const native=new File([await zip({'project.odb':'data','flowtu.json':'{}'})],'project.flowtu')
    assert.equal(await isCommunityTemplate(file),true)
    assert.equal(await isCommunityTemplate(native),false)
    assert.equal(await isCommunityTemplate(new Blob(['odb'])),false)
    const attempt=f=>importDownloadedTemplate(service,f,()=>state.valid,m=>messages.push(m))
    state.valid=false
    await attempt(file)
    assert.equal(service.profile,original)
    state.valid=true
    const bad=new Uint8Array(await file.arrayBuffer())
    bad[50]^=1
    await attempt(new File([bad],file.name))
    assert.equal(service.profile,original)
    await attempt(file)
    assert.notEqual(service.profile,original,messages.join(' / '))
    const copy=service.project
    t.after(()=>copy.terminate())
    assert.equal(service.profile.meta.name,'夜航')
    assert.equal(liteTracks(copy)[0].label,'Synth')
    assert.ok(service.profile.hasUnsavedChanges())
    await attempt(file)
    assert.equal(service.project,copy)
    assert.equal(calls.length,0)
})
