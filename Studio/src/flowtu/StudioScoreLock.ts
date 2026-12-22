import {analysisEndpoint, platformFetch} from './studio-transport.mjs'
import {PPQN,WavFile} from '@opendaw/lib-dsp'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {readChordTrack} from './StudioChordTrack'
import {pickupInfo} from './StudioConductor'
import {liteTracks} from './lite-track-edit'
import {renderAsset} from './take-audition'
import {chordInfo} from './StudioHarmonyMusic'
import {analyzeAudio} from './StudioHarmony'
import {requestMusic,type MusicInput} from './generation-audio'
import {originalRequest,originalScore,originalInterval,alignSignedAudio} from './LyriaCalibration'
import type {StemClock} from './lyria-project'
import {assessScore,chromaChord,commonOffset,maxPatches,nextPatch,scoreGuide,spliceInside,tones,
    type Interval,type Review,type Score,type ScoreChord} from './ScoreReview'

const rate=44100
const rounded=(s:number)=>Math.round(s*1000)/1000

// Use the timeline (not a re-estimate of the selected instrument) as the authored score.
// Retain fractional offsets for cuts and variable-tempo beat boundaries.
export function captureScore(p:Project,begin:number,end:number,offset:number):Score {
    const clock=p.tempoMap,signature=p.timelineBoxAdapter.signatureTrack,pickup=pickupInfo(p)
    const lo=Math.round(clock.secondsToPPQN(begin)),hi=Math.round(clock.secondsToPPQN(end))
    const seconds=(tick:number)=>clock.ppqnToSeconds(tick)-begin+offset
    const at=Math.max(lo,pickup.first)
    const beats:Score['beats']=[]
    for(let bar=signature.floorToBar(at);bar<hi;bar+=signature.barLengthAt(bar)){
        const [n,d]=signature.signatureAt(bar)
        for(let i=0;i<n;i++){
            const tick=bar+i*PPQN.Bar/d,next=bar+(i+1)*PPQN.Bar/d
            if(next<=lo||tick<pickup.first||tick>=hi)continue
            beats.push({start:seconds(tick),end:seconds(next),down:i===0,bar:signature.toParts(bar).bars+1-pickup.bars})
        }
    }
    const chords=readChordTrack(p).flatMap((c,i,all)=>{
        if(!Number.isFinite(c.at)||c.at<0)return []
        const next=all[i+1]?.at
        const until=Math.min(hi,next??Infinity,c.end??next??c.at+signature.barLengthAt(c.at))
        if(until<=Math.max(lo,c.at))return []
        return [{start:Math.max(offset,seconds(c.at)),end:Math.min(offset+end-begin,seconds(until)),name:c.name}]
    })
    return {start:offset,end:offset+end-begin,chords,beats,bpm:rounded(clock.getTempoAt(at)),meter:signature.signatureAt(at).join('/')}
}

type Bus={base:Float32Array[],original:Float32Array[],gain:number,origin:number}
// Render once. Muted alternatives and the old guitar under the punch must never
// vote on whether its replacement passed. The monitoring solo button is ignored.
async function listeningBus(p:Project,trackId:string|undefined,begin:number,score:Score,signal:AbortSignal):Promise<Bus>{
    const first=Math.max(0,begin-10),last=begin+score.end-score.start+10
    const clock=p.tempoMap
    const start=Math.round(clock.secondsToPPQN(first)),end=Math.round(clock.secondsToPPQN(last))
    const len=Math.round(clock.intervalToSeconds(start,end)*rate)
    const stereo=()=>[new Float32Array(len),new Float32Array(len)]
    const base=stereo(),original=stereo()
    let gain=1
    for(const row of liteTracks(p)){
        if(row.unit.box.mute.getValue()||!row.track.enabled.getValue())continue
        const target=row.id===trackId
        const volume=10**(row.unit.box.volume.getValue()/20)
        if(target)gain=volume
        const ids=row.clips.filter(c=>!c.region.mute&&c.end>first&&c.start<last).map(c=>c.id)
        if(!ids.length)continue
        signal.throwIfAborted()
        const data=await renderAsset(p,ids[0],rate,signal,ids,{start,end},true)
        for(let i=0;i<2;i++){
            const out=(target?original:base)[i],src=data.frames[i]??data.frames[0]
            for(let j=0;j<Math.min(src.length,len);j++)out[j]+=src[j]*(target?1:volume)
        }
    }
    return {base,original,gain,origin:begin-score.start-clock.ppqnToSeconds(start)}
}
function renderReview(bus:Bus,channels:Float32Array[],score:Score){
    const shift=Math.round(bus.origin*rate)
    const lo=Math.round(score.start*rate),hi=Math.round(score.end*rate)
    const frames=bus.base.map((track,i)=>{
        const out=track.slice(),src=channels[i]??channels[0]
        for(let k=0;k<track.length;k++){
            const at=k-shift
            out[k]+=bus.gain*(at>=lo&&at<hi?src[at]:bus.original[i][k])
        }
        return out
    })
    let peak=1,last=Math.min(frames[0].length,hi+shift+rate)
    for(const channel of frames)for(let i=0;i<channel.length;i++){
        peak=Math.max(peak,Math.abs(channel[i]))
        if(Math.abs(channel[i])>.0001)last=Math.max(last,i+1)
    }
    if(peak>1)for(const channel of frames)for(let i=0;i<last;i++)channel[i]/=peak
    return frames.map(f=>f.subarray(0,last))
}
const audioLike=(frames:Float32Array[])=>({sampleRate:rate,length:frames[0].length,numberOfChannels:frames.length,getChannelData:(i:number)=>frames[i]})
const wav=(frames:Float32Array[])=>new Blob([WavFile.encodeInts16(audioLike(frames))],{type:'audio/wav'})

