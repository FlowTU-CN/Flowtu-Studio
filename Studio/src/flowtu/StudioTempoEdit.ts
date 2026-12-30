import {TempoRange} from '../tempo-range.js'
import {Interpolation,PPQN} from '@opendaw/lib-dsp'
import type {Project} from '@opendaw/studio-core'
import {prepareTempoPoint} from '../ui/timeline/tracks/primary/conductor-points'
import {pickupInfo} from './StudioConductor'

export function tempoEvent(p:Project,tick:number){
    const event=p.timelineBoxAdapter.tempoTrackEvents.unwrap().events.lowerEqual(tick)
    return event?.position===tick?event:undefined
}

export function nearestTempoBeat(p:Project,tick:number){
    const track=p.timelineBoxAdapter.signatureTrack,bar=track.floorToBar(tick)
    const step=PPQN.Bar/track.signatureAt(tick)[1]
    return bar+Math.round((tick-bar)/step)*step
}

// Commit once on release, so even a long drag is a single undo entry. The
// origin holds the calibrated offset. Meter events are managed independently.
export function editTempoPoint(p:Project,tick:number,bpm:number,moveTo=tick,ramp?:boolean){
    if(!Number.isFinite(bpm)||bpm<30||bpm>TempoRange.max)throw Error('速度范围为 30 到 300 BPM。')
    const first=pickupInfo(p).first
    if(!Number.isSafeInteger(tick)||tick<first||!Number.isSafeInteger(moveTo)||moveTo<first)throw Error('请选择首拍以后的速度点。')
    const adapter=p.timelineBoxAdapter,collection=adapter.tempoTrackEvents.unwrap(),point=tempoEvent(p,tick)
    if(moveTo!==tick){
        if(tick===first||!point)throw Error('首拍的速度点位置固定。')
        if(moveTo===first||tempoEvent(p,moveTo))throw Error('这里已经有速度点。')
    }
    const curve=ramp===undefined?undefined:ramp?Interpolation.Curve(.5):Interpolation.None
    p.editing.modify(()=>{
        prepareTempoPoint(adapter,tick)
        if(point){
            if(moveTo!==tick)point.box.position.setValue(moveTo)
            point.box.value.setValue(bpm)
            if(curve)point.interpolation=curve
        }else collection.createEvent({position:tick,index:0,value:bpm,interpolation:curve??Interpolation.None})
        const {minBpm,maxBpm}=p.timelineBox.tempoTrack
        if(bpm<minBpm.getValue())minBpm.setValue(Math.floor(bpm))
        if(bpm>maxBpm.getValue())maxBpm.setValue(Math.ceil(bpm))
        if(tick===first)p.timelineBox.bpm.setValue(bpm)
    },true)
}

export function removeTempoPoint(p:Project,tick:number){
    const point=tempoEvent(p,tick)
    if(!point||tick<=pickupInfo(p).first)throw Error('不能删除首拍的速度点。')
    p.editing.modify(()=>point.box.delete(),true)
}

// A dragged ruler mark keeps its musical tick. Scale the two adjoining
// intervals in seconds and resume the existing clock at the right boundary.
export function moveGridPulse(p:Project, tick:number, seconds:number, bar:boolean) {
    const track=p.timelineBoxAdapter.signatureTrack, clock=p.tempoMap
    if(tick<=pickupInfo(p).first)throw Error('首拍固定，不能移动。')
    const left=bar?track.floorToBar(tick-1):tick-PPQN.Bar/track.signatureAt(tick-1)[1]
    const right=tick+(bar?track.barLengthAt(tick):PPQN.Bar/track.signatureAt(tick)[1])
    const a=clock.ppqnToSeconds(left),b=clock.ppqnToSeconds(tick),c=clock.ppqnToSeconds(right)
    if(!(seconds>a&&seconds<c))throw Error('不能越过相邻的网格线。')
    const t=p.timelineBoxAdapter,events=t.tempoTrackEvents.unwrap()
    const points=[left,tick,right,...events.events.asArray().map(e=>e.position).filter(at=>at>left&&at<right&&at!==tick)]
    const edits=points.map(at=>{
        const value=clock.getTempoAt(at)*(at===right?1:at<tick?(b-a)/(seconds-a):(c-b)/(c-seconds))
        if(!Number.isFinite(value)||value<30||value>TempoRange.max+1e-6)throw Error('移动幅度过大，局部速度须在 30 到 300 BPM 之间。')
        return {at,value,existing:tempoEvent(p,at)}
    })
    p.editing.modify(()=>{
        prepareTempoPoint(t,left)
        for(const {at,value,existing} of edits){
            if(existing)existing.box.value.setValue(value)
            else events.createEvent({position:at,index:0,value,interpolation:Interpolation.None})
        }
        if(left===0)t.box.bpm.setValue(edits[0].value)
    },true)
}
