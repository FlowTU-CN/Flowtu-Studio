import type {Project} from '@opendaw/studio-core'
import type {SimpleSelection} from './simple-types'

export const areaBars=[1,2,4,8] as const
// Work in pulses so a fixed number of measures survives tempo and meter changes.
export function barSpan(p:Project,seconds:number,count:number) {
    if(!Number.isFinite(seconds)||!Number.isInteger(count)||count<1||count>32)throw Error('选区长度无效')
    const map=p.tempoMap, meter=p.timelineBoxAdapter.signatureTrack
    const from=Math.round(map.secondsToPPQN(Math.max(0,seconds)))
    let to=from
    for(let i=0;i<count;i++)to+=meter.barLengthAt(to)
    return {start:map.ppqnToSeconds(from),end:map.ppqnToSeconds(to)}
}

type AreaClip=Pick<SimpleSelection,'start'|'end'> & {id:string}

/** A point places the playhead. A hit clip retains its own bounds for clip tools.
 * Near a cut the nearest grid line may be on the following clip. */
export function clickTarget(at:number,clip?:AreaClip,hit=at) {
    if(!clip)return {start:at,end:at,seek:at}
    const {start,end}=clip
    return {start,end,seek:Math.max(start,at>=end?hit:at)}
}

/** Match in native units, including clips whose seconds-based end is a fractional pulse. */
export function coveringClip<T extends AreaClip>(p:Project,clips:readonly T[],start:number,end:number,preferred?:string):T|undefined {
    const tick=(t:number)=>Math.round(p.tempoMap.secondsToPPQN(t))
    const from=tick(start),to=tick(end)
    let match:T|undefined, ambiguous=false
    for(const clip of clips){
        if(tick(clip.start)>from || tick(clip.end)<to)continue
        if(clip.id===preferred)return clip
        if(match)ambiguous=true
        match=clip
    }
    return ambiguous?undefined:match
}

/** Length presets and manual resizing refer to the same lane. A blank destination
 * stays non-destructive even if the requested length reaches the next clip. */
export function resizeArea<T extends AreaClip>(p:Project,selection:SimpleSelection,clips:readonly T[],playhead:number,bars:number){
    const selected=selection.end>selection.start
    const {start,end}=barSpan(p,selected?selection.start:playhead,bars)
    const clip=selection.placement?undefined:coveringClip(p,clips,start,end,selection.clipId)
    const placement=selected?selection.placement:!selection.trackId?'footer':clip?undefined:'insert'
    return {start,end,clip,placement} as const
}

export function areaTime(value:number) {
    const ms=Math.round(Math.max(value,0)*1000)
    const fraction=String(ms%1000).padStart(3,'0').replace(/0+$/,'')
    return Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+(fraction?'.'+fraction:'')
}
export function areaDescription(p:Project,s:SimpleSelection) {
    const {start,end}=s
    const bars=areaBars.find(n=>Math.abs(barSpan(p,start,n).end-end)<.0001)
    return {time:areaTime(start)+' – '+areaTime(end),bars,length:bars?bars+' 小节':Number((end-start).toFixed(3))+' 秒'}
}
