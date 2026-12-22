import {WavFile,type AudioData} from '@opendaw/lib-dsp'
import type {StudioService} from '../service/StudioService'
import type {SimpleSelection} from './simple-types'
import {detectStudioPitch,studioMelody,type StudioMidiResult} from './StudioMidi'
import type {PitchSpan} from './StudioMidiPitch'
import {loadInstrument} from './StudioSoundfonts'
import {renderAsset} from './take-audition'

export type HumPiano = {file:File,spans:PitchSpan[],insert:(insideEdit?:boolean)=>StudioMidiResult}

// The soundfont manager deduplicates loads across instruments. Cancelling a
// preview stops this wait without invalidating a shared bank for other tracks.
async function waitForBank(loading:Promise<void>,signal:AbortSignal){
    const {promise,reject}=Promise.withResolvers<void>()
    const abort=()=>reject(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    try{await Promise.race([loading,promise])}
    finally{signal.removeEventListener('abort',abort)}
}

function pianoFile(audio:AudioData,duration:number){
    const {sampleRate,numberOfChannels}=audio
    // PPQN endpoints can round in opposite directions. Fit the print to the
    // requested sample count and taper the cut without moving any attacks.
    const length=Math.round(duration*sampleRate)
    const frames=audio.frames.map(channel=>{
        const data=new Float32Array(length)
        data.set(channel.subarray(0,length))
        const end=Math.min(length,channel.length),fade=Math.min(end,Math.round(.008*sampleRate))
        for(let i=0;i<fade;i++)data[end-1-i]*=i/fade
        return data
    })
    let peak=0
    for(const channel of frames)for(let i=0;i<length;i++)peak=Math.max(peak,Math.abs(channel[i]))
    if(!Number.isFinite(peak)||peak<.00003)
        throw Error('本次选区导出为静音，未提交。请检查片段位置和音源加载状态。')
    const gain=.9/peak
    for(const channel of frames)for(let i=0;i<length;i++)channel[i]*=gain
    const wav=WavFile.encodeInts16({sampleRate,length,numberOfChannels,getChannelData:i=>frames[i]})
    return new File([wav],'Piano.wav',{type:'audio/wav'})
}

/** The source PCM stays in the local pitch worker. Only an isolated dry
 * piano performance is returned for use as a reference. */
export async function prepareHumPiano(service:StudioService,audio:AudioBuffer,area:SimpleSelection,
                                     signal:AbortSignal):Promise<HumPiano>{
    signal.throwIfAborted()
    if(!service.hasProfile)throw Error('请先打开工程。')
    const project=service.project,target={...area},duration=target.end-target.start
    if(project.isRecording())throw Error('请先结束录音。')
    if(!Number.isFinite(duration)||target.start<0||duration<3-1e-7||duration>60+1e-7)
        throw Error('哼唱成歌需要 3 至 60 秒旋律，请调整选区。')
    if(!audio.numberOfChannels||!Number.isFinite(audio.duration)||Math.abs(duration-audio.duration)>.01)
        throw Error('参考音频和选区不一致，请重新选择。')
    const cancel=AbortSignal.any([signal,AbortSignal.timeout(120000)])
    let changed=false
    const watch=project.editing.subscribe(()=>{changed=true})
    const check=()=>{
        signal.throwIfAborted()
        if(changed||!service.hasProfile||service.project!==project)throw Error('工程、速度或片段已变化，请重新转换。')
    }
    try{
        const frames=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i))
        const detected=await detectStudioPitch({frames,sampleRate:audio.sampleRate},cancel)
        check()
        const spans=detected.filter(note=>note.from<duration).map(note=>({...note,until:Math.min(duration,note.until)}))
        if(!spans.length)throw Error('没有检测到稳定音高。请选择清晰的单旋律片段。')
        const melody=studioMelody(project,target,spans,'hum')
        await waitForBank(loadInstrument(project,melody.preset.font),cancel)
        cancel.throwIfAborted()
        check()
        const scratch=project.copy()
        try{
            const {clipId}=melody.write(scratch).selection
            if(!clipId)throw Error('未能创建 MIDI 试听片段。')
            // Keep stereo 16-bit PCM below the 10 MiB inline transport limit.
            const rate=duration*48000*4+44<=10*1024**2?48000:32000
            const print=await renderAsset(scratch,clipId,rate,cancel,[clipId],melody,true)
            cancel.throwIfAborted()
            check()
            const file=pianoFile(print,duration)
            let result:StudioMidiResult|undefined
            return {file,spans:spans.map(note=>({...note})),insert(insideEdit=false){
                if(result)return result
                check()
                if(!melody.current())throw Error('工程、速度或片段已变化，请重新转换。')
                return result=melody.write(project,insideEdit)
            }}
        }finally{scratch.terminate()}
    }finally{watch.terminate()}
}
