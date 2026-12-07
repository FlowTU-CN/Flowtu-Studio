import {PPQN} from '@opendaw/lib-dsp'
import type {TrackBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'

const releaseSeconds = .14
export const noteGlowTail = (project: Project, tick: number) =>
    releaseSeconds * project.tempoMap.getTempoAt(tick) * PPQN.Quarter / 60

export function canGlowNotes(project: Project, track: TrackBoxAdapter) {
    const unit = track.optAudioUnit.unwrapOrNull()
    return !!unit && track.enabled.getValue() && !unit.mute.getValue() &&
        (unit.solo.getValue() || !project.rootBoxAdapter.audioUnits.adapters().some(other =>
            other.isInstrument && other.box.solo.getValue()))
}

export function paintNoteGlow(context: CanvasRenderingContext2D, x: number, y: number, width: number,
                              height: number, color: string, tick: number, start: number, end: number, tail: number) {
    if (tick < start || end <= start || tick >= end + tail || height <= 0) return
    const opacity = tick < end ? 1 : Math.max(0, 1 - (tick - end) / tail)
    context.save()
    context.globalAlpha = opacity * .82
    context.shadowColor = color
    context.shadowBlur = 5 * devicePixelRatio
    context.fillStyle = color
    context.fillRect(x, y, Math.max(devicePixelRatio, width), height)
    context.restore()
}
