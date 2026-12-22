import {platformVersion} from './studio-quote-input.ts'
import type {Project} from '@opendaw/studio-core'
import {AudioRegionBoxAdapter,MetaData} from '@opendaw/studio-adapters'
import {UUID} from '@opendaw/lib-std'
import {LoopableRegion,TimeBase} from '@opendaw/lib-dsp'
import {takeRegion} from './scoring-model'
import {liteTracks} from './lite-track-edit'
import {requestedParts,type HistoryMode} from './lyria-actions'
import {redrawWindow,sameCut,versionWindow,type RedrawWindow} from './StudioRedraw'
import type {SimpleSelection} from './simple-types'
import {projectVersion} from './lyria-portable'
import {readLink,type StemClock} from './lyria-project'
import {audioOrigin,audioOriginKey,type AudioOrigin,type VoiceCheck} from './music-separation'
import {clipSampleSeconds} from './StudioClipTools'

export type MusicSource={
    file?:File,name:string,version?:string,history?:HistoryMode,duration:number,position?:number,
    range?:SimpleSelection,window?:RedrawWindow,cutAt?:number,part?:string,blocked?:string
    audioOrigin?:AudioOrigin,voice?:VoiceCheck,stemClock?:StemClock
}
type Branch={
    version:string,duration:number,placedLength:number,placedOffset:number,history:HistoryMode,
    sample:string,expires:number,part?:string,stemClock?:StemClock
}
type Clip=ReturnType<typeof liteTracks>[number]['clips'][number]

function sameClock(a?:StemClock,b?:StemClock){
    return a===b||!!a&&!!b&&a.length===b.length&&a.every((point,i)=>
        point.source===b[i].source&&point.target===b[i].target)
}

// Compose a native time stretch with the file's existing calibration. Keep this
// on the request, since a second clip can play the same file at another speed.
function stretchedSource(p:Project,r:AudioRegionBoxAdapter,branch:Branch,head:number){
    const markers=r.optWarpMarkers.unwrap().asArray()
    if(markers.length<2||markers.some((m,i)=>i&&(m.seconds<=markers[i-1].seconds||m.position<=markers[i-1].position)))return
    const parent=branch.stemClock??[{source:0,target:0},{source:branch.duration,target:branch.duration}]
    const local=new Set(parent.map(m=>m.target))
    function include(t:number){if(t>0&&t<branch.duration)local.add(t)}
    for(const m of markers)include(head+m.seconds)
    if(p.timelineBox.tempoTrack.enabled.getValue()){
        for(const event of p.timelineBoxAdapter.tempoTrackEvents.unwrap().events.asArray())
            include(head+clipSampleSeconds(p,r,event.position))
    }
    let i=1,j=1,origin=0
    const clock:StemClock=[]
    for(const t of [...local].sort((a,b)=>a-b)){
        while(i<markers.length-1&&markers[i].seconds<t-head)i++
        const a=markers[i-1],b=markers[i]
        const pulse=a.position+(t-head-a.seconds)*(b.position-a.position)/(b.seconds-a.seconds)
        const time=p.tempoMap.ppqnToSeconds(r.offset+pulse)
        if(t===0)origin=time
        const target=time-origin
        while(j<parent.length-1&&parent[j].target<t)j++
        const prev=parent[j-1],next=parent[j]
        const source=prev.source+(t-prev.target)*(next.source-prev.source)/(next.target-prev.target)
        if(!Number.isFinite(target)||!Number.isFinite(source)||target>1200)return
        // Coalesce knots closer than a render tick. Preserve both endpoints.
        if(clock.length&&target-clock.at(-1)!.target<.001){
            if(t<branch.duration)continue
            if(clock.length<2)return
            clock.pop()
        }
        clock.push({source,target})
    }
    if(clock.length<2||clock.length>8192)return
    return {branch:{...branch,stemClock:clock,duration:clock.at(-1)!.target},r,offset:p.tempoMap.ppqnToSeconds(r.position)-origin}
}

