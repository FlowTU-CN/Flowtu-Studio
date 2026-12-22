import type {Project} from '@opendaw/studio-core'
import type {SimpleSelection} from './simple-types'

type ClipWindow={id:string,start:number,end:number,region:{readonly mute:boolean}}
export type RedrawWindow={
    // The model clock starts at the beginning of the reference, not at the project origin.
    position:number,duration:number,offset:number,length:number,parts:string[]
}

export function sameArea(a:SimpleSelection,b:SimpleSelection){
    return a.start===b.start && a.end===b.end && a.trackId===b.trackId && a.clipId===b.clipId && a.placement===b.placement
}

/** Two bars either side on the source lane. Cap silence at the ends, allow short
 * clips and sub-beat edits, and keep every trim in seconds on the actual tempo map. */
export function redrawWindow(p:Project,area:SimpleSelection,clips:readonly ClipWindow[]):RedrawWindow|undefined {
    const {start,end,clipId}=area, length=end-start
    if(!(length>0)||start<0||length>300.001||!Number.isFinite(end))return
    const overlaps=(c:ClipWindow)=>c.start<end&&c.end>start
    const live=clips.filter(c=>c.id===clipId||!c.region.mute)
    if(!live.some(c=>overlaps(c)&&(!clipId||c.id===clipId)))return
    const map=p.tempoMap,signature=p.timelineBoxAdapter.signatureTrack
    const walk=(s:number,direction:1|-1)=>{
        let tick=Math.round(map.secondsToPPQN(s))
        for(let i=0;i<2;i++){
            const at=direction<0?Math.max(0,tick-1):tick
            tick=Math.max(0,tick+direction*signature.barLengthAt(at))
        }
        return map.ppqnToSeconds(tick)
    }
    // Reserve a little headroom for PPQN / sample-rate rounding at the 307 s API limit.
    const budget=(306.9-length)/2
    const left=Math.max(0,walk(start,-1),start-budget)
    const right=Math.min(walk(end,1),end+budget)
    const selected=live.find(c=>c.id===clipId)
    const parts=live.filter(c=>c.start<right&&c.end>left&&
        (!selected||c===selected||c.end<=selected.start||c.start>=selected.end))
    const first=Math.max(left,Math.min(start,...parts.map(c=>c.start)))
    const last=Math.min(right,Math.max(end,...parts.map(c=>c.end)))
    const position=map.ppqnToSeconds(Math.round(map.secondsToPPQN(first)))
    return {position,duration:Math.max(3.04,last-position),offset:Math.max(0,start-position),
        length,parts:parts.map(c=>c.id)}
}

// Native audio cuts store duration in Float32 seconds, while the following
// region starts at an integer pulse. Allow only the rounding of that duration.
export function sameCut(duration:number,expected:number){
    return Math.abs(duration-expected)<=Math.max(1e-8,Math.abs(expected)*2**-24)
}

export function versionWindow(area:SimpleSelection,clip:ClipWindow,version:{duration:number,placedOffset?:number,placedLength?:number}){
    const position=clip.start-(version.placedOffset??0)
    const offset=area.start-position,length=area.end-area.start
    if(![position,offset,length,version.duration,clip.end].every(Number.isFinite)||version.duration<=0||
       clip.id!==area.clipId||area.start<clip.start-.002||area.end>clip.end+.002||length<=0||
       Math.abs(clip.end-clip.start-(version.placedLength??version.duration))>.01||
       offset<-.002||offset+length>version.duration+.01)return
    const from=Math.max(0,offset),to=Math.min(version.duration,offset+length)
    if(to<=from)return
    return {position,offset:from,length:to-from,duration:version.duration,parts:[clip.id]}
}

export function redrawGuide(window:RedrawWindow,part:string) {
    const a=window.offset.toFixed(3),b=(window.offset+window.length).toFixed(3)
    return [
        'Edit the selected '+(part?part+' ':'')+'part only. The reference covers '+window.duration.toFixed(3)+' seconds.',
        'Beat zero of the score below is '+a+'s in that reference. Modify only '+a+'s to '+b+'s.',
        'Keep the source tone, groove and timing at both joins. Follow the ensemble harmony and attacks without adding the backing tracks to the result. Return the full reference with the edit in place.'
    ].join(' ')
}


// Adopting a saved take is a new edit. Keep the rendered source offset (e.g. a
// redraw with handles) while anchoring the audible excerpt at the new destination.
export function selectedTake<T extends {start:number,below?:string,duration:number,target:number,trim:boolean,offset?:number}>(
    take:T,area:SimpleSelection):T {
    if(area.end<=area.start)return take
    const offset=take.trim?take.offset??0:0
    const target=Math.min(area.end-area.start,take.trim?take.target:take.duration)
    return {...take,start:area.start,below:area.trackId,offset,target,trim:offset>0||take.duration>target}
}

// Keep a layer's original recording and signature on the same clock. Trimming
// just the playback region lets the right handle reveal the rest of that take.
export function takeMedia<T extends {layer?:boolean,version?:string,trim:boolean,offset?:number,target:number}>(placed:T,saveToAssets:boolean){
    const sourceWindow=!saveToAssets&&(placed.layer||placed.version)&&placed.trim?{offset:placed.offset??0,length:placed.target}:undefined
    return {stored:sourceWindow?{...placed,trim:false}:placed,sourceWindow}
}
