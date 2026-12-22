import type {StudioService} from '../service/StudioService'
import type {PitchSpan} from './StudioMidiPitch'
import {requestMusic,type MusicInput} from './generation-audio'
import {projects,projectVersion} from './lyria-portable'
import {maxRetakes,vocalPatch,type Correction} from './hum-lock'
import {repairHum} from './HumRepair'

type Target={
    mix:AudioBuffer,voice?:AudioBuffer,version:string,spans:readonly PitchSpan[],starts:number[],origin:number
}
type Job={signal:AbortSignal,valid:()=>boolean,progress:(stage:string)=>void}

function signedSession(service:StudioService,target:Target,job:Job){
    const {signal,progress}=job
    signal.throwIfAborted()
    if(!service.hasProfile)throw Error('请先打开工程。')
    const project=service.project,rate=target.mix.sampleRate
    const check=()=>{
        signal.throwIfAborted()
        if(!service.hasProfile||service.project!==project||!job.valid())
            throw Error('工程或选区已变化，请核对后再创建。')
    }
    check()
    // A saved project may have been recorded on a different audio device.
    // Decode every new stem and replacement on the original mix sample clock.
    const decoder=service.audioContext.sampleRate===rate?service.audioContext:new OfflineAudioContext(2,1,rate)
    const bpm=project.tempoMap.getTempoAt(Math.round(project.tempoMap.secondsToPPQN(target.origin)))
    const common={bpm,key:'',style:'',tracks:[],contextual:false,hifi:false,history:'signed' as const}

    // Keep a candidate's signed parent just long enough to extract its own
    // lead. Neither the singer nor the candidate is a version of the splice.
    async function temporary<T>(input:MusicInput,consume:(audio:AudioBuffer,version?:string)=>Promise<T>){
        check()
        if(!input.parent)throw Error('工程缺少签名原版，请打开包含原版的工程文件。')
        const previous=new Map(projects.get(project))
        const {file,version}=await requestMusic(input,signal,undefined,{check,progress})
        try{
            check()
            const bytes=await file.arrayBuffer()
            check()
            const audio=await decoder.decodeAudioData(bytes)
            check()
            return await consume(audio,version)
        }finally{
            if(projectVersion(version)){
                const assets=projects.get(project),prior=previous.get(version)
                if(prior)assets?.set(version,prior)
                else if(version!==target.version)assets?.delete(version)
            }
        }
    }
    function isolate(parent:string,duration:number){
        return temporary({...common,kind:'isolate',instrument:'Vocals',start:0,duration,parent,
            prompt:'Isolate the original lead singing voice only.'},async audio=>audio)
    }
    let attempts=0
    async function retake(c:Correction){
        check()
        if(attempts>=maxRetakes||!(c.start>=0&&c.end<=target.mix.duration+.002&&c.end-c.start>=.1-1e-7))
            throw Error('选区超出参考音频，请重新选取。')
        attempts++
        progress('正在按 MIDI 修正主唱…')
        // Replacements always use the original signed mix, in song-relative
        // seconds. Never continue from a rejected take or upload local PCM.
        return temporary({...common,...vocalPatch(c),parent:target.version},async(mix,version)=>{
            if(!version||version===target.version)throw Error('工程缺少签名原版，请打开包含原版的工程文件。')
            if(mix.duration+.002<c.end)throw Error('生成结果未覆盖请求区间。')
            progress('正在复核修正后的主唱…')
            const voice=await isolate(version,mix.duration)
            return {mix,voice}
        })
    }
    return {check,retake,originalVoice:()=>{
        progress('提取主唱并核对旋律…')
        return isolate(target.version,target.mix.duration)
    }}
}

export function isolateHumVoice(service:StudioService,target:Target,job:Job){
    return signedSession(service,target,job).originalVoice()
}

export async function lockHumSong(service:StudioService,target:Target,job:Job){
    const session=signedSession(service,target,job)
    const voice=target.voice??await session.originalVoice()
    session.check()
    const result=await repairHum({...target,...job,voice,retake:session.retake})
    session.check()
    return result
}
