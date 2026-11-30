import type {Project} from '@opendaw/studio-core'
import {getTimelineSelection} from './timeline-selection'
import {timelinePosition} from './timeline-seek'
import {wasScoringSelectionCleared} from './scoring-selection'

export type AudioGenerationTarget = {start: number; end: number; source: 'selection' | 'cue' | 'playhead'}
type Picture = {ready: boolean; offset: number; duration: number}

/** Capture seconds at submission; later playhead/selection edits must not move the result. */
export function audioGenerationTarget(project: Project, picture: Picture, cue?: {start: number; end: number}): AudioGenerationTarget {
    const selection = getTimelineSelection(project)
    if (selection) return {start: project.tempoMap.ppqnToSeconds(selection.start), end: project.tempoMap.ppqnToSeconds(selection.end), source: 'selection'}
    if (cue && !wasScoringSelectionCleared(project)) return {start: cue.start, end: cue.end, source: 'cue'}
    const start = Math.max(0, project.tempoMap.ppqnToSeconds(timelinePosition(project)))
    const pictureEnd = picture.ready ? picture.offset + picture.duration : 0
    return {start, end: pictureEnd > start ? pictureEnd : start + 8, source: 'playhead'}
}