async function measure(bus:Bus,channels:Float32Array[],score:Score,signal:AbortSignal):Promise<Review>{
    const lo=Math.round(score.start*rate),hi=Math.round(score.end*rate)
    const pad=Math.min(Math.floor((hi-lo)/5),Math.ceil(rate*.012))
    if(!channels.some(x=>x.subarray(lo+pad,hi-pad).some(v=>Math.abs(v)>.0005)))
        return {faults:[],uncertain:['选区没有可确认的演奏'],method:'音频检查'}
    const frames=renderReview(bus,channels,score)
    const {origin}=bus
    const host=['127.0.0.1','localhost','[::1]'].includes(location.hostname)||
        (location.origin==='https://test0629.flowtu.cn'||import.meta.env.VITE_STUDIO_PRIVATE_ANALYSIS==='1'&&location.protocol==='https:')
    if(host){
        const get=async (kind:string,body:Blob)=>{
            const response=await platformFetch(analysisEndpoint+kind,{method:'POST',body,signal,headers:{'Content-Type':'audio/wav'}})
            if(!response.ok)throw Error('分析服务暂不可用')
            return await response.json()
        }
        const body=wav(frames)
        const harmony=score.chords.length?await get('chord-analysis',body):{chords:[]}
        const rhythm=await get('beat-calibration',body)
        const chords:ScoreChord[]=harmony.chords.map((c:{start:number,end:number,label:string})=>({
            start:c.start-origin,end:c.end-origin,name:c.label}))
        const timed=(list:number[])=>list.filter(Number.isFinite).map(t=>t-origin)
        const review=assessScore(score,chords,timed(rhythm.beats),timed(rhythm.downbeats))
        if(!score.chords.length)review.method='该段无和弦标记，仅拍点检测'
        if(rhythm.confidence<.45){review.uncertain.push('拍点识别置信度不足');review.faults=review.faults.filter(f=>!!f.expected)}
        return review
    }
    // Anonymous sessions stay in the browser. These are estimates from the actual audio,
    // never copied Chords labels. A missing characteristic tone is inconclusive, not a pass.
    const duration=frames[0].length/rate
    const spec=await analyzeAudio({projectBpm:score.bpm,duration,tracks:[{lead:false,drums:false,
        slices:[{at:0,from:0,duration,frames,sampleRate:rate}]}]},signal)
    const observed:ScoreChord[]=[]
    for(const chord of score.chords){
        if(!chordInfo(chord.name)||chord.name.includes('/'))continue
        const bins=new Float32Array(12)
        for(let i=Math.max(0,Math.ceil((origin+chord.start)*10));i<Math.floor((origin+chord.end)*10);i++)
            for(let j=0;j<12;j++)bins[j]+=spec.chroma[i*12+j]??0
        const name=chromaChord(bins)
        if(name)observed.push({start:chord.start,end:chord.end,name})
    }
    const transients=attackTimes(frames[0]).map(t=>t-origin)
    const result=assessScore(score,observed,transients,transients)
    result.method=score.chords.length?'浏览器音高与起音估计':'该段无和弦标记，仅起音估计'
    // A missing transient (syncopation or a rest) cannot justify another paid request.
    if(spec.beatConfidence<.32||result.faults.some(f=>!f.expected)){
        result.uncertain.push('浏览器无法确认全部拍点')
        result.faults=result.faults.filter(f=>!!f.expected)
    }
    return result
}
function attackTimes(mono:Float32Array){
    const changes:number[]=[],times:number[]=[]
    const step=441
    let prev=0,max=0
    for(let i=0;i+step<=mono.length;i+=step){
        let sq=0
        for(let j=0;j<step;j++)sq+=mono[i+j]**2
        const level=Math.sqrt(sq),flux=level-prev
        changes.push(flux);max=Math.max(max,flux);prev=level
    }
    for(let i=1;i<changes.length-1;i++)if(changes[i]>max*.1&&changes[i]>changes[i-1]&&changes[i]>=changes[i+1])times.push(i*.01)
    return times
}

