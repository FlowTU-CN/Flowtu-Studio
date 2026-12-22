import {LoopableRegion, PPQN} from '@opendaw/lib-dsp'
import {AudioRegionBoxAdapter, MetaData, NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import type {Note} from './commands'
import {liteTracks} from './lite-track-edit'
import type {SimpleSelection} from './simple-types'
import {renderAsset} from './take-audition'
import {takeRegion} from './scoring-model'
import {performanceNotes} from './StudioMidiRevision'
import {pickupInfo} from './StudioConductor'
import {readChordTrack} from './StudioChordTrack'
import {chordInfo, interpretHarmony, spellings, type StudioChord} from './StudioHarmonyMusic'
import type {AnalysisInput, SourceAudio, Spectrum, PartSummary} from './StudioHarmonyDSP'

export type StudioHarmony={
    start:number; end:number; bpm:number; projectBpm:number; meter:string; key:string
    chords:StudioChord[]; melody:Note[]; tracks:string[]; summary:string; surroundings?:string
    confidence:{bpm:number;key:number;chords:number}
}
type Row=ReturnType<typeof liteTracks>[number]
const instruments:[RegExp,string][]=[
    [/鼓|打击|drum|percussion|kick|snare/i,'Drums'], [/人声|主唱|歌声|vocal/i,'Vocals'],
    [/贝斯|低音|bass/i,'Bass'], [/钢琴|和弦|键盘|keys|piano|chord/i,'Keys'],
    [/吉他|guitar/i,'Guitar'], [/合成器|主音|synth|lead/i,'Synth'], [/弦乐|铺底|strings|pad/i,'Strings']
]
const role=(r:Row)=>instruments.find(([re])=>re.test(r.label))?.[1]??(r.clips[0]?.region instanceof NoteRegionBoxAdapter?'MIDI':'Audio')
const percussive=(r:Row)=>role(r)==='Drums'
const Q=PPQN.Quarter
const round=(x:number)=>Math.round(x*1000)/1000

function markers(project:Project,start:number,end:number) {
    const points=readChordTrack(project).filter(c=>Number.isFinite(c.at)&&c.at>=0&&chordInfo(c.name))
    return points.flatMap((row,i)=>{
        const next=points[i+1]?.at
        const stop=Math.min(end,next??Infinity,row.end??next??row.at+project.timelineBoxAdapter.signatureTrack.barLengthAt(row.at))
        if(row.at>=end||stop<=Math.max(start,row.at))return []
        return [{name:row.name,beat:(Math.max(start,row.at)-start)/Q,until:(stop-start)/Q,confidence:1}]
    })
}

// Include whole neighboring bars and the remainder of a partially selected bar. Keep the
// reference bounded even in scores with exceptionally long measures or very slow tempi.
function listeningWindow(p:Project,first:number,last:number,detectOnly:boolean){
    if(detectOnly)return {lo:first,hi:last}
    const meter=p.timelineBoxAdapter.signatureTrack,tempo=p.tempoMap
    const left=meter.floorToBar(Math.max(0,meter.floorToBar(first)-1))
    const right=meter.getBarInterval(meter.ceilToBar(last)).complete
    return {
        lo:Math.max(left,Math.round(tempo.secondsToPPQN(Math.max(0,tempo.ppqnToSeconds(first)-30)))),
        hi:Math.min(right,Math.round(tempo.secondsToPPQN(tempo.ppqnToSeconds(last)+30)))
    }
}

function partSummary(name:string,{pitchClasses,attacks}:PartSummary) {
    const tones=pitchClasses.map(t=>spellings[t]).join('/')
    const rhythm=attacks.map(t=>Number(t.toFixed(2))).join(',')
    return tones||rhythm?name+(tones?' '+tones:'')+(rhythm?' @'+rhythm:''):''
}

function describeWindow(p:Project,first:number,last:number,target:string,parts:string[],
    harmony:ReturnType<typeof interpretHarmony>,phrase:Note[],from:number,until:number) {
    const lines:string[]=[]
    const changes=(title:string,list:StudioChord[])=>{
        if(list.length)lines.push(title+' '+list.map(c=>c.name).join(' > ')+'.')
    }
    if(target)lines.push('Target '+target+'.')
    changes('Before:',harmony.before.slice(-5))
    changes('Inside:',harmony.chords.slice(0,6))
    changes('After:',harmony.after.slice(0,5))
    const incoming=phrase.filter(n=>n.beat<from).slice(-4).map(n=>n.pitch)
    const outgoing=phrase.filter(n=>n.beat+n.length>until).slice(0,4).map(n=>n.pitch)
    if(incoming.length||outgoing.length)lines.push('Phrase MIDI: '+incoming.join(' ')+' [edit] '+outgoing.join(' ')+'.')
    const ticks=new Set<number>()
    const firstBar=pickupInfo(p).first
    if(firstBar>first&&firstBar<last)lines.push('First downbeat at '+round(p.tempoMap.intervalToSeconds(first,firstBar))+'s.')
    const musicalStart=Math.max(firstBar,first)
    const timeline=p.timelineBoxAdapter
    const bar=timeline.signatureTrack.getBarInterval(first)
    if(first>=firstBar&&first>bar.position)lines.push('Start '+round((first-bar.position)/Q)+
        ' quarter beats into the bar. Next downbeat at '+round(p.tempoMap.intervalToSeconds(first,bar.complete))+'s.')
    for(const m of timeline.signatureTrack.iterateAll())if(m.accumulatedPpqn>musicalStart&&m.accumulatedPpqn<last)ticks.add(m.accumulatedPpqn)
    if(p.timelineBox.tempoTrack.enabled.getValue()){
        for(const e of timeline.tempoTrackEvents.unwrapOrNull()?.events.asArray()??[])
            if(e.position>musicalStart&&e.position<last)ticks.add(e.position)
    }
    if(ticks.size)lines.push('Grid changes: '+[...ticks].sort((a,b)=>a-b).slice(0,5).map(t=>
        round(p.tempoMap.intervalToSeconds(first,t))+'s='+round(p.tempoMap.getTempoAt(t))+'bpm '+timeline.signatureTrack.signatureAt(t).join('/')
    ).join(', ')+'.')
    if(parts.some(Boolean))lines.push('Parts (tones @ attacks in seconds from edit start): '+parts.filter(Boolean).join('; ')+'.')
    return lines.join(' ').slice(0,650)||undefined
}

async function slicesFor(service:StudioService,p:Project,row:Row,lead:boolean,start:number,end:number,signal:AbortSignal){
    const audio:SourceAudio={slices:[],lead,drums:percussive(row)}
    const tempo=p.tempoMap, begin=tempo.ppqnToSeconds(start)
    for(const {region,id} of row.clips){
        signal.throwIfAborted()
        if(!(region instanceof AudioRegionBoxAdapter))continue
        const file=region.optFile.unwrapOrNull()
        const first=Math.max(start,region.position),last=Math.min(end,region.complete)
        if(!file||last<=first)continue
        // Raw, already decoded PCM goes straight to the analysis worker. Bounce only when playback
        // applies time/pitch warping or has a complex loop that cannot use a simple source slice.
        if(!region.isPlayModeNoStretch || region.loopDuration<=0 || (last-first)/region.loopDuration>512){
            const data=await renderAsset(p,id,48000,signal,[id],{start:first,end:last},true)
            audio.slices.push({frames:data.frames,sampleRate:data.sampleRate,at:tempo.ppqnToSeconds(first)-begin,
                duration:tempo.intervalToSeconds(first,last),from:0})
            continue
        }
        const data=file.data.unwrapOrNull()??await service.sampleManager.getAudioData(file.uuid)
        for(const loop of LoopableRegion.locateLoops(region,first,last)){
            const at=tempo.ppqnToSeconds(loop.resultStart)
            const from=file.startInSeconds+region.waveformOffset.getValue()+at-tempo.ppqnToSeconds(loop.rawStart)
            const duration=Math.min(tempo.ppqnToSeconds(loop.resultEnd)-at,file.endInSeconds-from)
            if(duration>0)audio.slices.push({frames:data.frames,sampleRate:data.sampleRate,from,at:at-begin,duration})
        }
    }
    return audio
}

export async function analyzeAudio(input:AnalysisInput,signal:AbortSignal):Promise<Spectrum>{
    signal.throwIfAborted()
    if(!input.tracks.length)return {chroma:new Float32Array(),melody:[],bpm:input.projectBpm,beatConfidence:0}
    // Bound cross-thread copies to the listening window. Never detach the playback buffers.
    const transfer:ArrayBuffer[]=[]
    for(const track of input.tracks)for(const slice of track.slices){
        const start=Math.max(0,Math.round(slice.from*slice.sampleRate))
        const end=start+Math.ceil(slice.duration*slice.sampleRate)+2
        slice.frames=slice.frames.map(channel=>{
            if(typeof SharedArrayBuffer!=='undefined'&&channel.buffer instanceof SharedArrayBuffer)
                return channel.subarray(start,end)
            const samples=new Float32Array(channel.subarray(start,end))
            transfer.push(samples.buffer)
            return samples
        })
        slice.from-=start/slice.sampleRate
    }
    const worker=new Worker(new URL('./StudioHarmony.worker.ts',import.meta.url),{type:'module'})
    let abort:(()=>void)|undefined
    try {
        return await new Promise<Spectrum>((resolve,reject)=>{
            worker.onmessage=e=>resolve(e.data)
            worker.onerror=()=>reject(Error('本机音频分析失败，请缩短选区重试。'))
            abort=()=>reject(signal.reason)
            signal.addEventListener('abort',abort,{once:true})
            worker.postMessage(input,transfer)
        })
    } finally {
        if(abort)signal.removeEventListener('abort',abort)
        worker.terminate()
    }
}

/** Absolute seconds in the project. All chord and melody offsets are local quarter notes.
 * Only generic instrument categories and musical data leave this boundary, never PCM or track names. */
export async function analyzeStudioHarmony(service:StudioService,selection:SimpleSelection,signal?:AbortSignal,detectOnly=false):Promise<StudioHarmony>{
    if(!service.hasProfile)throw Error('请先打开工程。')
    const p=service.project,tempo=p.tempoMap
    const clip=selection.clipId?takeRegion(p,selection.clipId):undefined
    if(selection.clipId&&!clip)throw Error('原片段已移除，请重新选择。')
    const ranged=selection.end>selection.start
    const first=Math.round(!ranged&&clip?clip.position:tempo.secondsToPPQN(selection.start))
    const signature=p.timelineBoxAdapter.signatureTrack
    const musicalStart=Math.max(first,pickupInfo(p).first)
    const last=Math.round(ranged?tempo.secondsToPPQN(selection.end):clip?.complete??musicalStart+signature.barLengthAt(musicalStart)*4)
    const start=tempo.ppqnToSeconds(first), end=tempo.ppqnToSeconds(last)
    if(!Number.isFinite(end-start)||first<0||end<=start||end-start>300.001)
        throw Error('请选择一段不超过 5 分钟的音乐。')
    const timeout=AbortSignal.timeout(85000), cancel=signal?AbortSignal.any([signal,timeout]):timeout
    cancel.throwIfAborted()
    const {lo,hi}=listeningWindow(p,first,last,detectOnly)
    const origin=tempo.ppqnToSeconds(lo),from=(first-lo)/Q,until=(last-lo)/Q
    const rows=liteTracks(p)
    const lead=rows.find(r=>selection.clipId?r.clips.some(c=>c.id===selection.clipId):r.id===selection.trackId)
    if((selection.trackId&&lead?.id!==selection.trackId)||(selection.clipId&&!lead))
        throw Error('工程或选区已变化，请核对后再创建。')
    // Solo is audition state. It must not make the rest of the arrangement disappear from
    // an edit, while disabled and explicitly muted material stays out of the context.
    const solo=detectOnly&&rows.some(r=>r.unit.box.solo.getValue())
    const order=(r:Row)=>r===lead?-10:role(r)==='Vocals'?-3:['Keys','Guitar','Strings','Bass','Drums'].includes(role(r))?-1:0
    const candidates=rows.flatMap(r=>{
        if(detectOnly&&lead&&r!==lead)return []
        if(!(detectOnly&&lead===r)&&(!r.track.enabled.getValue()||r.unit.box.mute.getValue()||
            r.unit.box.volume.getValue()<=-100||solo&&!r.unit.box.solo.getValue()))return []
        const inside=(c:Row['clips'][number])=>c.region.position<last&&c.region.complete>first
        const clips=r.clips.filter(c=>{
            if(c.region.position>=hi||c.region.complete<=lo)return false
            // Neighboring clips on the same lane may inform the entry/exit, never an overlapping take.
            if(r===lead&&selection.clipId&&inside(c))return c.id===selection.clipId&&(detectOnly||!c.region.mute)
            return !c.region.mute
        })
        if(!clips.length)return []
        const here=clips.some(inside)
        return [{...r,clips,here,priority:order(r)+(here?0:5)}]
    }).sort((a,b)=>a.priority-b.priority)
    // Preserve the lead and prefer different musical roles to multiple doubled takes
    // when the project exceeds the per-request analysis budget.
    const covered=new Set<string>()
    for(const row of candidates){
        const name=role(row)
        if(covered.has(name))row.priority+=4
        covered.add(name)
    }
    candidates.sort((a,b)=>a.priority-b.priority)
    const bpm=round(tempo.getTempoAt(musicalStart)),meter=signature.signatureAt(musicalStart).join('/')
    const marked=detectOnly?[]:markers(p,lo,hi)
    const audio:SourceAudio[]=[],audioNames:string[]=[], midi:Note[]=[], tracks:string[]=[], parts:string[]=[]
    let phrase:Note[]=[]
    let changed=false
    const watch=p.editing.subscribe(()=>{changed=true})
    try{
        const target=candidates.find(r=>r.id===lead?.id)
        // A short edit can cover a full split arrangement, including ten separated stems.
        // Keep longer recordings within the existing worker memory budget.
        const compact=!detectOnly&&tempo.intervalToSeconds(lo,hi)<=60
        const maxParts=compact?16:8,maxAudio=compact?12:6
        const selected=target??candidates.find(r=>r.here&&!percussive(r))??candidates[0]
        for(const row of candidates){
            cancel.throwIfAborted()
            const main=row===selected, name=role(row)
            if(!main&&tracks.length>=maxParts)continue
            if(row.clips[0].region instanceof NoteRegionBoxAdapter){
                const part:Note[]=[]
                for(const {region} of row.clips){
                    if(!(region instanceof NoteRegionBoxAdapter)||part.length>=4096)continue
                    part.push(...performanceNotes(region,lo,hi,4096-part.length))
                }
                if(!part.length)continue
                if(!percussive(row)){
                    if(main)phrase=part
                    midi.push(...part.slice(0,Math.max(0,8192-midi.length)))
                }
                if(!detectOnly){
                    const notes=part.filter(n=>n.beat<until&&n.beat+n.length>from).sort((a,b)=>a.beat-b.beat)
                    const pitchClasses=percussive(row)?[]:[...new Set(notes.map(n=>n.pitch%12))].slice(0,4)
                    const attacks=[...new Set(notes.filter(n=>n.beat>=from).map(n=>n.beat))].slice(0,6)
                        .map(beat=>tempo.ppqnToSeconds(lo+beat*Q)-start)
                    parts.push(partSummary(name,{pitchClasses,attacks}))
                }
            } else {
                if(!main&&audio.length>=maxAudio)continue
                const source=await slicesFor(service,p,row,main,lo,hi,cancel)
                if(!source.slices.length)continue
                audio.push(source);audioNames.push(name)
            }
            tracks.push(name)
        }
        const focus=detectOnly?undefined:{from:start-origin,until:end-origin}
        const spectrum=await analyzeAudio({tracks:audio,duration:tempo.intervalToSeconds(lo,hi),projectBpm:bpm,focus},cancel)
        cancel.throwIfAborted()
        if(!service.hasProfile||service.project!==p||changed)throw Error('工程已经变化，请重新选择要分析的音频。')
        for(const [i,part] of (spectrum.parts??[]).entries())parts.push(partSummary(audioNames[i],part))
        const fromSeconds=(s:number)=>Math.max(0,(tempo.secondsToPPQN(origin+s)-lo)/Q)
        if(!phrase.length)phrase=spectrum.melody.map(n=>({beat:fromSeconds(n.from),
            length:fromSeconds(n.until)-fromSeconds(n.from),pitch:n.pitch,velocity:n.velocity}))
        phrase.sort((a,b)=>a.beat-b.beat||b.pitch-a.pitch)
        const melody=phrase.flatMap(n=>{
            const on=Math.max(n.beat,from),off=Math.min(n.beat+n.length,until)
            if(off-on<=.001)return []
            return [{...n,beat:round(on-from),length:round(off-on),velocity:round(n.velocity)}]
        }).filter((n,i,a)=>i===0||n.beat!==a[i-1].beat)
        const raw=MetaData.read(p.rootBox,'flowtu:workbench:key')
        const key=!detectOnly&&typeof raw==='string'&&/^[A-G][#♯b♭]?m?$/.test(raw)?raw:''
        // The default project may enable the lane with an empty event collection.
        const scored=p.timelineBox.tempoTrack.enabled.getValue()&&p.timelineBoxAdapter.tempoTrackEvents.unwrapOrNull()?.events.isEmpty()===false
        const measured=!scored&&!marked.length&&!midi.length&&spectrum.beatConfidence>=.48&&Math.abs(bpm-spectrum.bpm)>1
        const grid:number[]=[0,(hi-lo)/Q]
        // Anchor a free recording to the edit start. For a scored project use the real half-bar
        // grid, including changes of meter and the first partial measure at either cut.
        if(measured){
            const step=signature.barLengthAt(first)/Q/2*bpm/spectrum.bpm
            for(let b=from-step;b>0;b-=step)grid.push(b)
            for(let b=from+step;b<(hi-lo)/Q;b+=step)grid.push(b)
        }else{
            for(let tick=lo;tick<hi;){
                const {position,complete}=signature.getBarInterval(tick)
                const mid=(position+complete)/2
                tick=mid>tick?mid:complete
                if(tick<hi)grid.push((tick-lo)/Q)
            }
        }
        const harmony=interpretHarmony({audio:spectrum,markers:marked,key,notes:midi,grid,fromSeconds,from,until})
        const surroundings=detectOnly?undefined:describeWindow(p,first,last,target?role(target):lead?'empty '+role(lead)+' lane':'',parts,harmony,phrase,from,until)
        const followPerformance=measured&&harmony.chordConfidence<.95
        const clock=followPerformance?spectrum.bpm:bpm
        const confidence={bpm:followPerformance?spectrum.beatConfidence:0,key:harmony.keyConfidence,chords:harmony.chordConfidence}
        const tempoLabel=(followPerformance?'估计 ':'工程 ')+clock+' BPM'
        const keyLabel=key?'调性 '+key:confidence.key?'估计 '+harmony.key:'调性待确认'
        const symbols=harmony.chords.slice(0,8).map(c=>c.name).join(' → ')+(harmony.chords.length>8?' …':'')
        const chordLabel=symbols?(confidence.chords===1?'和弦轨 ':confidence.chords<.52?'和弦推测 ':'和弦 ')+symbols:'暂无稳定和弦'
        return {start,end,bpm:clock,projectBpm:bpm,key:harmony.key,meter,tracks:[...new Set(tracks)],
            melody,chords:harmony.chords,confidence,surroundings,summary:[tempoLabel,keyLabel,chordLabel].join(' · ')}
    }finally{watch.terminate()}
}
