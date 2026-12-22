import {TimeBase} from '@opendaw/lib-dsp'
import type {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {endTick} from './audio-range'
import {settleAudioOverlap} from './crossfades'
import {assertAudioEditorRegion} from './editor-audio-actions'
import {displayTrack} from './playback-lanes'
import {editAudioClip} from './StudioClipTools'
import {getExplicitTimelineSelection,setNudgedSelection} from './timeline-selection'

type Arrow=Pick<KeyboardEvent,'key'|'shiftKey'|'altKey'|'metaKey'|'ctrlKey'|'isComposing'|'defaultPrevented'>
export function nudgeSeconds(e:Arrow){
    if(e.altKey||e.metaKey||e.ctrlKey||e.isComposing||e.defaultPrevented)return
    const step=e.shiftKey ? .001 : .01
    if(e.key==='ArrowLeft')return -step
    if(e.key==='ArrowRight')return step
    return
}

/** Keyboard repeats can arrive before Studio paints. Always read the live
 * region, bypass snap, and leave the playback position alone. */
export function nudgeAudioClip(p:Project,r:AudioRegionBoxAdapter,seconds:number,slip:boolean){
    if(!seconds||!Number.isFinite(seconds)||!r.box.isAttached()||p.isRecording())return
    assertAudioEditorRegion(p,r)
    const track=r.trackBoxAdapter.unwrap(),area=getExplicitTimelineSelection(p)
    const start=r.position,end=endTick(start,r.complete)
    if(area&&(!area.track||area.tracks.length!==1||displayTrack(area.track)!==displayTrack(track)||
        area.start<start||area.end>end||area.end<=area.start))return
    if(slip){
        // Samples have their own continuous clock. Use the same source, speed,
        // silence protection and undo semantics as a T drag.
        editAudioClip(p,r,'slip',seconds)
        return
    }
    const map=p.tempoMap
    const from=map.ppqnToSeconds(start)
    const wanted=Math.round(map.secondsToPPQN(Math.max(0,from+seconds)))
    const next=Math.max(0,wanted===start?start+Math.sign(seconds):wanted)
    if(next===start||r.resolveComplete(next)>0x7fffffff)return
    p.editing.modify(()=>{
        r.position=next
        settleAudioOverlap(p,r,track)
        const length=p.timelineBox.durationInPulses
        if(length.getValue()<r.complete)length.setValue(Math.ceil(r.complete))
        const selected=p.regionSelection.selected()
        if(selected.length!==1||selected[0]!==r){
            p.regionSelection.deselectAll()
            p.regionSelection.select(r)
        }
        p.timelineFocus.focusRegion(r)
    },true)
    const last=endTick(next,r.complete)
    if(!area)return {start:next,end:last}
    // Preserve the sub-selection in the recording's clock through tempo changes.
    const shifted=(tick:number)=>r.timeBase===TimeBase.Seconds?
        Math.round(map.secondsToPPQN(map.ppqnToSeconds(next)+map.ppqnToSeconds(tick)-from)):
        next+tick-start
    const left=Math.max(next,Math.min(last-1,shifted(area.start)))
    const right=area.end===end?last:Math.min(last,Math.max(left+1,shifted(area.end)))
    const moved={start:left,end:right}
    setNudgedSelection(p,r,start,area,moved)
    return moved
}
