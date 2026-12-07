import type {TimelineRange} from '@opendaw/studio-core'

export function timelineZoomAnchor(range: Pick<TimelineRange, 'normalize' | 'min' | 'max' | 'center'>, playhead: number) {
    const anchor = range.normalize(playhead)
    return Number.isFinite(anchor) && anchor >= range.min && anchor <= range.max ? anchor : range.center
}
