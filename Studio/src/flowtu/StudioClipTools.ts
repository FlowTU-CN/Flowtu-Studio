import {TimeBase} from '@opendaw/lib-dsp'
import {UUID} from '@opendaw/lib-std'
import {MetaData,type AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import {AudioSignalsmithBox,WarpMarkerBox} from '@opendaw/studio-boxes'
import type {Project} from '@opendaw/studio-core'
import {Pointers} from '@opendaw/studio-enums'
import {settleAudioOverlap} from './crossfades'
import {assertAudioEditorRegion} from './editor-audio-actions'

type Clip=AudioRegionBoxAdapter
export type ClipTool='slip'|'stretch'|'speed'|'pitch'
const invalid='Choose a valid audio value.'
const unsupported='This clip uses a different warp mode.'
const slipGuard='flowtu:slip-guard-v1'

// Match the native renderer, including extrapolation outside the last anchor.
export function clipSampleSeconds(p:Project,r:Clip,tick:number){
    if(r.isPlayModeNoStretch)return p.tempoMap.intervalToSeconds(r.offset,tick)
    const markers=r.optWarpMarkers.unwrap(),local=tick-r.offset
    const list=markers.asArray()
    if(list.length<2)throw Error(unsupported)
    const i=Math.max(0,Math.min(list.length-2,markers.floorLastIndex(local)))
    const a=list[i],b=list[i+1]
    return a.seconds+(local-a.position)*(b.seconds-a.seconds)/(b.position-a.position)
}

export function clipToolState(p:Project,r:Clip){
    const duration=p.tempoMap.intervalToSeconds(r.position,r.complete)
    const measured=r.isPlayModeNoStretch?1:(clipSampleSeconds(p,r,r.complete)-clipSampleSeconds(p,r,r.position))/duration
    // A silence guard uses integer-tick markers with float32 seconds. Don't
    // turn their rounding error into a speed change on the return drag.
    const speed=measured!==1&&neutralGuard(p,r)?1:measured
    const pitch=r.asPlayModeSignalsmith.mapOr(mode=>mode.transpose,0)
    return {duration,speed,pitch}
}

function neutralGuard(p:Project,r:Clip){
    const mode=r.asPlayModeSignalsmith.unwrapOrNull()
    // Endpoint speed alone would miss hand-edited interior warp markers.
    return mode?.transpose===0&&MetaData.read(r.box,slipGuard)===UUID.toString(mode.uuid)&&
        mode.warpMarkers.asArray().every(m=>
            Math.fround(p.tempoMap.intervalToSeconds(r.offset,r.offset+m.position))===m.seconds)
}

function check(p:Project,r:Clip){
    if(r.box.graph!==p.boxGraph||r.optFile.isEmpty()||r.trackBoxAdapter.isEmpty())throw Error('This audio clip is no longer available.')
    if(!r.isPlayModeNoStretch&&r.asPlayModeSignalsmith.isEmpty())throw Error(unsupported)
    if(!(r.duration>0&&r.loopDuration>0))throw Error(invalid)
    if(r.loopOffset+r.duration>r.loopDuration+.001)throw Error('Select a single pass before editing a loop.')
}

// Positive means dragging the waveform to the right, revealing earlier audio.
// At either end allow silence but never drag the last audible sample off the clip.
export function slipLimit(p:Project,r:Clip,deltaSeconds:number){
    check(p,r)
    if(!Number.isFinite(deltaSeconds))throw Error(invalid)
    const {duration,speed}=clipToolState(p,r)
    const before=r.waveformOffset.getValue()+clipSampleSeconds(p,r,r.position)
    const length=r.file.endInSeconds-r.file.startInSeconds
    if(!(length>0&&speed>0&&Number.isFinite(speed)))throw Error(invalid)
    const keep=Math.min(.02,speed*duration*.25,length*.25)
    const min=Math.min(0,(before-length+keep)/speed),max=Math.max(0,duration+(before-keep)/speed)
    return Math.max(min,Math.min(max,deltaSeconds))
}

// Used by both peak painting and commit. The native field stores float32 seconds.
export function slipOffset(p:Project,r:Clip,deltaSeconds:number){
    const delta=slipLimit(p,r,deltaSeconds),old=r.waveformOffset.getValue()
    if(!delta)return old
    const next=Math.fround(old-delta*clipToolState(p,r).speed)
    return Math.abs(next)<1e-7?0:next
}

type Marker={position:number,seconds:number}

// Work in elapsed seconds to avoid changing the source phase at tempo events.
// The warp covers hidden handles as well as the audible part of a split clip.
function retime(p:Project,r:Clip,duration:number,ratio:number){
    const map=p.tempoMap,start=map.ppqnToSeconds(r.position)
    // A moved, trimmed clip can have its hidden start before project zero.
    const pulse=(time:number)=>time<0?-map.secondsToPPQN(-time):map.secondsToPPQN(time)
    const scale=(tick:number)=>ratio===1?tick:pulse(start+map.intervalToSeconds(r.position,tick)*ratio)
    const origin=Math.round(scale(r.offset)),offset=r.position-origin
    const end=map.secondsToPPQN(start+duration)
    const ticks=ratio===1?r.duration:Math.round(end-r.position)
    const loop=Math.max(offset+ticks,Math.round(scale(r.offset+r.loopDuration))-origin)
    if(!Number.isFinite(loop)||ticks<1||r.position+ticks>0x7fffffff||loop>0x7fffffff)throw Error(invalid)
    const points=new Map<number,number>()
    const add=(position:number,seconds:number)=>{
        if(position>=0&&position<=Math.ceil(loop))points.set(position,seconds)
    }
    for(const m of r.optWarpMarkers.unwrapOrNull()?.asArray()??[])
        add(Math.round(scale(r.offset+m.position))-origin,m.seconds)
    const read=(position:number)=>clipSampleSeconds(p,r,ratio===1?origin+position:
        pulse(start+map.intervalToSeconds(r.position,origin+position)/ratio))
    if(p.timelineBox.tempoTrack.enabled.getValue()){
        for(const event of p.timelineBoxAdapter.tempoTrackEvents.unwrap().events.asArray()){
            const local=event.position-origin
            if(local>0&&local<loop)add(local,read(local))
        }
    }
    add(0,clipSampleSeconds(p,r,r.offset))
    add(Math.round(loop),clipSampleSeconds(p,r,r.offset+r.loopDuration))
    add(offset,clipSampleSeconds(p,r,r.position))
    add(Math.round(offset+ticks),clipSampleSeconds(p,r,r.complete))
    const markers:Marker[]=[]
    function append(position:number,seconds:number){
        const prev=markers.at(-1)
        if(!Number.isFinite(seconds)||seconds<0||prev&&seconds<=prev.seconds)throw Error(unsupported)
        if(prev&&position-prev.position>1&&p.timelineBox.tempoTrack.enabled.getValue()){
            // A tempo ramp is not linear in ticks. Subdivide until sub-ms accurate.
            const mid=Math.round((prev.position+position)/2)
            const predicted=prev.seconds+(seconds-prev.seconds)*(mid-prev.position)/(position-prev.position)
            const measured=read(mid)
            if(Math.abs(measured-predicted)>.0005&&measured>prev.seconds&&measured<seconds){
                append(mid,measured)
                append(position,seconds)
                return
            }
        }
        markers.push({position,seconds})
    }
    for(const [position,seconds] of [...points].sort(([a],[b])=>a-b))append(position,seconds)
    if(markers.length<2)throw Error(unsupported)
    return {markers,ticks,loop,offset}
}

export function editAudioClip(p:Project,r:Clip,action:ClipTool,value:number){
    assertAudioEditorRegion(p,r)
    check(p,r)
    if(!Number.isFinite(value))throw Error(invalid)
    const current=clipToolState(p,r)
    const {box}=r
    const track=r.trackBoxAdapter.unwrap(),oldMode=r.asPlayModeSignalsmith.unwrapOrNull()
    let slip:number|undefined
    if(action==='slip'){
        slip=slipOffset(p,r,value)
        if(slip===r.waveformOffset.getValue())return current
        // A split retains its original loop origin. A negative waveform offset
        // is safe when the visible head still reads inside the source. The
        // direct WASM reader pads after EOF, but can extrapolate a loud DC
        // signal before sample zero. Only that case needs a silence guard.
        const needsGuard=slip<0&&(slip+p.tempoMap.intervalToSeconds(r.offset,r.position)<0||
            r.loopOffset+r.duration>r.loopDuration+1e-7)
        if(oldMode||!needsGuard){
            const next=slip
            const removeGuard=!needsGuard&&neutralGuard(p,r)
            p.editing.modify(()=>{
                box.waveformOffset.setValue(next)
                if(removeGuard&&oldMode){
                    box.playMode.defer()
                    if(!oldMode.box.pointerHub.filter(Pointers.AudioPlayMode).length)oldMode.box.delete()
                    MetaData.clear(box,slipGuard)
                }
            },true)
            return current
        }
    }
    const pitch=action==='pitch'?value:current.pitch
    if(Math.abs(pitch)>24)throw Error('Choose a pitch from −24 to +24 semitones.')
    const speed=action==='speed'?value:action==='stretch'?current.speed*current.duration/value:current.speed
    if(action!=='pitch'&&!(speed>=.25&&speed<=4))throw Error('Choose a speed from 0.25× to 4×.')
    const ratio=current.speed/speed
    if(slip===undefined&&pitch===current.pitch&&Math.abs(ratio-1)<1e-9)return current
    const {markers,ticks,loop,offset}=retime(p,r,current.duration*ratio,ratio)
    p.editing.modify(()=>{
        // Native split/duplicate can share a mode. Never retune a sibling clip.
        const mode=AudioSignalsmithBox.create(p.boxGraph,UUID.generate(),b=>b.transpose.setValue(pitch))
        for(const m of markers)WarpMarkerBox.create(p.boxGraph,UUID.generate(),b=>{
            b.owner.refer(mode.warpMarkers)
            b.position.setValue(m.position)
            // Guard anchors must match the integer positions actually stored,
            // including the rounded endpoint of a seconds-based region.
            b.seconds.setValue(slip===undefined?m.seconds:p.tempoMap.intervalToSeconds(r.offset,r.offset+m.position))
        })
        box.playMode.refer(mode)
        if(slip!==undefined){
            box.waveformOffset.setValue(slip)
            MetaData.store(box,UUID.toString(mode.address.uuid),slipGuard)
            // Unlike stretching, slip never rewrites the timing or fades.
            // Even a seconds → ticks → seconds round trip moves fractional
            // edges and triggers an unwanted crossfade update.
            return
        }
        MetaData.clear(box,slipGuard)
        if(oldMode&&!oldMode.box.pointerHub.filter(Pointers.AudioPlayMode).length)oldMode.box.delete()
        box.timeBase.setValue(TimeBase.Musical)
        box.loopOffset.setValue(offset)
        box.loopDuration.setValue(loop)
        box.duration.setValue(ticks)
        if(r.fading.in+r.fading.out>ticks){
            const factor=ticks/(r.fading.in+r.fading.out)
            r.fading.inField.setValue(r.fading.in*factor)
            r.fading.outField.setValue(r.fading.out*factor)
        }
        if(ratio!==1){
            settleAudioOverlap(p,r,track)
            const length=p.timelineBox.durationInPulses
            if(length.getValue()<r.position+ticks)length.setValue(Math.ceil(r.position+ticks))
        }
    },true)
    return clipToolState(p,r)
}
