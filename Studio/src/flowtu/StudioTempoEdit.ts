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
    if(!Number.isFinite(bpm)||bpm<30||bpm>1000)throw Error('速度范围为 30 到 1000 BPM。')
    const first=pickupInfo(p).first
    if(!Number.isSafeInteger(tick)||tick<first||!Number.isSafeInteger(moveTo)||moveTo<first)throw Error('请选择首拍以后的速度点。')
    const adapter=p.timelineBoxAdapter,collection=adapter.tempoTrackEvents.unwrap(),point=tempoEvent(p,tick)
    if(moveTo!==tick){
        if(tick===first||!point)throw Error('首拍和拍号点的位置固定。')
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
    if(!point||tick<=pickupInfo(p).first)throw Error('首拍和拍号不能作为速度点删除。')
    p.editing.modify(()=>point.box.delete(),true)
}
