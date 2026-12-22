import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import JSZip from 'jszip'

// One copy of the Studio engine so all native adapter instanceof checks work.
const {buildSync}=createRequire(import.meta.resolve('vite'))('esbuild')
const {outputFiles}=buildSync({stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:`
    export {Project} from '@opendaw/studio-core'
    export {Option,Terminable,UUID} from '@opendaw/lib-std'
    export {ProjectSkeleton,NoteRegionBoxAdapter,AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
    export {PPQN,Interpolation,AudioData,WavFile} from '@opendaw/lib-dsp'
    export {installLyriaAssets} from './src/flowtu/lyria-portable'
    export {liteTracks} from './src/flowtu/lite-track-edit'
    export {studioMelody} from './src/flowtu/StudioMidi'
    export {importMedia} from './src/flowtu/media-import'
    export {clearTrackLabel} from './src/flowtu/NightFerryLabels'
    export {humTarget,bindHumTarget,originalHumMix} from './src/flowtu/HumTarget'
`},format:'esm',bundle:true,platform:'node',write:false,loader:{'.css':'empty'},logLevel:'silent'})
globalThis.AudioWorkletNode=class {}
const {Project,Option,Terminable,UUID,ProjectSkeleton,NoteRegionBoxAdapter,AudioRegionBoxAdapter,
    PPQN,Interpolation,AudioData,WavFile,installLyriaAssets,liteTracks,studioMelody,importMedia,clearTrackLabel,
    humTarget,bindHumTarget,originalHumMix}=await import('data:text/javascript;base64,'+
    Buffer.from(outputFiles[0].contents).toString('base64'))

const env={
    audioContext:{currentTime:0,sampleRate:48000,
        createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}}),
        createBuffer(numberOfChannels,length,sampleRate){
            const channels=Array.from({length:numberOfChannels},()=>new Float32Array(length))
            return {numberOfChannels,length,sampleRate,duration:length/sampleRate,getChannelData:i=>channels[i]}
        }},
    sampleManager:{getOrCreate:uuid=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        subscribe:()=>Terminable.Empty}),register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}
}
const selection=(p,id)=>{
    const row=liteTracks(p).find(r=>r.clips.some(c=>c.id===id))
    const clip=row.clips.find(c=>c.id===id)
    return {trackId:row.id,clipId:id,start:clip.start,end:clip.end}
}
const signal=()=>new AbortController().signal
const uuid=()=>UUID.toString(UUID.generate())

test('a new signed mix tracks live piano edits at a nonzero origin and keeps its original repeat across undo and reopen',async()=>{
    const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const start=1.25,area={start,end:start+10},duration=55.296,repeat=41.75,version='p1-'+uuid()
    const sample={name:'Song',duration,uuid:uuid(),bpm:0}
    const assets=new Map([[version,new Blob(['test'])]])
    const pcm=AudioData.create(24000,24000*duration,2)
    const service={project:p,hasProfile:true,audioContext:env.audioContext,
        sampleManager:{getAudioData:async()=>pcm},sampleService:{importFile:async()=>sample}}
    p.editing.modify(()=>{
        p.timelineBox.tempoTrack.enabled.setValue(true)
        const tempo=p.timelineBoxAdapter.tempoTrackEvents.unwrap()
        tempo.createEvent({position:0,index:0,value:96,interpolation:Interpolation.None})
        tempo.createEvent({position:8*PPQN.Quarter,index:0,value:120,interpolation:Interpolation.None})
    },true)
    const notes=[57,60,62,65].map((pitch,i)=>({pitch,from:i*2,until:i*2+1.5,velocity:.75}))
    const melody=studioMelody(p,area,notes,'hum')
    let guide
    const id=await importMedia(service,new File(['test'],'Song.wav',{type:'audio/wav'}),{
        kind:'new',audioOrigin:'lyria-voice',systemTitle:'哼唱成歌 · 1',
        lyriaLink:{duration,placedOffset:0,placedLength:duration,version},
        companion(){
            guide=melody.write(p,true).selection
            bindHumTarget(p,version,guide.clipId,repeat)
        }
    },melody.start)
    const song=selection(p,id)
    assert.equal(humTarget(p,song),undefined,'no signed original installed')
    installLyriaAssets(p,assets)
    const expected={spans:notes,origin:start,duration,starts:[0,repeat],version,clipId:id,trackId:song.trackId}
    assert.deepEqual(humTarget(p,song),expected)
    p.editing.undo()
    assert.equal(humTarget(p,song),undefined)
    p.editing.redo()
    assert.deepEqual(humTarget(p,song),expected)
    for(const wrong of [{...song,start:start+.5},{...song,end:song.end-.5},{...song,trackId:guide.trackId},
        {...song,placement:'footer'},guide])assert.equal(humTarget(p,wrong),undefined)
    const region=liteTracks(p).find(r=>r.id===guide.trackId).clips[0].region
    const first=region.optCollection.unwrap().events.asArray()[0]
    p.editing.modify(()=>{
        clearTrackLabel(p,guide.trackId)
        clearTrackLabel(p,id)
        first.box.pitch.setValue(61)
        first.box.velocity.setValue(.5)
        first.box.duration.setValue(PPQN.Quarter)
    },true)
    const edited={...expected,spans:[{from:0,until:.625,pitch:61,velocity:.5},...notes.slice(1)]}
    assert.deepEqual(humTarget(p,song),edited)
    p.editing.undo()
    assert.deepEqual(humTarget(p,song),expected)
    p.editing.redo()
    // An unrelated newer MIDI guide has the same system title, time and sound.
    studioMelody(p,area,[{pitch:80,velocity:.5,from:0,until:8}],'hum').write(p)
    const copy=Project.load(env,p.toArrayBuffer())
    installLyriaAssets(copy,assets)
    assert.deepEqual(humTarget(copy,song),edited)
    copy.terminate()
    p.editing.modify(()=>region.box.delete(),true)
    assert.equal(humTarget(p,song),undefined,'do not pick the unrelated MIDI after deleting the paired clip')
    p.editing.undo()
    assert.deepEqual(humTarget(p,song),edited)
    const songRegion=liteTracks(p).find(r=>r.id===song.trackId).clips[0].region
    p.editing.modify(()=>{songRegion.duration-=PPQN.Quarter},true)
    assert.equal(humTarget(p,selection(p,id)),undefined,'even a full selection of a trimmed clip is ineligible')
    p.editing.undo()
    const controller=new AbortController()
    service.sampleManager.getAudioData=()=>new Promise(()=>{})
    const pending=originalHumMix(service,id,controller.signal)
    controller.abort()
    await assert.rejects(pending,{name:'AbortError'})
    service.sampleManager.getAudioData=async()=>pcm
    const moved=originalHumMix(service,id,signal())
    p.editing.modify(()=>{songRegion.position+=PPQN.Quarter},true)
    await assert.rejects(moved,/变化/)
    p.terminate()
})

