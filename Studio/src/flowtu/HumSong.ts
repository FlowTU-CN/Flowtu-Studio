import {WavFile} from '@opendaw/lib-dsp'
import type {StudioService} from '../service/StudioService'
import type {SimpleSelection} from './simple-types'
import type {MusicSource} from './StudioSource'
import {studioLanguage,studioLanguages} from './studio-language'
import {selectedReference} from './WorkbenchAudio'
import {musicContext,musicHarmony,readMusicReference,requestMusic,type MusicInput} from './generation-audio'
import {prepareHumPiano} from './HumPiano'
import {reviewHumMelody} from './HumReview'
import {isolateHumVoice,lockHumSong} from './HumLockSession'
import {bindHumTarget} from './HumTarget'
import {humForm,humBrief,humMelodyGuide} from './hum-form'
import {caption} from './workbench-copy'

export {humDurationIssue} from './hum-form'

// This helper receives only the locally rendered piano WAV. Even the longest
// short-form reprise fits inside the inline reference limit at 32 kHz mono.
async function pianoGuide(context:BaseAudioContext,piano:File,form:ReturnType<typeof humForm>){
    if(!form.repeat)return piano
    const rate=32000,offline=new OfflineAudioContext(1,Math.round(rate*form.duration),rate)
    const guide=await context.decodeAudioData(await piano.arrayBuffer())
    for(const at of [0,form.repeat]){
        const player=offline.createBufferSource()
        player.buffer=guide
        player.connect(offline.destination)
        player.start(at)
    }
    const print=await offline.startRendering()
    return new File([WavFile.encodeInts16(print)],'Piano.wav',{type:'audio/wav'})
}

type Job={
    source:MusicSource,area:SimpleSelection,key:string,style:string,lyrics:string,full:boolean,hifi:boolean,
    isolate:boolean,signal:AbortSignal,valid:()=>boolean,progress:(stage:string)=>void
}

export async function createHumSong(service:StudioService,job:Job){
    const {source,area,signal,progress}=job
    const project=service.project
    const check=()=>{
        signal.throwIfAborted()
        if(!service.hasProfile||service.project!==project||!job.valid())throw Error('工程或选区已变化，请核对后再创建。')
    }
    check()
    const duration=area.end-area.start
    const at=Math.round(project.tempoMap.secondsToPPQN(area.start))
    const bar=project.timelineBoxAdapter.signatureTrack.barLengthAt(at)
    const form=humForm(duration,job.full,project.tempoMap.intervalToSeconds(at,at+bar))
    const context=musicContext(project,{...area,end:area.start+form.duration},form.duration,true)
    const prompt=humBrief(form,duration,job.style,job.lyrics,studioLanguages[studioLanguage()])
    progress('本机转写旋律并渲染钢琴…')
    const clip=source.range?await selectedReference(service,area,false,signal):source.file
    if(!clip)throw Error('当前选区没有可用的音频。')
    const decode=async(file:Blob)=>service.audioContext.decodeAudioData(await file.arrayBuffer())
    const audio=await decode(clip)
    check()
    const piano=await prepareHumPiano(service,audio,area,signal)
    const reference=await readMusicReference(await pianoGuide(service.audioContext,piano.file,form))
    check()
    const input:MusicInput={...context,key:job.key,kind:'arrange',instrument:'Vocals',style:'',prompt,
        reference,history:'signed',guide:humMelodyGuide(piano.spans,musicHarmony(project,area.start,form.duration)),hifi:job.hifi}
    progress('Lyria 正在按钢琴旋律编曲并演唱…')
    const result=await requestMusic(input,signal,undefined,{check,progress})
    const mix=await decode(result.file)
    // Once the paid mix is decoded it always goes back to history, even if
    // the selection changes or a later review or correction is cancelled.
    let review=caption('旋律待核对')
    let cues:number[]|undefined
    let repair:Awaited<ReturnType<typeof lockHumSong>>|undefined
    try{
        check()
        const target=job.isolate&&result.version?{mix,version:result.version,spans:piano.spans,
            starts:form.repeat?[0,form.repeat]:[0],origin:area.start}:undefined
        const task={signal,progress,valid:()=>job.valid()}
        let voice:AudioBuffer|undefined
        if(target){
            try{voice=await isolateHumVoice(service,target,task)}
            catch{check()} // A failed extraction can still fall back to a local mix review.
        }
        try{
            const data=await reviewHumMelody(piano.spans,voice??mix,signal,!!voice)
            cues=data.cues
            const label=voice?(data.state==='match'?'主唱旋律吻合':data.state==='mismatch'?'主唱旋律有偏差':'主唱旋律待核对'):'仅核对混音，主唱待确认'
            const count=data.matched+' / '+data.total+' 个音符'
            review=caption(label)+(data.total?' · '+caption(count):'')+
                (data.state==='match'&&Math.abs(data.offset)>=.1?' · '+(data.offset>0?'+':'')+data.offset.toFixed(2)+' s':'')
        }catch{check()}
        check()
        // Never pay to isolate twice. Corrections need the actual lead stem.
        if(voice&&target)repair=await lockHumSong(service,{...target,voice},task)
    }catch{
        review+=' · '+caption('修正未完成，已保留原曲。')
    }
    return {...result,prompt,mix,review,cues,repair,companion:()=>{
        const midi=piano.insert(true)
        if(result.version&&midi.selection.clipId)bindHumTarget(project,result.version,midi.selection.clipId,form.repeat)
        return midi
    }}
}
