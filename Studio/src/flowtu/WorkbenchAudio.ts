import type {StudioService} from '../service/StudioService'
import type {Project} from '@opendaw/studio-core'
import {NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import {LoopableRegion} from '@opendaw/lib-dsp'
import {renderAsset} from './take-audition'
import {liteTracks} from './lite-track-edit'
import type {SimpleSelection} from './simple-types'

// Match the local inline limit without modifying playback or project media.
function pcmFormat(duration:number) {
    const channels=duration<=109?2:1
    const available=(10*1024**2-44)/(2*channels*duration)
    const rate=[48000,44100,32000,24000,22050,16000].find(n=>n<=available)??16000
    return {channels,rate}
}

function selectedClips(p:Project,selection:SimpleSelection){
    if(selection.placement||!(selection.clipId||selection.trackId)||!(selection.start>=0&&selection.end>selection.start&&Number.isFinite(selection.end)))return
    const track=liteTracks(p).find(row=>selection.trackId?row.id===selection.trackId:row.clips.some(c=>c.id===selection.clipId))
    if(!track)return
    // A single clicked region must never include a second, overlapping take. An explicit
    // multi-clip range is confined to this lane and excludes muted material.
    const clips=track.clips.filter(c=>c.start<selection.end&&c.end>selection.start&&(
        selection.clipId ? c.id===selection.clipId : !c.region.mute
    ))
    return clips.length?{track,clips}:undefined
}

// Only describe a MIDI source here. Its sound is rendered on demand from the current
// instrument, not assigned an audio signature or inserted into the user's project.
export function midiReference(p:Project,selection:SimpleSelection){
    const hit=selectedClips(p,selection)
    if(!hit||!hit.clips.every(c=>c.region instanceof NoteRegionBoxAdapter))return
    return {midi:true as const,name:hit.track.label,position:selection.start,
        duration:selection.end-selection.start,range:{...selection}}
}

type Clips=ReturnType<typeof liteTracks>[number]['clips']
async function renderSelection(p:Project,clips:Clips,rate:number,signal:AbortSignal,start:number,end:number){
    // An offline seek does not replay earlier note-on events. Warm up only from
    // notes that are still held, then discard all samples before the selection.
    let from=start
    for(const {region} of clips){
        if(!(region instanceof NoteRegionBoxAdapter)||region.position>=start||region.complete<=start||region.loopDuration<=0)continue
        const pass=LoopableRegion.locateLoops(region,start,start+1).next().value
        if(!pass)continue
        const notes=region.optCollection.unwrapOrNull()?.events.asArray()??[]
        for(const event of notes){
            const onset=pass.rawStart+event.position
            if(onset>=start)break
            if(event.velocity&&event.chance&&pass.rawStart+event.complete>start)
                from=Math.min(from,Math.max(region.position,onset))
        }
    }
    const parts=clips.map(c=>c.id)
    if(!parts.length)throw Error('选区中没有可用片段，请重新选择。')
    const audio=await renderAsset(p,parts[0],rate,signal,parts,{start:from,end},true)
    signal.throwIfAborted()
    if(from===start)return audio
    const skip=Math.round(p.tempoMap.intervalToSeconds(from,start)*audio.sampleRate)
    return {sampleRate:audio.sampleRate,frames:audio.frames.map(channel=>channel.subarray(skip))}
}

// Render just this selection on an isolated project copy. Export interleaved 16-bit PCM.
export async function selectedReference(service:StudioService,selection:SimpleSelection,allowShort=false,signal?:AbortSignal,pad:'start'|'end'='end'):Promise<File>{
    if(!service.hasProfile||(!selection.clipId&&!selection.trackId))throw Error('请先在一条器乐轨道上选择片段。')
    const p=service.project
    const clips=selectedClips(p,selection)?.clips
    if(!clips?.length)throw Error('选区中没有可用片段，请重新选择。')
    const start=Math.max(0,Math.round(p.tempoMap.secondsToPPQN(selection.start)))
    const end=Math.round(p.tempoMap.secondsToPPQN(selection.end))
    const duration=p.tempoMap.intervalToSeconds(start,end)
    if(allowShort){
        if(duration<.05||duration>307.001)throw Error('请在本轨上选择 0.05 至 307 秒的音频。')
    }else if(duration<2.999 || duration>307.001)throw Error('请在一条器乐轨道上选择 3 至 307 秒。')
    const {channels,rate}=pcmFormat(duration)
    const timeout=AbortSignal.timeout(90000)
    const audio=await renderSelection(p,clips,rate,signal?AbortSignal.any([signal,timeout]):timeout,start,end)
    if(!service.hasProfile||service.project!==p)throw Error('工程已切换，请重新选取。')
    return pcmReference(audio.frames,audio.sampleRate,channels,'Selection '+duration.toFixed(1)+'s.wav',allowShort&&duration<2.999?4:0,pad)
}

// A 3-minute uncompressed stereo reference can be much larger than the local
// transport budget. Encode a smaller copy locally, never replace the original.
export async function compactReference(input:File,audio:AudioBuffer,forceWave=false):Promise<File>{
    if(!forceWave&&input.size<=10*1024*1024)return input
    const {channels,rate}=pcmFormat(audio.duration)
    const count=Math.min(channels,audio.numberOfChannels)
    const offline=new OfflineAudioContext(count,Math.round(rate*audio.duration),rate)
    const source=offline.createBufferSource()
    source.buffer=audio
    source.connect(offline.destination)
    source.start()
    const buffer=await offline.startRendering()
    const samples=Array.from({length:count},(_,c)=>buffer.getChannelData(c))
    return pcmReference(samples,buffer.sampleRate,count,input.name.replace(/\.[^.]+$/,'')+' · '+rate/1000+' kHz.wav')
}

function pcmReference(samples:readonly Float32Array[],rate:number,maxChannels:number,name:string,minSeconds=0,pad:'start'|'end'='end'){
    // Continuations need the last note at the join. Other requests retain the onset.
    const channels=Math.min(maxChannels,samples.length),frames=samples[0]?.length??0
    const total=Math.max(frames,Math.ceil(minSeconds*rate)),size=total*channels*2
    const offset=pad==='start'?total-frames:0
    // Chords can exceed full scale on the dry instrument bus. Attenuate this
    // copy once, preserving stereo balance, dynamics and the user's faders.
    const valueAt=(i:number,c:number)=>channels===1&&samples.length>=2?(samples[0][i]+samples[1][i])*.5:samples[c][i]
    let peak=0
    for(let i=0;i<frames;i++)for(let c=0;c<channels;c++){
        const sample=valueAt(i,c)
        if(Number.isFinite(sample))peak=Math.max(peak,Math.abs(sample))
    }
    if(peak<=.00003)throw Error('本次选区导出为静音，未提交。请检查片段位置和音源加载状态。')
    const gain=peak>1?.98/peak:1
    const wav=new ArrayBuffer(44+size),view=new DataView(wav)
    const str=(at:number,t:string)=>{for(let i=0;i<t.length;i++)view.setUint8(at+i,t.charCodeAt(i))}
    const u16=(at:number,n:number)=>view.setUint16(at,n,true)
    const u32=(at:number,n:number)=>view.setUint32(at,n,true)
    str(0,'RIFF');u32(4,36+size);str(8,'WAVEfmt ');u32(16,16);u16(20,1);u16(22,channels)
    u32(24,rate);u32(28,rate*channels*2);u16(32,channels*2);u16(34,16);str(36,'data');u32(40,size)
    for(let i=0;i<frames;i++)for(let c=0;c<channels;c++){
        const sample=valueAt(i,c)
        const v=Number.isFinite(sample)?sample*gain:0
        view.setInt16(44+((i+offset)*channels+c)*2,Math.round(v*(v<0?32768:32767)),true)
    }
    return new File([wav],name,{type:'audio/wav'})
}

// Render the selection plus musical handles on ONE lane. Other tracks are
// analysed locally and conveyed as musical features, never mixed into the stem.
export async function redrawReference(service:StudioService,window:import('./StudioRedraw').RedrawWindow,signal:AbortSignal){
    const p=service.project,map=p.tempoMap
    const start=Math.round(map.secondsToPPQN(window.position))
    const end=Math.round(map.secondsToPPQN(window.position+window.duration))
    const {rate,channels}=pcmFormat(window.duration)
    const ids=new Set(window.parts)
    const clips=liteTracks(p).flatMap(row=>row.clips.filter(c=>ids.has(c.id)))
    if(clips.length!==ids.size)throw Error('已选择的音频发生变化，请重新确认。')
    const audio=await renderSelection(p,clips,rate,signal,start,end)
    signal.throwIfAborted()
    if(!service.hasProfile||service.project!==p)throw Error('工程已切换，请重新选择。')
    return pcmReference(audio.frames,audio.sampleRate,channels,'Selection with context.wav')
}


// Print the instrument locally at full resolution. Never pad short selections
// or downsample them to fit the AI reference transport budget.
export async function renderMidiSelection(p:Project,area:SimpleSelection,name:string,signal:AbortSignal){
    const hit=selectedClips(p,area)
    if(!hit||!hit.clips.every(c=>c.region instanceof NoteRegionBoxAdapter))throw Error('请选择 MIDI 片段。')
    const from=Math.max(0,Math.round(p.tempoMap.secondsToPPQN(area.start)))
    const to=Math.round(p.tempoMap.secondsToPPQN(area.end))
    if(to<=from)throw Error('请选取有时长的 MIDI 片段。')
    const audio=await renderSelection(p,hit.clips,48000,signal,from,to)
    signal.throwIfAborted()
    return pcmReference(audio.frames,audio.sampleRate,2,name+' · 渲染.wav')
}
