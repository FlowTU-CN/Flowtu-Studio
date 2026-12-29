import {UUID} from '@opendaw/lib-std'
import {InstrumentFactories,MetaData,TrackBoxAdapter} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import type {Project} from '@opendaw/studio-core'
import {liteTracks} from './lite-track-edit'
import {assignStudioTint} from './StudioPalette'
import {placeAudio,prepareFlowDeckAudio} from './media-import'
import {assignEffects,type EffectItem} from './sfx-plan'

const origin='flowtu:studio:sfx-lane:v1'

export function effectTracks(project:Project,items:EffectItem[]){
    const assignments=assignEffects(items)
    const planned=Array.from(assignments.values(),a=>a.lane)
    async function insert(service:StudioService,event:EffectItem,file:File,valid:()=>boolean){
        const assignment=assignments.get(event.eventId)
        if(!assignment||!valid())throw Error('请从音效记录重新加入。')
        const sample=await prepareFlowDeckAudio(service,event.name,file)
        if(!valid()||service.project!==project)throw Error('工程已变化，音效已保存在记录中。')
        const lane=assignment.lane
        const map=project.tempoMap
        const position=Math.round(map.secondsToPPQN(event.startMs/1000))
        const end=Math.round(map.secondsToPPQN((event.startMs+event.durationMs)/1000))
        if(!Number.isSafeInteger(end)||end>0x7fffffff||end<=position)throw Error('音效超过时间线范围。')
        const length=Math.min(sample.duration,map.intervalToSeconds(position,end))
        if(!(length>0))throw Error('音效时长无效。')
        // 生成顺序由供应商决定。后面的轨道先返回时，仍在其上方补回预排的轨道。
        const order=new Map<string,number>(liteTracks(project).map(row=>[row.id,row.unit.box.index.getValue()]))
        const next=planned.slice(planned.indexOf(lane)+1).find(l=>l.trackId&&order.has(l.trackId))
        const before=next?.trackId?order.get(next.trackId):undefined
        const id=project.editing.modify(()=>{
            const unit=project.api.createInstrument(InstrumentFactories.Tape,{name:lane.label})
            assignStudioTint(project,unit.audioUnitBox)
            MetaData.store(unit.trackBox,lane.kind,origin)
            if(before!==undefined)project.api.placeAudioUnit(unit.audioUnitBox,before)
            const track=project.boxAdapters.adapterFor(unit.trackBox,TrackBoxAdapter)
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
