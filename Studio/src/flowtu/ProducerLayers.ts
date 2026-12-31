import type {MusicStatus} from './generation-audio'
import {studioJson, studioRoutes} from './studio-api.ts'
import {WavFile} from '@opendaw/lib-dsp'
import type {StudioService} from '../service/StudioService'
import type {Tone,Note} from './commands'
import type {SimpleSelection} from './simple-types'
import {runCloudTool,requestsVocalLayer,type CloudContext} from './producer-cloud.mjs'
import {projectMusicFetch} from './lyria-portable'
import {originalTime,onProjectClock} from './LyriaCalibration'
import type {StemClock} from './lyria-project'
import {alignReference} from './ReferenceAudio'
import {firstSound,referenceGuide} from './ReferenceGrid'
import {captureScore} from './StudioScoreLock'
import {inspectMusicVoice} from './SmartVoice'
import {compactReference} from './WorkbenchAudio'
import {rejectedStem,recoverStems} from './StemRecovery'
import {localStemHeaders} from './music-separation'
import {readMusicReference} from './generation-audio'
import {sampledTone} from './StudioInstruments'
import {loadInstrument} from './StudioSoundfonts'
import {createStudioMidi} from './StudioMidi'
import {renderAsset} from './take-audition'

type Cloud = {tool:string,instrument:string,prompt:string,gainDb:number}
type Midi = {tone:Tone,notes:Note[],gainDb:number}
type Options = {
    branch?:CloudContext['branch'] & {stemClock?:StemClock}
    prompt:string,bpm:number,key:string,guide:string,tracks:string[],reference:readonly Float32Array[],
    instrumental:boolean,signal:AbortSignal,check:()=>void,progress:(s:string)=>void
    confirmRecovery?:()=>Promise<boolean>
}
type Layer = {id:string,role:string,channels:[Float32Array,Float32Array],gainDb:number}
const rate=48000
const routes={
    'lyria.layer':{provider:'lyria',action:'layer'},
    'mureka.layer':{provider:'mureka',action:'layer'},
    'mureka.separate':{provider:'mureka',action:'separate'},
    'lyria.separate':{provider:'lyria',action:'separate'}
} as const
const instruments=['Drums','Bass','Guitar','Keys','Strings','Synth','Brass','Woodwinds','Percussion','Piano','Flute','FX']

// Never modify decoder, renderer or reference-owned buffers. Fade at the actual
// cut (not after possible right-hand padding), preserving the first attack.
function fit(samples:readonly Float32Array[],offset:number,length:number):Layer['channels'] {
    const start=Math.round(offset*rate)
    const count=Math.min(length,samples[0]?.length-start)
    if(!Number.isSafeInteger(start)||start<0||!(count>0)||samples.length>2)
        throw Error('没有可放入选区的有效声部。')
    const fadeIn=Math.min(Math.floor(count/2),Math.round(rate*.003))
    const fadeOut=Math.min(Math.floor(count/2),Math.round(rate*.012))
    const channels:Layer['channels']=[new Float32Array(length),new Float32Array(length)]
    let peak=0
    channels.forEach((dest,i)=>{
        const source=samples[i]??samples[0]
        dest.set(source.subarray(start,start+count))
        for(let k=0;k<fadeIn;k++)dest[k]*=k/fadeIn
        for(let k=0;k<fadeOut;k++)dest[count-k-1]*=k/fadeOut
        for(let k=0;k<count;k++)peak=Math.max(peak,Math.abs(dest[k]))
    })
    if(!Number.isFinite(peak)||peak<.00003)throw Error('选区内的新声部无有效声音，未修改工程。')
    return channels
}

async function midiLayer(service:StudioService,area:SimpleSelection,midi:Midi,opts:Options,check:()=>void):Promise<Layer>{
    opts.progress('正在工程副本中演奏 MIDI…')
    const copy=service.project.copy()
    try{
        // Use the approved tone itself. A reference to another instrument in
        // the user's full arrangement brief must not change the selected patch.
        const preset=sampledTone(midi.tone,midi.tone)
        if(preset)await loadInstrument(copy,preset.font)
        check()
        const {clipId}=createStudioMidi(copy,area,midi.tone,midi).selection
        if(!clipId)throw Error('未能创建 MIDI 试听片段。')
        const tick=(time:number)=>Math.round(copy.tempoMap.secondsToPPQN(time))
        const audio=await renderAsset(copy,clipId,rate,opts.signal,[clipId],{start:tick(area.start),end:tick(area.end)},true)
        check()
        if(audio.sampleRate!==rate)throw Error('MIDI 渲染采样率不符。')
        return {id:'128',role:'MIDI · '+midi.tone,gainDb:midi.gainDb,channels:fit(audio.frames,0,opts.reference[0].length)}
    }finally{copy.terminate()}
}