// The acceptance archives are optional in source-only distributions. Read only
// the graph and sample bytes in memory. No native project import or OPFS writes.
for(const [title,duration] of [['末班渡轮',55.296],['岸上的灯',55.248]]){
    const path=new URL('../验收记录/Lyria/哼唱成歌/'+title+'.flowtu',import.meta.url)
    test('legacy '+title+' resolves the original 17 notes and copies unprocessed signed PCM',{skip:!existsSync(path)},async()=>{
        const archive=await JSZip.loadAsync(readFileSync(path))
        const bundle=await JSZip.loadAsync(await archive.file('project.odb').async('arraybuffer'))
        const project=Project.load(env,await bundle.file('project.od').async('arraybuffer'))
        const asset=Object.keys(archive.files).find(s=>s.startsWith('lyria/p1-'))
        const version=asset.slice('lyria/'.length)
        installLyriaAssets(project,new Map([[version,new Blob([await archive.file(asset).async('arraybuffer')])]]))
        const rows=liteTracks(project)
        const song=rows.find(r=>r.clips[0].region instanceof AudioRegionBoxAdapter&&r.clips[0].end>50)
        const guide=rows.find(r=>r.clips[0].region instanceof NoteRegionBoxAdapter)
        const {id,region}=song.clips[0],area=selection(project,id)
        const target=humTarget(project,area)
        assert.equal(target.duration,duration)
        assert.equal(target.origin,0)
        assert.equal(target.version,version)
        assert.deepEqual(target.starts,[0,42.5])
        assert.deepEqual(target.spans.map(n=>n.pitch),[57,60,62,64,60,59,57,55,57,60,62,67,64,62,60,59,57])
        assert.equal(target.spans.at(-1).until,10)
        const event=guide.clips[0].region.optCollection.unwrap().events.asArray()[2]
        project.editing.modify(()=>event.box.pitch.setValue(72),true)
        assert.equal(humTarget(project,area).spans[2].pitch,72)
        project.editing.undo()
        assert.deepEqual(humTarget(project,area),target)
        const key=UUID.toString(region.file.uuid)
        const pcm=WavFile.decodeFloats(await bundle.file('samples/'+key+'/audio.wav').async('arraybuffer'))
        project.editing.modify(()=>{
            song.unit.box.mute.setValue(true)
            song.unit.box.volume.setValue(-60)
            region.gain.setValue(-24)
        },true)
        const service={project,hasProfile:true,audioContext:env.audioContext,
            sampleManager:{getAudioData:async id=>{assert.equal(UUID.toString(id),key);return pcm}}}
        const before=Buffer.from(project.toArrayBuffer())
        const raw=await originalHumMix(service,id,signal())
        assert.equal(raw.sampleRate,pcm.sampleRate)
        assert.equal(raw.length,pcm.numberOfFrames)
        assert.equal(raw.numberOfChannels,pcm.numberOfChannels)
        pcm.frames.forEach((data,i)=>{
            assert.notEqual(raw.getChannelData(i).buffer,data.buffer)
            assert(Buffer.from(raw.getChannelData(i).buffer).equals(Buffer.from(data.buffer,data.byteOffset,data.byteLength)))
        })
        assert(before.equals(Buffer.from(project.toArrayBuffer())))
        project.terminate()
    })
}
