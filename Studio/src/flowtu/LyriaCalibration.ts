import {LoopableRegion,TimeBase,WavFile} from '@opendaw/lib-dsp'
import {AudioRegionBoxAdapter,MetaData,ProjectSkeleton} from '@opendaw/studio-adapters'
import JSZip from 'jszip'
import {AudioFileBox} from '@opendaw/studio-boxes'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {lyriaLinkKey,readLink,type LyriaLink,type StemClock} from './lyria-project'
import {projects} from './lyria-portable'
import {infoKey} from './SongInfo'
import {audioOriginKey} from './music-separation'
import {stretchReference} from './ReferenceStretch'
import type {MusicInput} from './generation-audio'
import type {Score,Interval} from './ScoreReview'

// target = seconds in the uncut local print, source = seconds in Google's immutable Part.
export function originalTime(clock:StemClock|undefined,seconds:number){
    if(!clock)return seconds
    const index=clock.findIndex(p=>p.target>=seconds)
    if(index===0)return clock[0].source
    if(index<0)return clock.at(-1)!.source
    const a=clock[index-1],b=clock[index]
    return a.source+(seconds-a.target)*(b.source-a.source)/(b.target-a.target)
}
export function originalRequest(input:MusicInput,clock?:StemClock){
    if(!clock||!input.parent)return input
    const range=({offset,length}:{offset:number,length:number})=>{
        const start=originalTime(clock,offset)
        return {offset:start,length:originalTime(clock,offset+length)-start}
    }
    const request={...input}
    if(input.kind==='replace'){
        const span=range({offset:input.start,length:input.duration})
        request.start=span.offset
        request.duration=span.length
    }
    if(input.sourceRange)request.sourceRange=range(input.sourceRange)
    if(input.layerRange)request.layerRange=range(input.layerRange)
    return request
}

export function originalInterval<T extends Interval>(interval:T,clock?:StemClock):T{
    return clock?{...interval,start:originalTime(clock,interval.start),end:originalTime(clock,interval.end)}:interval
}
export function originalScore(score:Score,clock?:StemClock):Score{
    if(!clock)return score
    const bounds=originalInterval(score,clock)
    return {...bounds,bpm:score.bpm*(score.end-score.start)/(bounds.end-bounds.start),
        chords:score.chords.map(c=>originalInterval(c,clock)),beats:score.beats.map(b=>originalInterval(b,clock))}
}

export async function alignSignedAudio(service:StudioService,raw:Blob,version:string|undefined,clock:StemClock,signal:AbortSignal){
    const input=await service.audioContext.decodeAudioData(await raw.arrayBuffer())
    const last=clock.at(-1)!
    const surplus=input.duration-last.source
    const stemClock=surplus>.03?[...clock,{source:input.duration,target:last.target+surplus}]:clock
    const buffer=await onProjectClock(service,input,stemClock,signal)
    const file=new Blob([WavFile.encodeFloats(buffer)],{type:'audio/wav'})
    return {file,buffer,calibrated:version?{version,duration:input.duration,stemClock}:undefined}
}

export async function onProjectClock(service:StudioService,buffer:AudioBuffer,clock:StemClock,signal:AbortSignal){
    const rate=buffer.sampleRate,first=Math.round(clock[0].source*rate)
    const end=Math.round(clock.at(-1)!.source*rate)
    if(first<0||end<=first||end>buffer.length+rate*.03)throw Error('生成结果未覆盖请求区间。')
    const slice=service.audioContext.createBuffer(buffer.numberOfChannels,end-first,rate)
    for(let i=0;i<buffer.numberOfChannels;i++)slice.getChannelData(i).set(buffer.getChannelData(i).subarray(first,end))
    const anchors=clock.map(({source,target})=>({source:source-clock[0].source,target}))
    anchors.at(-1)!.source=slice.duration
    return stretchReference(service,slice,anchors,signal)
}

function carrySong(from:AudioFileBox,to:AudioFileBox){
    for(const key of [infoKey,audioOriginKey]){
        const data=MetaData.read(from,key)
        if(data!=null&&!MetaData.read(to,key))MetaData.store(to,data,key)
    }
}