async function pcm(service:StudioService,file:Blob){
    const decoded=await service.audioContext.decodeAudioData(await file.arrayBuffer())
    if(decoded.sampleRate===rate)return Array.from({length:Math.min(decoded.numberOfChannels,2)},(_,i)=>decoded.getChannelData(i))
    const ctx=new OfflineAudioContext(Math.min(decoded.numberOfChannels,2),Math.round(decoded.duration*rate),rate)
    const src=ctx.createBufferSource();src.buffer=decoded;src.connect(ctx.destination);src.start()
    const audio=await ctx.startRendering()
    return Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i))
}
function align(samples:Float32Array[],reference:Float32Array[]|undefined,range:Interval){
    const offset=reference?commonOffset(reference[0],samples[0],rate,range):0
    if(!offset)return {samples,offset}
    return {offset,samples:samples.map(x=>{
        if(offset>0)return x.slice(offset)
        const y=new Float32Array(x.length-offset);y.set(x,-offset);return y
    })}
}
export function describeReview(result:Review){
    const issues=[...new Set([...result.faults.map(f=>f.reason),...result.uncertain])]
    return issues.length?'待试听 · '+issues.slice(0,3).join('、'):result.method+'通过'
}
type Params={service:StudioService,score:Score,begin:number,trackId?:string,input:MusicInput,reference?:File,clock?:StemClock,
    first:Awaited<ReturnType<typeof requestMusic>>,signal:AbortSignal,progress:(text:string)=>void,valid:()=>boolean}
export async function reviewRedraw({service,score,begin,trackId,input,reference,first,signal,progress,valid,clock}:Params){
    const check=()=>{signal.throwIfAborted();if(!valid())throw Error('工程已变更，已停止自动修正。')}
    check()
    progress('正在复核选区与伴奏的和弦、重拍…')
    const bus=await listeningBus(service.project,trackId,begin,score,signal)
    const base=reference?await pcm(service,reference):undefined
    const {samples,offset}=align(await pcm(service,first.file),base,score)
    if(samples[0].length<Math.round(score.end*rate))throw Error('音频短于选区，无法复核。')
    check()
    // Lock both joins to the actual source. Reuse this same PCM for audition,
    // classification and insertion so that a good repair cannot click on export.
    let edited=!!offset
    if(base&&base[0].length>=Math.round(score.end*rate)){
        for(let c=0;c<samples.length;c++){
            const source=base[c]??base[0]
            const copy=source.slice()
            spliceInside(copy,samples[c],score.start,score.end,rate)
            samples[c]=copy
        }
        edited=true
    }
    let result=await measure(bus,samples,score,signal)
    const attempts:Interval[]=[]
    const initial=describeReview(result)
    let retryFailure=''
    while(attempts.length<maxPatches){
        check()
        const patch=nextPatch(result,attempts)
        if(!patch)break
        attempts.push(patch)
        const from=rounded(begin+patch.start-score.start),to=rounded(begin+patch.end-score.start)
        progress('局部修正 '+attempts.length+'/'+maxPatches+' · '+from+'–'+to+' 秒 · '+patch.reason)
        const note=patch.expected?'Play exactly '+patch.expected+' ('+tones(patch.expected)+'), articulate the correct third and seventh.':'Re-align the attacks precisely to this beat.'
        // Retry from the original reference (or its signed branch), never a
        // failed take. Preserve the ensemble description and authoritative grid.
        const span=originalInterval(patch,clock)
        const guide=[note,scoreGuide(originalScore(score,clock),span),'Only modify '+rounded(span.start)+' to '+rounded(span.end)+' s. Keep the full duration, timbre, groove and transitions. Return only the original part.',input.guide?.split(' Ensemble: ').at(1)].join(' ')
        try{
            const next=await requestMusic(originalRequest({...input,start:patch.start,duration:patch.end-patch.start,guide,
                prompt:note+' '+input.prompt.slice(0,1200)},clock),signal,undefined,service.project)
            check()
            const repairFile=clock?(await alignSignedAudio(service,next.file,next.version,clock,signal)).file:next.file
            const repair=align(await pcm(service,repairFile),base,patch).samples
            const trial=samples.map((x,i)=>{
                const out=x.slice()
                spliceInside(out,repair[i]??repair[0],patch.start,patch.end,rate)
                return out
            })
            progress('复核修正后的混音 · '+from+'–'+to+' 秒')
            const after=await measure(bus,trial,score,signal)
            check()
            if(after.faults.length+after.uncertain.length<result.faults.length+result.uncertain.length&&
                after.uncertain.length<=result.uncertain.length&&after.faults.every(f=>result.faults.some(w=>w.start===f.start&&w.end===f.end))){
                edited=true
                samples.splice(0,samples.length,...trial)
                result=after
            }
        }catch(error){
            check()
            // A failed extra call must not discard an earlier accepted repair.
            retryFailure=error instanceof Error?error.message:'局部修正未完成'
            break
        }
    }
    check()
    const passed=!result.faults.length&&!result.uncertain.length
    const summary=[attempts.length?initial.replace('待试听 · ',''):'',attempts.length?'局部重试 '+attempts.length+' 次':'',
        offset?'对齐 '+rounded(offset*1000/rate)+' ms':'',describeReview(result),retryFailure].filter(Boolean).join(' · ')
    // A composite must not retain a signature for a different audio file.
    return {passed,summary,file:edited?new Blob([WavFile.encodeFloats(audioLike(samples))],{type:'audio/wav'}):first.file,
        version:edited?undefined:first.version}
}