function audioBuffer(samples:readonly Float32Array[],length:number,start=0) {
    const buffer=new AudioBuffer({sampleRate:rate,numberOfChannels:samples.length,length})
    samples.forEach((ch,i)=>buffer.getChannelData(i).set(ch.subarray(start,start+length)))
    return buffer
}

async function checkPerformance(channels:Layer['channels'],opts:Options,check:()=>void,vocals:boolean){
    opts.progress(vocals?'正在本机预判人声…':'正在检查新声部是否混入人声…')
    // The detector samples at most 14 windows of 2.88 s. Check the entire
    // selected print in overlapping blocks, not just the start of a long file.
    const size=Math.min(channels[0].length,36*rate)
    for(let start=0;;){
        const voice=await inspectMusicVoice(audioBuffer(channels,size,start),opts.signal)
        check()
        if(vocals&&voice==='vocals')return
        if(!vocals&&voice!=='instrumental')throw Error(voice==='vocals'?
            '新声部可能混入人声，已停止导入。':'无法确认新声部为纯器乐，已停止导入。')
        if(start+size===channels[0].length)break
        start=Math.min(channels[0].length-size,start+size-rate)
    }
    if(vocals)throw Error('未检测到所选声部，未导入。')
}

async function cloudLayer(service:StudioService,area:SimpleSelection,cloud:Cloud,opts:Options,check:()=>void):Promise<Layer>{
    const vocals=cloud.tool==='lyria.layer'&&cloud.instrument==='Vocals'&&requestsVocalLayer(opts.prompt)
    if(!Object.hasOwn(routes,cloud.tool)||!vocals&&!instruments.includes(cloud.instrument))
        throw Error('操作与授权范围不符。')
    const route=routes[cloud.tool as keyof typeof routes]
    const {provider,action}=route
    const source=provider==='lyria'?opts.branch:undefined
    const clock=source?.stemClock
    const length=opts.reference[0].length
    let duration=length/rate,bpm=opts.bpm,branch=source
    let score=captureScore(service.project,area.start,area.end,0)
    if(source&&clock){
        // The parent and its generated stems use absolute original seconds.
        // Convert both endpoints independently, including bends inside the phrase.
        const cutAt=originalTime(clock,source.cutAt)
        const relative=(time:number)=>originalTime(clock,source.cutAt+time)-cutAt
        const span=area.end-area.start
        if(source.cutAt<0||source.cutAt+span>source.duration+.01)throw Error('音源已变化，请重新选择。')
        duration=relative(span)
        bpm=opts.bpm*span/duration
        branch={version:source.version,history:source.history,cutAt,duration:originalTime(clock,source.duration)}
        score={...score,end:duration,bpm,
            beats:score.beats.map(b=>({...b,start:b.start<0?b.start:relative(b.start),end:relative(b.end)})),
            chords:score.chords.map(c=>({...c,start:relative(c.start),end:relative(c.end)}))}
    }
    const signal=opts.signal
    if(vocals&&!branch&&!opts.instrumental)
        throw Error('Lyria 只接受纯器乐参考。人声编辑需要带签名的 Lyria 原版。')
    if(provider==='lyria'&&!branch&&!opts.instrumental&&action==='separate')
        throw Error('Lyria 分轨需要已确认的纯器乐选区。')
    const withAudio=provider==='mureka'||provider==='lyria'&&!branch&&opts.instrumental
    // A referenced Lyria layer is added to the recording and then extracted
    // from that mix by Studio. Both passes share the original sample clock.
    const linkedLayer=provider==='lyria'&&action==='layer'&&(withAudio||!!branch)
    let reference:Blob|undefined,referenceDuration:number|undefined,attack:number|undefined
    if(withAudio){
        // Short references are padded only with silence, never neighbouring audio.
        const input=audioBuffer(opts.reference,duration<3?rate*4:length)
        if(action==='layer'&&!linkedLayer)attack=firstSound(input,.1)
        referenceDuration=input.duration
        reference=input.length*4+44<=10*1024*1024?
            new Blob([WavFile.encodeInts16(input)],{type:'audio/wav'}):
            await compactReference(new File([],'Selection.wav'),input,true)
    }
    const name={lyria:'Lyria',mureka:'Mureka'}[provider]
    opts.progress(name+' · '+(action==='separate'?'正在分离选区乐器…':
        linkedLayer?'正在选区原声上添加声部，再提取独立轨道（两次生成）…':
        withAudio?'正在参考选区音频生成独立声部…':'正在按节拍与和弦生成独立声部，仅发送音乐参数与描述…'))
    check()
    const performance=cloud.prompt.trim()||opts.prompt
    const prompt=linkedLayer?performance:
        'Isolated '+cloud.instrument+' only. No vocals, speech, choir or other instruments.\n'+performance
    const timing=branch?.cutAt?'Selected phrase begins at '+branch.cutAt+' s on the supplied recording. All grid times below are relative to that phrase.\n':''
    let recovered=false
    const result=await runCloudTool({...route,instrument:cloud.instrument,prompt,instrumental:!vocals},{
        duration,bpm,key:opts.key,guide:timing+referenceGuide(score)+(clock?'':'\n'+opts.guide),tracks:opts.tracks,
        branch,reference,referenceDuration,instrumentalReference:opts.instrumental,signal,
        send:branch?.history==='signed'?projectMusicFetch(service.project,branch.version):undefined
    }).catch(async error=>{
        if(provider!=='lyria'||action!=='separate'||!rejectedStem(error))throw error
        check()
        const {separation}=await studioJson<Pick<MusicStatus,'separation'>>(
            studioRoutes['music/status'],{signal,headers:localStemHeaders})
        const stems=await recoverStems(separation,[cloud.instrument],[],async()=>{
            // Lyria 的授权不包含另一家供应商的分离费用。仅在确实可补齐时询问。
            if(!opts.confirmRecovery||!await opts.confirmRecovery())throw Error('Lyria 未能分离，未提交 Mureka 补齐。')
            check()
            const buffer=audioBuffer(opts.reference,length<rate*3?rate*4:length)
            const wav=new File([WavFile.encodeInts16(buffer)],'Selection.wav',{type:'audio/wav'})
            return readMusicReference(await compactReference(wav,buffer),true)
        },check,signal,opts.progress)
        const file=stems.get(cloud.instrument)
        if(!file)throw error
        recovered=true
        return {file,stems,offset:0}
    })
    check()
    const file=action==='separate'?result.stems?.get(cloud.instrument):result.file
    if(!file)throw Error('没有收到请求的独立乐器。')
    // Decode at project print rate even on a 44.1 kHz device.
    const bytes=await file.arrayBuffer()
    check()
    const decoder=service.audioContext.sampleRate===rate?service.audioContext:new OfflineAudioContext(2,1,rate)
    let audio=await decoder.decodeAudioData(bytes),offset=result.offset
    check()
    if(audio.numberOfChannels>2||audio.sampleRate!==rate)throw Error('声部格式不正确，已停止导入。')
    if(source&&clock&&!recovered){
        // Warp the complete return once. Crop on the local clock only after
        // alignment so the mix, voice check and audition all hear the same cut.
        audio=await onProjectClock(service,audio,clock,signal)
        check()
        offset=source.cutAt
    }
    // Separation keeps the input sample clock. Re-detecting it as a new
    // performance can incorrectly quantize syncopation or remove a written rest.
    if(action==='layer'&&!linkedLayer){
        opts.progress('正在按选区的实际重拍与变速点对齐新声部…')
        const aligned=await alignReference(service,audio,score,signal,opts.progress,attack)
        check()
        audio=aligned.buffer
        offset=aligned.offset??0
        opts.progress(aligned.summary)
    }
    const channels=fit(Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i)),offset,length)
    await checkPerformance(channels,opts,check,vocals)
    return {id:'127',role:cloud.instrument,gainDb:cloud.gainDb,channels}
}

