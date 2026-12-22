import assert from 'node:assert/strict'
import {AudioData,Interpolation,PPQN,WavFile} from '@opendaw/lib-dsp'
import {UUID} from '@opendaw/lib-std'
import {AudioContentFactory,Project,type ProjectEnv} from '@opendaw/studio-core'
import {InstrumentFactories,NoteRegionBoxAdapter,ProjectSkeleton} from '@opendaw/studio-adapters'
import {AudioFileBox,SoundfontDeviceBox} from '@opendaw/studio-boxes'
import type {StudioService} from '../src/service/StudioService'
import {prepareHumPiano} from '../src/flowtu/HumPiano'
import {liteTracks} from '../src/flowtu/lite-track-edit'
import {importMedia} from '../src/flowtu/media-import'
import {instrumentPreset} from '../src/flowtu/StudioSoundfonts'
import {renderAsset} from '../src/flowtu/take-audition'
import {selectedReference} from '../src/flowtu/WorkbenchAudio'

const pitches=[57,60,64,62,57]
const rate=24000
function input(seconds:number,notes:number[]):AudioBuffer{
    const length=Math.round(rate*seconds)
    const left=new Float32Array(length)
    for(let i=0;i<length;i++){
        const time=i/rate-.25
        if(time<0||time%.5>.42)continue
        const pitch=notes[Math.floor(time/.5)]
        if(!pitch)continue
        const phase=2*Math.PI*440*2**((pitch-69)/12)*time
        left[i]=.4*Math.sin(phase)+.15*Math.sin(2*phase)+.05*Math.sin(3*phase)
    }
    // A mono fold-down would cancel the performance entirely.
    const right=left.map(x=>-x)
    return {length,sampleRate:rate,numberOfChannels:2,duration:seconds,getChannelData:i=>i?right:left} as AudioBuffer
}

