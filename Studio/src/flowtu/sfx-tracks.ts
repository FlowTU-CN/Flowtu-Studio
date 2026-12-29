import {UUID} from '@opendaw/lib-std'
import {InstrumentFactories,MetaData,TrackBoxAdapter,TrackType} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import type {Project} from '@opendaw/studio-core'
import {liteTracks} from './lite-track-edit'
import {isAssetLane} from './playback-lanes'
import {assignStudioTint} from './StudioPalette'
import {placeAudio,prepareFlowDeckAudio} from './media-import'
import {assignEffects,fits,millis,reserveEffect,type EffectLane,type EffectItem} from './sfx-plan'

const origin='flowtu:studio:sfx-lane:v1'

// 只有由本功能创建且仍可写的音效轨参与复用。不要按轨名猜测用户素材的用途。
function effectRows(project:Project){
    return liteTracks(project).flatMap(row=>{
        const kind=MetaData.read(row.track.box,origin)
        if((kind!=='ambient'&&kind!=='foley')||row.track.type!==TrackType.Audio||isAssetLane(row.track)||
            !row.track.enabled.getValue()||row.unit.box.mute.getValue()||project.audioUnitFreeze.isFrozen(row.unit))return []
        const windows=row.clips.map(c=>({startMs:millis(c.start),durationMs:millis(c.end)-millis(c.start)}))
        const lane:EffectLane={kind,trackId:row.id,label:row.label,windows}
        return [{row,lane}]
    })
}

export function effectTracks(project:Project,items:EffectItem[]){
    const lanes=effectRows(project).map(entry=>entry.lane)
    const assignments=assignEffects(items,lanes)
    const planned=lanes.filter(l=>!l.trackId)
    async function insert(service:StudioService,event:EffectItem,file:File,valid:()=>boolean){
        const assignment=assignments.get(event.eventId)
        if(!assignment||!valid())throw Error('请从音效记录重新加入。')
        const sample=await prepareFlowDeckAudio(service,event.name,file)
        if(!valid()||service.project!==project)throw Error('工程已变化，音效已保存在记录中。')
        // 下载期间可能发生协作编辑、移动、删除或冻结，落轨前按现有内容复查。
        const rows=effectRows(project)
        let target=rows.find(r=>r.row.id===assignment.lane.trackId)
        if(assignment.lane.trackId&&(!target||!fits(target.lane,event))){
            // 保留同批其他事件的预留位置，不能移动用户已有的片段。
            const available=rows.map(r=>{
                const reserved=lanes.find(l=>l.trackId===r.row.id)
                return {...r.lane,windows:[...r.lane.windows,...(reserved?.windows??[])]}
            })
            assignment.lane=reserveEffect(available,event)
            target=rows.find(r=>r.row.id===assignment.lane.trackId)
            if(!target)planned.push(assignment.lane)
        }
        const lane=assignment.lane
        const map=project.tempoMap
        const position=Math.round(map.secondsToPPQN(event.startMs/1000))
        const end=Math.round(map.secondsToPPQN((event.startMs+event.durationMs)/1000))
        if(!Number.isSafeInteger(end)||end>0x7fffffff||end<=position)throw Error('音效超过时间线范围。')
        const length=Math.min(sample.duration,map.intervalToSeconds(position,end))
        if(!(length>0))throw Error('音效时长无效。')
        // 生成顺序由供应商决定。后面的轨道先返回时，仍在其上方补回预排的轨道。
        const next=planned.slice(planned.indexOf(lane)+1).find(l=>l.trackId)
        const before=next&&rows.find(r=>r.row.id===next.trackId)?.row.unit.box.index.getValue()
        const id=project.editing.modify(()=>{
            let track=target?.row.track
            if(!track){
                const unit=project.api.createInstrument(InstrumentFactories.Tape,{name:lane.label})
                assignStudioTint(project,unit.audioUnitBox)
                MetaData.store(unit.trackBox,lane.kind,origin)
                if(before!==undefined)project.api.placeAudioUnit(unit.audioUnitBox,before)
                track=project.boxAdapters.adapterFor(unit.trackBox,TrackBoxAdapter)
            }
            // 使用明确的源窗口和工程起点，禁止自动向后避让、覆盖或交叉淡化相邻片段。
            const region=placeAudio(project,track,event.name,sample,position,undefined,undefined,{offset:0,length})
            const extent=project.timelineBox.durationInPulses
            if(region.complete>extent.getValue())extent.setValue(Math.ceil(region.complete))
            return UUID.toString(track.uuid)
        },true).unwrap()
        lane.trackId=id
    }
    return {assignments,insert}
}
