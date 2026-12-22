import {IndexedBox} from '@opendaw/lib-box'
import {mod, UUID} from '@opendaw/lib-std'
import {TimeBase} from '@opendaw/lib-dsp'
import {AudioRegionBoxAdapter, AudioUnitBoxAdapter, NoteRegionBoxAdapter, TrackBoxAdapter, TrackType} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {settleAudioOverlap} from './crossfades'
import {assertAudioEditorRegion} from './editor-audio-actions'
import {copyAssetTo, displayTrack, isAssetLane, playbackLanes} from './playback-lanes'
import {takeRegion} from './scoring-model'
import {studioTrackName} from './track-name'

export function liteTracks(project: Project) {
    return project.rootBoxAdapter.audioUnits.adapters().flatMap(unit => {
        const visible = unit.tracks.values().filter(track =>
            (track.type === TrackType.Audio || track.type === TrackType.Notes) && !isAssetLane(track) && displayTrack(track) === track)
        return visible.map((track,index) => ({
            id: UUID.toString(track.uuid), track, unit, label: studioTrackName(unit,track.type)+(visible.length>1?' · '+(index+1):''),
            clips: playbackLanes(track).flatMap(lane => lane.regions.collection.asArray().flatMap(region =>
                region instanceof AudioRegionBoxAdapter || region instanceof NoteRegionBoxAdapter
                    ? [{id:UUID.toString(region.uuid), region, start:project.tempoMap.ppqnToSeconds(region.position), end:project.tempoMap.ppqnToSeconds(region.complete)}]
                    : [])).sort((a,b) => a.start-b.start)
        }))
    })
}

type Region=AudioRegionBoxAdapter|NoteRegionBoxAdapter
export type TrimEdge='trim-start'|'trim-end'

export function liteTrimBoundary(region:Region,edge:TrimEdge,pulse:number,project?:Project) {
    const end=Math.round(region.complete)
    const left=edge==='trim-start'
    let min=left ? 0 : region.position+1
    let max=left ? end-1 : 0x7fffffff
    // A standard recording can reveal its previously trimmed source. Existing looped clips keep the native loop behavior.
    if(region instanceof AudioRegionBoxAdapter && region.loopOffset+region.duration<=region.loopDuration+.5) {
        if(left) {
            const origin=region.position-region.loopOffset
            min=Math.max(min,origin)
            if(project&&origin>0&&region.isPlayModeNoStretch&&region.timeBase===TimeBase.Seconds&&region.waveformOffset.getValue()>0){
                const map=project.tempoMap
                const earliest=Math.max(0,map.ppqnToSeconds(origin)-region.waveformOffset.getValue())
                min=Math.max(0,Math.ceil(map.secondsToPPQN(earliest)-1e-6))
            }
            if(project&&region.isPlayModeNoStretch&&region.waveformOffset.getValue()<0){
                // Slipping a cut to the right consumes part of the hidden head.
                // Don't expose negative file positions to the direct WASM reader.
                const map=project.tempoMap
                const earliest=map.ppqnToSeconds(origin)-region.waveformOffset.getValue()
                if(earliest>0)min=Math.max(min,Math.ceil(map.secondsToPPQN(earliest)-1e-6))
            }
        }
        else max=Math.min(max,region.position+region.loopDuration-region.loopOffset)
    }
    return Math.round(Math.min(max,Math.max(min,pulse)))
}

