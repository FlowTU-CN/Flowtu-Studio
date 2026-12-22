import {PPQN,TimeBase} from '@opendaw/lib-dsp'
import {UUID} from '@opendaw/lib-std'
import {AudioRegionBoxAdapter,MetaData,NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import type {SimpleSelection} from './simple-types'
import type {PitchSpan} from './StudioMidiPitch'
import {performanceNotes} from './StudioMidiRevision'
import {humForm} from './hum-form'
import {liteTracks} from './lite-track-edit'
import {projects,projectVersion} from './lyria-portable'
import {readLink} from './lyria-project'
import {audioOriginKey} from './music-separation'
import {takeRegion} from './scoring-model'

export type HumTarget={
    spans:PitchSpan[],duration:number,starts:number[],origin:number,version:string,trackId:string,clipId:string
}
const bindingKey=(version:string)=>'flowtu:hum-target:v1/'+version
const near=(a:number,b:number)=>Math.abs(a-b)<=.002

/** Written inside the same native edit that adds the song and its MIDI guide.
 * Never cache the notes here. Piano-roll edits must be heard on the next pass. */
export function bindHumTarget(project:Project,version:string,clipId:string,repeat:number){
    if(!projectVersion(version)||!UUID.validateString(clipId)||!Number.isFinite(repeat)||repeat<0)return
    MetaData.store(project.rootBox,{clipId,repeat},bindingKey(version))
}

function signedMix(project:Project,clipId:string){
    const region=takeRegion(project,clipId)
    if(!(region instanceof AudioRegionBoxAdapter)||region.timeBase!==TimeBase.Seconds||
        !region.isPlayModeNoStretch||region.loopOffset!==0||region.waveformOffset.getValue()!==0||
        region.duration>region.loopDuration+.001)return
    const file=region.optFile.unwrapOrNull()
    if(!file||file.startInSeconds!==0||MetaData.read(file.box,audioOriginKey)!=='lyria-voice')return
    const link=readLink(file.box)
    if(!link||link.part||link.placedOffset!==0||!near(link.placedLength,link.duration)||
        !near(file.endInSeconds,link.duration)||!projects.get(project)?.get(link.version)?.size)return
    const origin=project.tempoMap.ppqnToSeconds(region.position)
    if(!near(project.tempoMap.ppqnToSeconds(region.complete)-origin,link.duration))return
    return {file,region,origin,duration:link.duration,version:link.version}
}

// The original importer recorded four consecutive UUIDs in one transaction:
// guide track, guide region, song track, song region. Their visual order differs
// between uploaded and selected audio. Never guess from names or neighbours.
function legacyGuide(project:Project,trackId:string,clipId:string){
    const labels=MetaData.read(project.rootBox,'flowtu:studio:track-labels:v1')
    if(!labels||typeof labels!=='object'||Array.isArray(labels))return
    const ids=Object.keys(labels),at=ids.indexOf(clipId)
    if(at<3||ids[at-1]!==trackId)return
    const key=(i:number)=>{
        const row=labels[ids[i]]
        return Array.isArray(row)&&typeof row[0]==='string'?row[0]:''
    }
    if(!/^哼唱成歌 · \d+$/.test(key(at))||key(at-1)!==key(at)||
        key(at-2)!=='哼唱钢琴 · MIDI'||key(at-3)!==key(at-2))return
    return {clipId:ids[at-2],trackId:ids[at-3]}
}

/** The selected clip IDs refer to the signed mix. Note offsets and all
 * repetitions are in its own clock, independently of the project origin. */
export function humTarget(project:Project,area:SimpleSelection):HumTarget|undefined{
    const {clipId}=area
    if(!clipId||area.placement||!(area.end>area.start)||area.start<0)return
    const mix=signedMix(project,clipId)
    if(!mix||!near(area.start,mix.origin)||!near(area.end,mix.origin+mix.duration))return
    const {origin,duration,version}=mix
    const tracks=liteTracks(project)
    const trackId=tracks.find(row=>row.clips.some(c=>c.id===clipId))?.id
    if(!trackId||area.trackId&&trackId!==area.trackId)return
    const binding=MetaData.read(project.rootBox,bindingKey(version))
    let guideId:string,guideTrack:string|undefined,repeat:number|undefined
    if(binding===null){
        const legacy=legacyGuide(project,trackId,clipId)
        if(!legacy)return
        guideId=legacy.clipId
        guideTrack=legacy.trackId
    }else{
        if(!binding||typeof binding!=='object'||Array.isArray(binding)||typeof binding.clipId!=='string'||
            typeof binding.repeat!=='number'||!Number.isFinite(binding.repeat)||binding.repeat<0)return
        guideId=binding.clipId
        repeat=binding.repeat
    }
    const row=tracks.find(r=>(!guideTrack||r.id===guideTrack)&&r.clips.some(c=>c.id===guideId))
    const guide=row?.clips.find(c=>c.id===guideId)
    if(!guide||!(guide.region instanceof NoteRegionBoxAdapter)||!near(guide.start,origin))return
    const region=guide.region,seconds=guide.end-guide.start
    if(!(seconds>=2.998&&seconds<=60.002))return
    const notes=performanceNotes(region,region.position,region.complete,2049)
    if(!notes.length||notes.length>2048)return
    const offset=(beats:number)=>project.tempoMap.ppqnToSeconds(region.position+Math.round(beats*PPQN.Quarter))-origin
    const spans:PitchSpan[]=[]
    for(const {pitch,velocity,beat,length} of notes){
        const from=Math.max(0,offset(beat)),until=offset(beat+length)
        if(!(until>from&&from>=(spans.at(-1)?.until??0))||!Number.isInteger(pitch)||pitch<1||pitch>127||
            !(velocity>0&&velocity<=1))return
        spans.push({pitch,velocity,from,until})
    }
    if(repeat===undefined){
        const bar=project.timelineBoxAdapter.signatureTrack.barLengthAt(region.position)
        const grid=project.tempoMap.intervalToSeconds(region.position,region.position+bar)
        const form=humForm(Math.max(3,Math.min(60,seconds)),true,grid)
        repeat=form.repeat+seconds<=duration+.002?form.repeat:0
    }
    if(repeat>0&&repeat<seconds-.002||repeat+spans.at(-1)!.until>duration+.002)return
    return {spans,duration,starts:repeat?[0,repeat]:[0],origin,version,trackId,clipId}
}

/** Copy the imported PCM at its stored rate. Even a dry DAW bounce would
 * apply region fades/gain and could resample the cut points. */
export async function originalHumMix(service:StudioService,clipId:string,signal:AbortSignal):Promise<AudioBuffer>{
    signal.throwIfAborted()
    if(!service.hasProfile)throw Error('请先打开工程。')
    const project=service.project,mix=signedMix(project,clipId)
    if(!mix)throw Error('工程缺少签名原版，请打开包含原版的工程文件。')
    const {file}=mix
    let pcm=file.data.unwrapOrNull()
    if(!pcm){
        const {promise,reject}=Promise.withResolvers<never>()
        const abort=()=>reject(signal.reason)
        signal.addEventListener('abort',abort,{once:true})
        try{pcm=await Promise.race([service.sampleManager.getAudioData(file.uuid),promise])}
        finally{signal.removeEventListener('abort',abort)}
    }
    signal.throwIfAborted()
    const current=service.hasProfile&&service.project===project?signedMix(project,clipId):undefined
    if(!current||current.file!==file||current.version!==mix.version||current.origin!==mix.origin)
        throw Error('音源已变化，请重新选择。')
    const {numberOfChannels,numberOfFrames,sampleRate,frames}=pcm
    if(!near(numberOfFrames/sampleRate,mix.duration)||!numberOfChannels||frames.length!==numberOfChannels||
        frames.some(channel=>channel.length!==numberOfFrames))throw Error('参考音频和选区不一致，请重新选择。')
    const buffer=service.audioContext.createBuffer(numberOfChannels,numberOfFrames,sampleRate)
    frames.forEach((channel,i)=>buffer.getChannelData(i).set(channel))
    return buffer
}