// Capture while the old tempo map, file and loop are still in place. The
// callback runs inside the same undoable edit that installs the new print.
export function calibrationSource(project:Project,r:AudioRegionBoxAdapter){
    const file=r.optFile.unwrapOrNull()
    if(!file)return
    const link=readLink(file.box,true)
    const pass=r.loopDuration>0?LoopableRegion.locateLoops(r,r.position,r.complete).next().value:undefined
    const simple=link&&r.timeBase===TimeBase.Seconds&&r.isPlayModeNoStretch&&pass&&pass.rawEnd>=r.complete
    const skip=pass?file.startInSeconds+r.waveformOffset.getValue()+project.tempoMap.intervalToSeconds(pass.rawStart,r.position):0
    return (to:AudioFileBox,points:StemClock)=>{
        carrySong(file.box,to)
        if(!simple||!link||skip<-.002||skip+points.at(-1)!.source>link.placedLength+.01)return
        const offset=link.placedOffset+Math.max(0,skip)
        // Compose previously baked tempo changes without losing an old bend.
        const knots:StemClock=[]
        for(const [i,p] of points.entries()){
            const a=points[i-1]
            if(a&&link.stemClock)for(const old of link.stemClock){
                const t=old.target-offset
                if(t>a.source&&t<p.source)knots.push({source:old.source,target:a.target+(p.target-a.target)*(t-a.source)/(p.source-a.source)})
            }
            knots.push({source:originalTime(link.stemClock,offset+p.source),target:p.target})
        }
        saveClock(to,link,knots)
    }
}
function saveClock(file:AudioFileBox,link:LyriaLink,stemClock:StemClock){
    MetaData.store(file,{...link,placedOffset:0,placedLength:stemClock.at(-1)!.target,stemClock},lyriaLinkKey)
}

// Older fixed-tempo prints may have no link. Search only this archive's
// signed source files. A name or duration match alone never grants lineage.
export async function restoreCalibrationLinks(service:StudioService,project:Project,odb:ArrayBuffer){
    const assets=projects.get(project)
    if(!assets?.size)return
    const files=[...project.boxGraph.boxes()].filter((b):b is AudioFileBox=>b instanceof AudioFileBox)
    const prints=files.filter(file=>!readLink(file,true)&&/ · [0-9.]+ BPM$/.test(file.fileName.getValue()))
    if(!prints.length)return
    // Native project migration removes orphan AudioFileBoxes. The archived
    // graph still identifies each original by sample UUID and opaque asset ID.
    let archiveFiles=files
    try{
        const entry=(await JSZip.loadAsync(odb)).file('project.od')
        if(entry){
            const {boxGraph}=ProjectSkeleton.decode(await entry.async('arraybuffer'))
            archiveFiles=[...boxGraph.boxes()].filter((b):b is AudioFileBox=>b instanceof AudioFileBox)
        }
    }catch{/* Fall back to reachable originals. */}
    const originals=archiveFiles.flatMap(file=>{
        const link=readLink(file)
        return link&&assets.get(link.version)?.size?[{file,link}]:[]
    })
    for(const print of prints){
        const length=print.endInSeconds.getValue()
        const candidates=originals.filter(({link})=>Math.abs(link.placedLength-length)<=length*.01)
        if(!candidates.length||candidates.length>6)continue
        try{
            const {matchCalibration}=await import('./CalibrationMatch')
            const output=await service.sampleManager.getAudioData(print.address.uuid)
            const matches=[]
            for(const {file,link} of candidates){
                const input=await service.sampleManager.getAudioData(file.address.uuid)
                const clock=matchCalibration(input,output)
                if(clock)matches.push({file,link,clock:clock.map(p=>({...p,source:p.source+link.placedOffset}))})
            }
            if(matches.length!==1)continue
            const {file,link,clock}=matches[0]
            project.boxGraph.beginTransaction()
            try{
                carrySong(file,print)
                saveClock(print,link,clock)
                project.boxGraph.endTransaction()
            }catch(error){
                if(project.boxGraph.inTransaction())project.boxGraph.abortTransaction()
                throw error
            }
        }catch{/* Never prevent opening a project with unavailable local samples. */}
    }
}
