import {NoteEventBoxAdapter as Note,type NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'

export const limit=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,Math.round(n)))
export const nearest=(tick:number,quantum:number)=>Math.round(tick/quantum)*quantum

// Bound a gesture once for the entire selection. Clamping individual notes
// independently would collapse chord intervals or destroy relative timing.
export function noteDelta(events:readonly Note[],end:number,pitch=0,time=0,length=0){
    let up=127,down=-127,left=-end,right=end,shrink=-end
    for(const n of events){
        up=Math.min(up,127-n.pitch)
        down=Math.max(down,-n.pitch)
        shrink=Math.max(shrink,1-n.duration)
        left=Math.max(left,-n.position)
        right=Math.min(right,end-n.position-n.duration)
    }
    // A note held into the next loop may already exceed the visible grid.
    return {pitch:limit(pitch,down,up),time:limit(time,Math.min(left,0),Math.max(right,0)),
        length:limit(length,shrink,Math.max(right,0))}
}
export function shiftNotes(notes:readonly Note[],delta:ReturnType<typeof noteDelta>){
    for(const n of notes){
        if(delta.pitch)n.box.pitch.setValue(n.pitch+delta.pitch)
        if(delta.time)n.box.position.setValue(n.position+delta.time)
        if(delta.length)n.box.duration.setValue(n.duration+delta.length)
    }
}
export function quantizeNotes(notes:readonly Note[],end:number,quantum:number){
    for(const n of notes){
        const at=limit(nearest(n.position,quantum),0,end-n.duration)
        if(n.position!==at)n.box.position.setValue(at)
    }
}
export function splitNote(n:Note,at:number){
    const end=n.position+n.duration
    if(at<=n.position||at>=end)return
    const copy=n.copyTo({position:at,duration:end-at})
    n.box.duration.setValue(at-n.position)
    return copy
}
export function duplicateOffset(notes:readonly Note[],end:number,quantum:number){
    if(!notes.length)return 0
    let start=end,last=0
    for(const n of notes){start=Math.min(start,n.position);last=Math.max(last,n.position+n.duration)}
    const width=last-start
    if(last+width>end)return 0
    const snapped=Math.ceil(width/quantum)*quantum
    return last+snapped<=end?snapped:width
}

// Store values rather than live box references, so a source can be changed
// or deleted between Copy and Paste without losing its original expression.
export function copyNotes(notes:readonly Note[]){
    const start=notes.reduce((x,n)=>Math.min(x,n.position),Infinity)
    const events=notes.map(({pitch,position,duration,velocity,cent,chance,playCount,playCurve})=>
        ({pitch,position:position-start,duration,velocity,cent,chance,playCount,playCurve}))
    return {start,events,length:events.reduce((x,n)=>Math.max(x,n.position+n.duration),0)}
}
export function pasteNotes(p:Project,region:NoteRegionBoxAdapter,clip:ReturnType<typeof copyNotes>,cursor:number){
    if(cursor<0||cursor+clip.length>region.loopDuration)return []
    return clip.events.map(({playCount,playCurve,...n})=>{
        const box=p.api.createNoteEvent({owner:region.box,...n,position:n.position+cursor})
        box.playCount.setValue(playCount)
        box.playCurve.setValue(playCurve)
        return p.boxAdapters.adapterFor(box,Note)
    })
}