const storageKey='flowtu.lyria.handles.v1'
const lifetime=8*3600_000
// Only legacy and cloud handles use tab storage. Signed originals live in the project.
export function timelineSources(storage?:Pick<Storage,'getItem'|'setItem'>){
    const branches=new Map<string,Branch>()
    const validVersion=(id:string)=>platformVersion(id)||/^[a-f0-9-]{36}$/i.test(id)
    const save=()=>{
        if(!storage)return
        const rows=[...branches].filter(([,b])=>b.expires>Date.now()&&validVersion(b.version))
            .map(([id,{version,sample,duration,history,placedOffset,placedLength,expires}])=>
                [id,{version,sample,duration,history,placedOffset,placedLength,expires}])
        try{storage.setItem(storageKey,JSON.stringify(rows))}catch{/* unavailable or full */}
    }
    if(storage)try{
        for(const [id,b] of JSON.parse(storage.getItem(storageKey)??'[]').slice(-32)){
            if(typeof id!=='string'||typeof b?.sample!=='string'||typeof b.version!=='string'||!validVersion(b.version)||
                !['signed','cloud'].includes(b.history)||!(b.expires>Date.now()&&b.expires<=Date.now()+lifetime)||
                ![b.duration,b.placedLength,b.placedOffset].every(Number.isFinite)||
                b.duration<=0||b.placedLength<=0||b.placedOffset<0||b.placedOffset+b.placedLength>b.duration+.01)continue
            const {version,sample,duration,history,placedOffset,placedLength,expires}=b
            branches.set(id,{version,sample,duration,history,placedOffset,placedLength,expires})
        }
        save()
    }catch{/* Malformed or unavailable tab storage must not prevent editing. */}
    function sampleAt(p:Project,id:string,sourceOffset:number){
        const clip=takeRegion(p,id)
        if(!(clip instanceof AudioRegionBoxAdapter)||!clip.isPlayModeNoStretch||
            clip.loopOffset!==0||Math.abs(clip.waveformOffset.getValue()-sourceOffset)>.0001||clip.duration>clip.loopDuration+1)return
        const file=clip.optFile.unwrapOrNull()
        return file&&file.startInSeconds===0?UUID.toString(file.uuid):undefined
    }
    function placed(p:Project,id:string,take:{version?:string,history?:HistoryMode,duration:number,trim:boolean,
        offset?:number,target:number,part?:string,created?:number},sourceOffset=0){
        if(!take.version||projectVersion(take.version)||!take.history||take.history==='off')return
        const sample=sampleAt(p,id,sourceOffset)
        if(!sample)return
        branches.set(id,{sample,version:take.version,history:take.history,duration:take.duration,
            expires:(take.created??Date.now())+lifetime,placedLength:take.trim?take.target:take.duration,
            placedOffset:take.trim?take.offset??0:0,part:take.part})
        if(branches.size>32)branches.delete(branches.keys().next().value!)
        save()
    }
    function signedPart(p:Project,clip:Clip,area:SimpleSelection){
        const r=clip.region
        if(!(r instanceof AudioRegionBoxAdapter)||!(r.loopDuration>0))return
        // A pitch-shifted performance cannot be reconstructed by a time map.
        const plain=r.isPlayModeNoStretch&&r.timeBase===TimeBase.Seconds
        // A slipped clip may use neutral warp markers to pad the source head
        // with silence while keeping its native seconds-based trim boundaries.
        if(!plain&&r.asPlayModeSignalsmith.unwrapOrNull()?.transpose!==0)return
        const file=r.optFile.unwrapOrNull()
        if(!file)return
        const sample=UUID.toString(file.uuid)
        // A split creates another clip ID, but still points at the exact same sample.
        const link=readLink(file.box,true)
        const branch:Branch|undefined=link?{...link,duration:link.stemClock?.at(-1)?.target??link.duration,sample,history:'signed',expires:Infinity}:
            branches.get(clip.id)??[...branches.values()].find(b=>b.sample===sample)
        if(!branch||branch.sample!==sample||branch.expires<=Date.now())return
        const map=p.tempoMap
        const pass=LoopableRegion.locateLoops(r,r.position,r.position+r.duration).next().value
        if(!pass)return
        const origin=map.ppqnToSeconds(pass.rawStart)
        if(pass.rawEnd<r.complete&&(!plain||!sameCut(clip.end-origin,r.box.loopDuration.getValue())))return
        const base=file.startInSeconds+r.waveformOffset.getValue()
        const from=Math.max(clip.start,area.start),to=Math.min(clip.end,area.end)
        if(!(to>from))return
        // Slip can expose silence at either end. Only the requested interval,
        // not the invisible handles, must lie inside the signed recording.
        if(!plain){
            if(r.optWarpMarkers.unwrap().length()<2)return
            const lo=base+clipSampleSeconds(p,r,map.secondsToPPQN(from))
            const hi=base+clipSampleSeconds(p,r,map.secondsToPPQN(to))
            if(!(lo>=-.002&&hi>lo&&hi<=branch.placedLength+.002))return
            return stretchedSource(p,r,branch,branch.placedOffset+base)
        }
        const skip=base+clip.start-origin
        if(!Number.isFinite(skip)||base+from-origin<-.002||base+to-origin>branch.placedLength+.002)return
        return {branch,r,offset:branch.placedOffset+skip}
    }
    function signedWindow(p:Project,area:SimpleSelection,clips:readonly Clip[]){
        const first=clips[0],last=clips.at(-1)
        if(!first||!last)return
        const head=signedPart(p,first,area)
        if(!head)return
        const {branch,offset}=head
        let previous=head.r
        for(let i=1;i<clips.length;i++){
            const clip=clips[i],prev=clips[i-1]
            const next=signedPart(p,clip,area)
            // A cut is reversible only if the project and the source clocks both
            // meet. A moved slice, loop, alternate take or gap needs fresh audio.
            if(!next||next.branch.sample!==branch.sample||next.branch.version!==branch.version||
                next.branch.history!==branch.history||next.branch.duration!==branch.duration||
                !sameClock(next.branch.stemClock,branch.stemClock)||
                next.r.trackBoxAdapter.unwrapOrNull()!==head.r.trackBoxAdapter.unwrapOrNull()||
                next.r.gain.getValue()!==head.r.gain.getValue()||previous.fading.out>0||next.r.fading.in>0||
                !sameCut(prev.end-prev.start,clip.start-prev.start)||
                !sameCut(next.offset,offset+clip.start-first.start))return
            previous=next.r
        }
        const window=versionWindow({...area,clipId:first.id},{...first,end:last.end},{duration:branch.duration,
            placedLength:last.end-first.start,placedOffset:offset})
        if(window)window.parts=clips.map(c=>c.id)
        return window?{branch,window}:undefined
    }
    function matchingClips(area:SimpleSelection,clips:readonly Clip[],allowSignature:boolean){
        const hits=clips.filter(c=>c.start<area.end&&c.end>area.start&&!sameCut(c.end-c.start,area.start-c.start))
        if(area.clipId){
            const anchor=hits.find(c=>c.id===area.clipId)
            if(!anchor)return []
            // Explicit picks still disambiguate parallel takes. Only a range that
            // actually crosses a boundary can include additional signed slices.
            if(!allowSignature||anchor.region.mute||area.start>=anchor.start&&
                (area.end<=anchor.end||sameCut(anchor.end-anchor.start,area.end-anchor.start)))return [anchor]
        }
        return hits.filter(c=>!c.region.mute)
    }
    function find(p:Project,area:SimpleSelection,forLyrics=false):MusicSource|undefined{
        if(area.placement||!(area.end>area.start)||(!area.trackId&&!area.clipId))return
        const row=liteTracks(p).find(r=>area.trackId?r.id===area.trackId:r.clips.some(c=>c.id===area.clipId))
        if(!row)return
        const overlaps=matchingClips(area,row.clips,!forLyrics)
        const clip=overlaps.length===1?overlaps[0]:undefined
        const bound=forLyrics?undefined:signedWindow(p,area,overlaps)
        const part=bound?.branch.part??requestedParts(row.label)[0]
        const muted=row.unit.box.mute.getValue()||!row.track.enabled.getValue()||clip?.region.mute
        const base={name:row.label,part,range:{...area}}
        if(bound&&(!muted||area.clipId)){
            const {window,branch}=bound
            return {...base,version:branch.version,history:branch.history,window,stemClock:branch.stemClock,
                position:window.position,duration:window.duration}
        }
        const window=redrawWindow(p,area,row.clips)
        if(!window)return
        const origin=selected(p,area)?.audioOrigin
        const blocked=muted?'请先取消目标轨或片段的静音，再重绘选区。':!forLyrics&&origin==='lyria-voice'
            ?'请选中完整原曲或打开生成记录，使用签名版本续编人声。':!forLyrics&&part==='Vocals'&&row.clips.some(c=>c.region instanceof AudioRegionBoxAdapter)
            ?'直接重绘人声需要带签名的 Lyria 原版。可先选中器乐片段，再用「添加并提取声部」配器。':undefined
        return {...base,window,position:window.position,duration:window.duration,blocked}
    }
    // A signed edit may address a longer original, with an explicit crop in its own clock.
    function selected(p:Project,area:SimpleSelection,allowSignature=false):MusicSource|undefined{
        if(area.placement||area.start<0||!(area.end>area.start)||!Number.isFinite(area.end))return
        const row=liteTracks(p).find(r=>area.trackId?r.id===area.trackId:r.clips.some(c=>c.id===area.clipId))
        if(!row)return
        const clips=matchingClips(area,row.clips,allowSignature)
        if(!clips.length||clips.some(c=>!(c.region instanceof AudioRegionBoxAdapter)))return
        const origins=clips.map(c=>{
            const file=(c.region as AudioRegionBoxAdapter).optFile.unwrapOrNull()
            return file?audioOrigin(MetaData.read(file.box,audioOriginKey)):undefined
        })
        const origin=origins.find(o=>o?.endsWith('-voice'))??
            (origins.every(o=>o===origins[0])?origins[0]:origins.every(o=>o?.startsWith('lyria-'))?'lyria-mix':undefined)
        const base={name:row.label,range:{...area},audioOrigin:origin}
        if(allowSignature){
            const bound=signedWindow(p,area,clips)
            if(bound){
                const {window,branch}=bound
                return {...base,version:branch.version,history:branch.history,part:branch.part,
                    duration:window.duration,position:window.position,cutAt:window.offset,stemClock:branch.stemClock}
            }
        }
        return {...base,position:area.start,duration:area.end-area.start}
    }
    return {placed,find,selected,clear(){branches.clear();save()},forget(id:string){branches.delete(id);save()},
        expire(version:string){for(const [id,item] of branches)if(item.version===version)branches.delete(id);save()}}
}

function tabStorage(){
    try{return globalThis.sessionStorage}catch{return undefined}
}
export const studioSources=timelineSources(tabStorage())