/** Prepare a single bounded candidate, without adding anything to the user's project. */
export async function buildProducerLayers(service:StudioService,area:SimpleSelection,
    first:{cloud?:Cloud|null,midi?:Midi|null},opts:Options):Promise<Layer[]>{
    const check=()=>{opts.signal.throwIfAborted();opts.check()}
    check()
    if(!first.cloud&&!first.midi)return []
    const n=opts.reference[0]?.length
    if(!n||opts.reference.length!==2||opts.reference[1].length!==n||
        !Number.isFinite(area.start)||area.start<0||!Number.isFinite(area.end)||area.end<=area.start||
        Math.abs(n/rate-(area.end-area.start))>.01)
        throw Error('参考音频和选区不一致，请重新选择。')
    for(const part of [first.midi,first.cloud]){
        if(part&&(!Number.isFinite(part.gainDb)||part.gainDb< -28||part.gainDb>3))throw Error('新声部增益超出范围。')
    }
    // Resolve local rendering first, before spending any external generation credit.
    const midi=first.midi?await midiLayer(service,area,first.midi,opts,check):undefined
    check()
    const cloud=first.cloud?await cloudLayer(service,area,first.cloud,opts,check):undefined
    check()
    return [cloud,midi].filter((part):part is Layer=>part!==undefined)
}