export async function checkHumPiano(env:ProjectEnv,samples:Map<string,AudioData>){
    const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const ids:string[]=[]
    const service={hasProfile:true,project:p,sampleService:{
        importFile:async({name,arrayBuffer}:{name:string,arrayBuffer:ArrayBuffer})=>{
            const pcm=WavFile.decodeFloats(arrayBuffer),uuid=UUID.toString(UUID.generate())
            samples.set(uuid,pcm)
            ids.push(uuid)
            return {name,uuid,duration:pcm.numberOfFrames/pcm.sampleRate,bpm:0}
        }
    },sampleManager:{getAudioData:async(id:UUID.Bytes)=>samples.get(UUID.toString(id))}} as unknown as StudioService
    const signal=AbortSignal.timeout(20000)
    const voice=input(3,pitches)
    const start=1.25137,end=start+3
    p.editing.modify(()=>{
        p.api.setBpm(120)
        p.timelineBox.tempoTrack.enabled.setValue(true)
        const tempo=p.timelineBoxAdapter.tempoTrackEvents.unwrap()
        tempo.createEvent({position:0,index:0,value:120,interpolation:Interpolation.None})
        tempo.createEvent({position:4*PPQN.Quarter,index:0,value:72,interpolation:Interpolation.None})
    },true)
    p.editing.modify(()=>{
        for(const name of ['Vocal','Unrelated mix']){
            const uuid=UUID.generate(),id=UUID.toString(uuid)
            ids.push(id)
            const audio=AudioData.create(rate,5*rate,2)
            for(const [i,channel] of audio.frames.entries()){
                if(name==='Vocal')channel.set(voice.getChannelData(i),Math.round(start*rate))
                else for(let k=0;k<channel.length;k++)channel[k]=.7*Math.sin(2*Math.PI*1130*k/rate)
            }
            samples.set(id,audio)
            const {trackBox}=p.api.createInstrument(InstrumentFactories.Tape,{name})
            const audioFileBox=AudioFileBox.create(p.boxGraph,uuid,box=>{
                box.fileName.setValue(name)
                box.endInSeconds.setValue(5)
            })
            AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:trackBox,
                sample:{name,uuid:id,duration:5,bpm:0},audioFileBox,name,position:0})
        }
    },true)
    const [source,other]=liteTracks(p)
    const area={start,end,trackId:source.id,clipId:source.clips[0].id}
    const snapshot=()=>Buffer.from(p.toArrayBuffer())
    const before=snapshot()
    const original=voice.getChannelData(0).slice()
    await assert.rejects(prepareHumPiano(service,voice,area,AbortSignal.abort()),{name:'AbortError'})
    const controller=new AbortController()
    const aborted=prepareHumPiano(service,voice,area,controller.signal)
    controller.abort()
    await assert.rejects(aborted,{name:'AbortError'})
    for(const duration of [2.99,60.01])await assert.rejects(
        prepareHumPiano(service,voice,{...area,end:start+duration},signal),/3 至 60/)
    await assert.rejects(prepareHumPiano(service,voice,{start,end:end+1},signal),/不一致/)
    const silence=input(3,[])
    await assert.rejects(prepareHumPiano(service,silence,area,signal),/稳定音高/)
    silence.getChannelData(0)[rate]=.96
    await assert.rejects(prepareHumPiano(service,silence,area,signal),/稳定音高/)
    const selected=WavFile.decodeFloats(await (await selectedReference(service,area,false,signal)).arrayBuffer())
    const buffer={sampleRate:selected.sampleRate,numberOfChannels:selected.numberOfChannels,length:selected.numberOfFrames,
        duration:selected.numberOfFrames/selected.sampleRate,getChannelData:(i:number)=>selected.frames[i]} as unknown as AudioBuffer
    const prepared=await prepareHumPiano(service,buffer,area,signal)
    assert(before.equals(snapshot()),'preparation must leave every project box untouched')
    assert.deepEqual(voice.getChannelData(0),original)
    assert.deepEqual(prepared.spans.map(n=>n.pitch),pitches)
    assert.equal(prepared.file.type,'audio/wav')
    const pcm=WavFile.decodeFloats(await prepared.file.arrayBuffer())
    assert.equal(pcm.numberOfFrames,pcm.sampleRate*3)
    assert.equal(pcm.numberOfChannels,2)
    for(const channel of pcm.frames){
        assert(channel.subarray(0,.2*pcm.sampleRate).every(x=>x===0),'no other track in the opening rest')
        assert(channel.subarray(.26*pcm.sampleRate,.55*pcm.sampleRate).some(x=>Math.abs(x)>.01))
        assert(channel.subarray(2.26*pcm.sampleRate,2.55*pcm.sampleRate).some(x=>Math.abs(x)>.01))
    }

    const result=prepared.insert()
    assert.equal(prepared.insert(),result)
    const rows=liteTracks(p)
    assert.deepEqual(rows.map(row=>row.id),[source.id,result.selection.trackId,other.id])
    assert.equal(rows[0].unit.box.mute.getValue(),false)
    assert.equal(rows[1].unit.box.mute.getValue(),true)
    const sf=rows[1].unit.input.adapter().unwrap().box
    const preset=instrumentPreset({program:0,isDrum:false})
    assert(sf instanceof SoundfontDeviceBox)
    assert.equal(UUID.toString(sf.file.targetAddress.unwrap().uuid),preset.font.uuid)
    assert.equal(sf.presetIndex.getValue(),preset.index)
    const {region,id}=rows[1].clips[0]
    assert(region instanceof NoteRegionBoxAdapter)
    assert.equal(region.position,Math.round(p.tempoMap.secondsToPPQN(start)))
    assert.equal(region.complete,Math.round(p.tempoMap.secondsToPPQN(end)))
    const notes=region.optCollection.unwrap().events.asArray()
    assert.deepEqual(notes.map(n=>n.pitch),pitches)
    for(const [i,note] of notes.entries()){
        const span=prepared.spans[i]
        assert.equal(note.position+region.position,Math.round(p.tempoMap.secondsToPPQN(start+span.from)))
        assert.equal(note.complete+region.position,Math.round(p.tempoMap.secondsToPPQN(start+span.until)))
    }
    // Re-render the inserted instrument independently. Every frame up to the
    // tail taper must contain exactly this MIDI performance after peak gain.
    const dry=await renderAsset(p,id,pcm.sampleRate,signal,[id],undefined,true)
    let peak=0
    for(const channel of dry.frames)for(const sample of channel)peak=Math.max(peak,Math.abs(sample))
    assert(peak>.001)
    for(const [c,channel] of pcm.frames.entries()){
        for(let i=0;i<channel.length-.02*pcm.sampleRate;i++)
            assert(Math.abs(channel[i]-dry.frames[c][i]*.9/peak)<.00006)
    }
    p.editing.undo()
    assert.deepEqual(liteTracks(p).map(row=>row.id),[source.id,other.id])
    p.editing.redo()
    assert.equal(liteTracks(p)[1].unit.box.mute.getValue(),true)
    p.editing.undo()
    const expired=new AbortController()
    const upload=await prepareHumPiano(service,input(60,pitches),{start:0,end:60},expired.signal)
    const long=WavFile.decodeFloats(await upload.file.arrayBuffer())
    assert.equal(long.numberOfFrames,long.sampleRate*60)
    assert(upload.file.size<=10*1024**2)
    expired.abort()
    assert.throws(upload.insert,{name:'AbortError'})
    assert.equal(liteTracks(p).length,2)
    // The generated song is represented by a local WAV. Exercise the real importer
    // and verify the guide and song are added and removed in one native undo.
    for(const selection of [area,{start,end,trackId:undefined}]){
        const companion=await prepareHumPiano(service,voice,selection,signal)
        assert.throws(()=>companion.insert(true),/变化/)
        let guideId:string|undefined
        const songId=await importMedia(service,new File([prepared.file],'Song.wav',{type:'audio/wav'}),{
            kind:'new',below:selection.trackId,
            companion:()=>{guideId=companion.insert(true).selection.clipId}
        },Math.round(p.tempoMap.secondsToPPQN(start)))
        const inserted=liteTracks(p)
        assert.equal(inserted.length,4)
        if(selection.trackId)assert.deepEqual(inserted.map(row=>row.clips[0].id),
            [source.clips[0].id,songId,guideId,other.clips[0].id])
        assert.equal(inserted.find(row=>row.clips[0].id===guideId)?.unit.box.mute.getValue(),true)
        assert.equal(inserted.find(row=>row.clips[0].id===songId)?.unit.box.mute.getValue(),false)
        p.editing.undo()
        assert.deepEqual(liteTracks(p).map(row=>row.id),[source.id,other.id])
        p.editing.redo()
        assert.equal(liteTracks(p).length,4)
        p.editing.undo()
    }
    const stale=await prepareHumPiano(service,voice,area,signal)
    p.editing.modify(()=>p.timelineBox.tempoTrack.enabled.setValue(false),true)
    assert.throws(stale.insert,/变化/)
    assert.equal(liteTracks(p).length,2)
    p.terminate()
    ids.forEach(id=>samples.delete(id))
}
