import {MetaData} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {AudioTimeRange} from './audio-range'
import {manualWorkArea, setWorkArea} from './work-area'

const origin = 'flowtu:simple-loop:v1'

// Native loop locators also define the export area. Store the old bounds in the
// same undo step as the temporary loop so closing it works even after reload.
export function enableSimpleLoop(p: Project, span: AudioTimeRange) {
    const previous = manualWorkArea(p)
    p.editing.modify(() => {
        MetaData.store(p.rootBox, {...span, previous: previous ?? null}, origin)
        setWorkArea(p, span, true)
    }, true)
}

export function disableSimpleLoop(p: Project) {
    const loop = p.timelineBox.loopArea
    const saved = MetaData.read(p.rootBox, origin)
    p.editing.modify(() => {
        loop.enabled.setValue(false)
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return
        MetaData.clear(p.rootBox, origin)
        // A later change made in Pro must take precedence.
        if (saved.start !== loop.from.getValue() || saved.end !== loop.to.getValue()) return
        const prev = saved.previous
        if (prev === null) setWorkArea(p)
        else if (prev && typeof prev === 'object' && !Array.isArray(prev)) {
            const {start,end} = prev
            if (typeof start === 'number' && typeof end === 'number' &&
                Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
                start >= 0 && end > start && end <= 0x7fffffff) setWorkArea(p, {start,end})
        }
    }, true)
}