export function trimLiteClip(project:Project,region:Region,edge:TrimEdge,pulse:number) {
    const track=region.trackBoxAdapter.unwrap()
    if(region instanceof AudioRegionBoxAdapter) assertAudioEditorRegion(project,region)
    else if(project.audioUnitFreeze.isFrozen(project.boxAdapters.adapterFor(track.audioUnit,AudioUnitBoxAdapter))) throw new Error('Unfreeze this track first.')
    const start=region.position, end=region.complete, offset=region.loopOffset
    const next=liteTrimBoundary(region,edge,pulse,project)
    if(!Number.isFinite(next)) throw new Error('Choose a valid clip boundary.')
    if(next===Math.round(edge==='trim-start'?start:end))return
    project.editing.modify(()=>{
        if(edge==='trim-start') {
            // A source window can start inside the sample even with loopOffset=0.
            // Reveal that head without wrapping to the end of the recording.
            const reveal=region instanceof AudioRegionBoxAdapter&&next<start-offset&&
                region.isPlayModeNoStretch&&region.timeBase===TimeBase.Seconds&&
                offset+region.duration<=region.loopDuration+.5&&region.waveformOffset.getValue()>0
            if(reveal){
                const seconds=project.tempoMap.intervalToSeconds(next,start-offset)
                region.box.waveformOffset.setValue(Math.max(0,region.waveformOffset.getValue()-seconds))
                region.box.loopDuration.setValue(region.box.loopDuration.getValue()+seconds)
            }
            const newOffset=reveal?0:mod(offset+next-start,region.resolveLoopDuration(next))
            region.position=next
            region.duration=end-next
            region.loopOffset=newOffset
        } else if(region instanceof AudioRegionBoxAdapter&&next>end&&
            next===Math.round(start+region.loopDuration-offset)){
            // The pointer is quantized to ticks. Use the exact recording end so
            // a fractional final tick cannot wrap playback to the first sample.
            if(offset===0)region.box.duration.setValue(region.box.loopDuration.getValue())
            else region.duration=region.loopDuration-offset
        } else region.duration=next-start
        if(region instanceof AudioRegionBoxAdapter) settleAudioOverlap(project,region,track)
    },true)
}

export function transferLiteClip(project: Project, id: string, target: TrackBoxAdapter, start: number, copy: boolean) {
    const region = takeRegion(project,id), source = region?.trackBoxAdapter.unwrapOrNull()
    if (!region || !source || !target.box.isAttached() || target.type !== source.type || isAssetLane(target)) throw new Error('Choose a track of the same type.')
    if ([target,source].some(track => project.audioUnitFreeze.isFrozen(project.boxAdapters.adapterFor(track.audioUnit,AudioUnitBoxAdapter)))) throw new Error('Unfreeze this track first.')
    if (!Number.isFinite(start)) throw new Error('Invalid clip position.')
    start = Math.max(0,Math.round(start))
    if (!copy && displayTrack(source) === target && start === region.position) return id
    return project.editing.modify(() => {
        const end = region instanceof AudioRegionBoxAdapter ? region.resolveComplete(start) : start+region.duration
        let lane = target
        if (target.type===TrackType.Notes && target.regions.collection.asArray().some(other => (copy || other !== region) && other.complete > start && other.position < end)) {
            const box = project.api.createNoteTrack(target.audioUnit)
            lane = project.boxAdapters.adapterFor(box,TrackBoxAdapter)
        }
        const placed = copy ? copyAssetTo(region,lane,start) : region
        if (copy) placed.box.mute.setValue(region.mute)
        else {region.box.regions.refer(lane.box.regions); region.position = start}
        if (placed instanceof AudioRegionBoxAdapter) settleAudioOverlap(project,placed,target)
        project.regionSelection.deselectAll(); project.regionSelection.select(placed); project.timelineFocus.focusRegion(placed)
        return UUID.toString(placed.uuid)
    },true).unwrap()
}

export function reorderLiteTrack(project: Project, from: TrackBoxAdapter, to: TrackBoxAdapter, after: boolean) {
    if (from === to) return
    if (from.audioUnit === to.audioUnit) {
        const lanes = liteTracks(project).filter(row => row.unit.box === from.audioUnit).map(row => row.track)
        const slots = lanes.map(lane => lane.indexField.getValue())
        const order = lanes.filter(lane => lane !== from)
        order.splice(order.indexOf(to)+(after ? 1 : 0),0,from)
        project.editing.modify(() => order.forEach((lane,index) => lane.indexField.setValue(slots[index])),true)
        return
    }
    const unit = project.boxAdapters.adapterFor(from.audioUnit,AudioUnitBoxAdapter), index = unit.indexField.getValue()
    const [min,max] = unit.indicesLimit()
    const slot = Math.max(min,Math.min(max,to.audioUnit.index.getValue()+(after ? 1 : 0)))
    if (slot-index < 0 || slot-index > 1) project.editing.modify(() => IndexedBox.moveIndex(project.rootBox.audioUnits,index,slot-index),true)
}
