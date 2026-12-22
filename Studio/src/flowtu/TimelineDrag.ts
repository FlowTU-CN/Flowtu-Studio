/** Decide once, before painting a range or moving a clip. Tiny hand motion
 * must not turn a click into a drag, or a horizontal selection into a move. */
export function waveDrag(dx:number,dy:number){
    const x=Math.abs(dx),y=Math.abs(dy)
    if(x>=4&&x>=y)return 'range'
    if(y>=7&&y>x)return 'move'
    return undefined
}

/** Preserve exact off-grid starts during an essentially vertical transfer. */
export function transferStart(origin:number,proposed:number,dx:number,changeTrack:boolean){
    return changeTrack&&Math.abs(dx)<=8?origin:Math.max(0,proposed)
}

/** Moving down onto a row inserts below it. Moving up inserts above it.
 * This also makes dropping on the centre of an adjacent row unambiguous. */
export function trackDrop(source:number,destination:number){
    if(source<0||destination<0||source===destination)return
    return destination>source?'after':'before'
}

type Span={start:number,end:number}
/** Preserve only a real sub-selection attached to the moved clip. Both spans
 * use the clip's native clock (seconds for recordings, pulses for MIDI). */
export function movedSpan(before:Span,after:Span,area:Span){
    if(!(area.end>area.start)||area.start<before.start-.001||area.end>before.end+.001)return
    const start=Math.max(after.start,after.start+(area.start-before.start))
    const end=Math.min(after.end,after.start+(area.end-before.start))
    return end>start?{start,end}:undefined
}
