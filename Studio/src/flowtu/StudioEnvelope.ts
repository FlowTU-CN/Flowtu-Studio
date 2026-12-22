import type {Project} from '@opendaw/studio-core'
import {
    AudioUnitBoxAdapter, ValueRegionBoxAdapter,
    type TrackBoxAdapter, type ValueEventBoxAdapter
} from '@opendaw/studio-adapters'
import type {ValueRegionBox} from '@opendaw/studio-boxes'
import {Interpolation, PPQN, type LoopableRegion} from '@opendaw/lib-dsp'
import {envelopeTrack, ensureEnvelope} from './EnvelopeTools'
import {boundedEnvelopePosition, envelopeLocalPosition} from './envelope'
import {ValueEventEditing} from '../ui/timeline/editors/value/ValueEventEditing'

export type Parameter = 'volume' | 'panning'

export function automationRegions(track?:TrackBoxAdapter) {
    return track?.regions.collection.asArray().filter((r):r is ValueRegionBoxAdapter=>r instanceof ValueRegionBoxAdapter) ?? []
}

export function formatValue(kind:Parameter, value:number) {
    if (kind==='panning') {
        const pan=Math.round(value*200-100)
        return pan ? (pan<0 ? 'L ' : 'R ')+Math.abs(pan)+'%' : '居中'
    }
    const db=AudioUnitBoxAdapter.VolumeMapper.y(value)
    return (Number.isFinite(db) && db>-96 ? (db>.05 ? '+' : '')+db.toFixed(1) : '−∞')+' dB'
}

function editable(project:Project, unit:AudioUnitBoxAdapter) {
    if (!unit.box.isAttached() || project.audioUnitFreeze.isFrozen(unit)) throw new Error('Unfreeze this track first.')
}

// Called inside the same undo step as the point. Fill an uncovered interval without
// trimming an adjacent automation region, changing a loop or touching mirrored data.
function regionAt(project:Project, unit:AudioUnitBoxAdapter, kind:Parameter, at:number) {
    const track=envelopeTrack(project,unit.box,kind)
    const regions=automationRegions(track)
    const existing=regions.find(r=>r.position<=at && at<r.complete)
    if (existing) return existing
    const barEnd=Math.ceil((at+2)/PPQN.Bar)*PPQN.Bar
    if (!track || !regions.length) {
        const {region}=ensureEnvelope(project,unit.box,kind)
        if (at>=region.complete) {
            const last=region.optCollection.unwrap().events.asArray().at(-1)
            region.duration=barEnd
            region.loopDuration=barEnd
            last?.box.position.setValue(barEnd-1)
        }
        return region
    }
    let start=0, end=barEnd, next=Infinity
    for (const region of regions) {
        if (region.complete<=at) start=Math.max(start,region.complete)
        if (region.position>at) next=Math.min(next,region.position)
    }
    for (const lane of unit.tracks.values()) {
        for (const clip of lane.regions.collection.asArray()) end=Math.max(end,Math.ceil(clip.complete))
    }
    end=Math.min(end,next)
    const box=project.api.createTrackRegion(track.box,start,end-start,{
        name:kind==='volume'?'Volume Envelope':'Pan Envelope', hue:kind==='volume'?207:28
    }).unwrap('Could not create automation region.') as ValueRegionBox
    const region=project.boxAdapters.adapterFor(box,ValueRegionBoxAdapter)
    const collection=region.optCollection.unwrap()
    if (region.duration>1) collection.createEvent({
        position:region.duration-1, index:0, interpolation:Interpolation.Linear,
        value:collection.events.asArray()[0]?.value ?? unit.namedParameter[kind].getControlledUnitValue()
    })
    return region
}

export function insertPoint(project:Project, unit:AudioUnitBoxAdapter, kind:Parameter, at:number, value:number) {
    editable(project,unit)
    if (!Number.isFinite(at) || at<0 || !Number.isFinite(value)) throw new Error('Invalid automation point.')
    at=Math.round(at)
    value=Math.max(0,Math.min(value,1))
    return project.editing.modify(()=>{
        const region=regionAt(project,unit,kind,at)
        const local=envelopeLocalPosition(at,region.offset,region.loopDuration)
        const collection=region.optCollection.unwrap()
        // Preserve deliberately paired native nodes, but don't create an invisible pair
        // when the user draws at an existing point's time (including the two anchors).
        const same=collection.events.lowerEqual(local)
        if (same?.position===local) {
            same.box.value.setValue(value)
            return same
        }
        return ValueEventEditing.createOrMoveEvent(collection,local,value)
    },true).unwrap()
}

/** Bound the drag to the visible part of this loop pass and to the adjacent points. */
export function pointMotion(node:ValueEventBoxAdapter, pass:LoopableRegion.LoopCycle) {
    const all=node.collection.unwrap().events.asArray()
    const i=all.indexOf(node), prev=all[i-1]?.position, next=all[i+1]?.position
    const start=pass.resultStart-pass.rawStart, end=pass.resultEnd-pass.rawStart
    const paired=prev===node.position || next===node.position
    return (local:number)=>paired ? node.position : boundedEnvelopePosition(local,end,Math.max(start-1,prev??-1),next)
}

export function updatePoint(project:Project, unit:AudioUnitBoxAdapter, node:ValueEventBoxAdapter,
                            next?:{position:number, value:number}) {
    editable(project,unit)
    if (!node.box.isAttached()) return
    if (next && (next.position===node.position && next.value===node.value)) return
    project.editing.modify(()=>{
        if (!next) return ValueEventEditing.deleteEvent(node.collection.unwrap(),node)
        node.box.position.setValue(next.position)
        node.box.value.setValue(Math.max(0,Math.min(1,next.value)))
    },true)
}
