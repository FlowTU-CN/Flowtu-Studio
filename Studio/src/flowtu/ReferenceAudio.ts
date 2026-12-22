import {analysisEndpoint, platformFetch} from './studio-transport.mjs'
import {WavFile} from '@opendaw/lib-dsp'
import type {StudioService} from '../service/StudioService'
import type {Score} from './ScoreReview'
import {downbeatsOf,firstSound,planReferenceTake,type DetectedGrid} from './ReferenceGrid'
import {stretchReference} from './ReferenceStretch'

const rate=44100

async function wavForAnalysis(buffer:AudioBuffer){
    let audio=buffer
    if(buffer.sampleRate!==rate||buffer.numberOfChannels>2){
        const ctx=new OfflineAudioContext(Math.min(2,buffer.numberOfChannels),Math.round(buffer.duration*rate),rate)
        const src=ctx.createBufferSource()
        src.buffer=buffer;src.connect(ctx.destination);src.start()
        audio=await ctx.startRendering()
    }
    return WavFile.encodeInts16(audio)
}

async function meter(buffer:AudioBuffer,bpm:number,signal:AbortSignal):Promise<DetectedGrid>{
    signal.throwIfAborted()
    const wav=await wavForAnalysis(buffer)
    signal.throwIfAborted()
    const native=['127.0.0.1','localhost','[::1]'].includes(location.hostname)||
        (location.origin==='https://test0629.flowtu.cn'||import.meta.env.VITE_STUDIO_PRIVATE_ANALYSIS==='1'&&location.protocol==='https:')
    if(native){
        const status=await platformFetch(analysisEndpoint+'status',{cache:'no-store',signal})
            .then(r=>r.ok?r.json():null).catch(()=>null)
        if(status?.['beat-calibration']){
            const result=await platformFetch(analysisEndpoint+'beat-calibration',{method:'POST',body:wav,signal,headers:{'Content-Type':'audio/wav'}})
                .then(r=>r.ok?r.json():null).catch(()=>null)
            if(result&&Array.isArray(result.beats)&&Array.isArray(result.downbeats))return result
        }
    }
    signal.throwIfAborted()
    // The guest version analyzes locally. Never send reference audio to a
    // remote analysis service in the absence of the private host.
    const worker=new Worker(new URL('./analysis/tempo-detection.worker.js',import.meta.url),{type:'module'})
    let abort:()=>void
    try{
        return await new Promise<DetectedGrid>((resolve,reject)=>{
            abort=()=>reject(signal.reason)
            signal.addEventListener('abort',abort,{once:true})
            worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data)
            worker.onerror=()=>reject(Error('拍点分析器加载失败'))
            worker.postMessage({wav,bpm},[wav])
        })
    }finally{
        signal.removeEventListener('abort',abort!)
        worker.terminate()
    }
}

export async function detectReference(service:StudioService,file:Blob,bpm:number,signal:AbortSignal){
    const buffer=await service.audioContext.decodeAudioData(await file.arrayBuffer())
    return {...await meter(buffer,bpm,signal),attack:firstSound(buffer,.1)}
}

function phaseShift(audio:AudioBuffer,seconds:number,limit=Infinity){
    const rate=audio.sampleRate,frames=Math.round(seconds*rate)
    const length=Math.min(audio.length-frames,Math.round(limit*rate))
    if(!frames&&length===audio.length)return audio
    const adjusted=new AudioBuffer({sampleRate:rate,length,numberOfChannels:audio.numberOfChannels})
    for(let i=0;i<audio.numberOfChannels;i++){
        const out=adjusted.getChannelData(i)
        out.set(audio.getChannelData(i).subarray(Math.max(0,frames),frames+length),Math.max(0,-frames))
        if(frames>0){
            const fade=Math.min(length,Math.round(.003*rate))
            for(let j=0;j<fade;j++)out[j]*=j/fade
        }
    }
    return adjusted
}

export async function alignReference(service:StudioService,audio:AudioBuffer,score:Score,signal:AbortSignal,
    progress:(s:string)=>void,sourceAttack?:number):Promise<{buffer:AudioBuffer,file?:Blob,offset?:number,stemClock?:import('./lyria-project').StemClock,summary:string}>{
    const heard=await meter(audio,score.bpm,signal)
    signal.throwIfAborted()
    const surplus=audio.duration-score.end
    const attack=sourceAttack!==undefined&&surplus>.45?firstSound(audio,surplus+.1):undefined
    const plan=planReferenceTake(score,heard,audio.duration,sourceAttack,attack)
    if(!plan)return {buffer:audio,summary:'重拍或拍号不确定，按选区起点放置，请试听'}
    // A pure crop keeps the original file, signature and source-clock offset.
    // This also keeps future separation and redraw on the exact audible window.
    const crop=!plan.stretch&&plan.offset>=0
    const shifted=phaseShift(audio,plan.offset,crop?score.end:Infinity)
    let buffer=shifted
    if(plan.stretch){
        progress('正在按小节线校正速度，保持音高…')
        buffer=await stretchReference(service,shifted,plan.markers,signal)
    }
    signal.throwIfAborted()
    const file=crop?undefined:new Blob([WavFile.encodeFloats(buffer)],{type:'audio/wav'})
    const details=(plan.stretch?'保调变速 · ':'')+score.bpm+' BPM · '+score.meter
    progress('正在复测新轨重拍…')
    const measured=buffer!==audio?await meter(buffer,score.bpm,signal).catch(()=>undefined):heard
    signal.throwIfAborted()
    // A detector may miss the very first onset at sample zero. Report actual
    // observed bar errors only; don't promote a planned correction to a pass.
    const expected=downbeatsOf(score).filter(t=>t<buffer.duration)
    const errors=measured?.downbeats.filter(t=>t<score.end&&t>=0)
        .map(t=>Math.min(...expected.map(b=>Math.abs(t-b))))??[]
    const worst=Math.max(...errors)
    const verified=measured&&(measured.confidence??1)>=.45&&errors.length>=Math.max(1,Math.ceil(expected.length*.6))&&
        worst<=Math.min(.075,8.4/score.bpm)
    const check=verified?'复核 '+errors.length+' 个重拍，最大偏差 '+Math.round(worst*1000)+' ms':'重拍复核未通过，请试听'
    const stemClock=plan.stretch&&plan.offset>=0
        ?plan.markers.map(p=>({source:plan.offset+p.source,target:p.target})):undefined
    return {buffer:crop?audio:buffer,file,offset:crop?plan.offset:undefined,stemClock,summary:details+' · '+check}
}
