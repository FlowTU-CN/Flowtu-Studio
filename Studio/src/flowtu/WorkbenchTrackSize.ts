import {clamp, type Terminator} from '@opendaw/lib-std'
import {TrackBox} from '@opendaw/studio-boxes'
import type {Project} from '@opendaw/studio-core'
import {MaxTrackHeight} from '@opendaw/studio-enums'
import {trackHeights} from '../ui/timeline/tracks/audio-unit/TrackHeight'
import type {liteTracks} from './lite-track-edit'
import type {Choice} from './simple-timeline-popover'

type Row = ReturnType<typeof liteTracks>[number]
const bounded = (n: number) => clamp(Math.round(n), trackHeights.Mini, MaxTrackHeight)

/** Share the same TrackBox field, default sentinel and undo stack as the professional editor. */
export function heightChoices(p: Project | undefined, row?: Row): Choice[] {
    if (!p) return []
    const tracks = row ? [row.track.box] : [...p.boxGraph.boxes()].filter((box): box is TrackBox => box instanceof TrackBox)
    if (!tracks.length) return []
    return Object.entries({Default: 0, ...trackHeights}).map(([name, size]): Choice => {
        const label = (row ? 'Track height' : 'All tracks') + ' · ' + name
        const selected = tracks.every(track => track.height.getValue() === size)
        return [label, () => {
            const changed = tracks.filter(track => track.isAttached() && track.height.getValue() !== size)
            if (changed.length) p.editing.modify(() => changed.forEach(track => track.height.setValue(size)), true)
        }, (selected ? '✓ ' : '') + (size ? size + ' px' : 'Auto')]
    })
}

export function enableTrackSize(p: Project, row: Row, wrapper: HTMLElement, head: HTMLElement,
                                element: HTMLElement, layers: number, onDrag: (grip?: HTMLElement) => void,
                                owner: Terminator) {
    const track = row.track.box, height = track.height
    const count = Math.max(1, layers)
    const grip = document.createElement('button')
    grip.className = 'ft-st-resizer'
    grip.type = 'button'
    grip.setAttribute('role', 'separator')
    grip.setAttribute('aria-orientation', 'horizontal')
    grip.setAttribute('aria-label', 'Resize track height · ' + row.label)
    grip.setAttribute('aria-valuemin', String(trackHeights.Mini))
    grip.setAttribute('aria-valuemax', String(MaxTrackHeight))
    grip.title = 'Drag to resize track · Double-click to reset'
    head.append(grip)

    // The header excludes automation. Its bottom border belongs to the outer grid row.
    const measured = () => head.offsetHeight ? Math.round((head.offsetHeight + 1) / count) : trackHeights.Medium
    const sync = () => {
        const value = height.getValue()
        if (value) wrapper.style.setProperty('--st-row', value + 'px')
        else wrapper.style.removeProperty('--st-row')
        const actual = value || measured()
        wrapper.dataset.compact = String(actual < 74)
        // A single header row leaves room for the waveform even at intermediate drag sizes.
        if (actual < trackHeights.Small) wrapper.dataset.density = actual < trackHeights.Compact ? 'mini' : 'compact'
        else delete wrapper.dataset.density
        grip.setAttribute('aria-valuenow', String(actual))
    }
    owner.own(height.catchupAndSubscribe(sync))
    const observer = new ResizeObserver(() => {if (!height.getValue()) sync()})
    observer.observe(head)

    let drag: {id: number, original: number, initial: number, y: number, scroll: number} | undefined
    let pointerY = 0, frame = 0, lastTime = 0, carry = 0
    const apply = () => {
        if (!drag || !track.isAttached()) return
        const delta = Math.round((pointerY - drag.y + element.scrollTop - drag.scroll) / count)
        const value = delta === 0 ? drag.original : bounded(drag.initial + delta)
        if (height.getValue() !== value) p.editing.modify(() => height.setValue(value), false)
    }
    function scroll(time: number) {
        if (!drag) return
        const {top, bottom} = element.getBoundingClientRect()
        const depth = Math.max(0, pointerY - bottom + 24) + Math.min(0, pointerY - top - 24)
        const size = height.getValue() || measured()
        if (depth && (depth > 0 ? size < MaxTrackHeight : size > trackHeights.Mini)) {
            carry += clamp(depth, -48, 48) * 6 * Math.min(time - lastTime, 100) / 1000
            const step = Math.trunc(carry)
            if (step) {
                carry -= step
                element.scrollTop += step
                apply()
            }
        } else carry = 0
        lastTime = time
        frame = requestAnimationFrame(scroll)
    }
    function finish(cancel: boolean) {
        if (!drag) return
        const {id, original} = drag
        drag = undefined
        cancelAnimationFrame(frame)
        frame = 0
        window.removeEventListener('blur', abort)
        if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id)
        if (track.isAttached() && height.getValue() !== original) {
            if (cancel) p.editing.modify(() => height.setValue(original), false)
            else p.editing.mark()
        }
        onDrag()
    }
    const abort = () => finish(true)
    grip.onpointerdown = event => {
        if (event.button || !event.isPrimary || drag || !track.isAttached()) return
        event.preventDefault()
        event.stopPropagation()
        grip.focus({preventScroll:true})
        grip.setPointerCapture(event.pointerId)
        const original = height.getValue()
        drag = {id:event.pointerId, original, initial:original || measured(), y:event.clientY, scroll:element.scrollTop}
        onDrag(grip)
        p.editing.mark()
        window.addEventListener('blur', abort)
    }
    grip.onpointermove = event => {
        if (drag?.id !== event.pointerId) return
        pointerY = event.clientY
        if (!frame && pointerY !== drag.y) {
            lastTime = performance.now()
            carry = 0
            frame = requestAnimationFrame(scroll)
        }
        apply()
    }
    grip.onpointerup = event => {
        if (drag?.id !== event.pointerId) return
        pointerY = event.clientY
        apply()
        finish(false)
    }
    grip.onpointercancel = grip.onlostpointercapture = event => {
        if (drag?.id === event.pointerId) abort()
    }
    grip.onclick = event => event.stopPropagation()
    const reset = () => {
        if (track.isAttached() && height.getValue()) p.editing.modify(() => height.setValue(0), true)
    }
    grip.ondblclick = event => {event.stopPropagation(); reset()}
    grip.onkeydown = event => {
        if (!['ArrowUp','ArrowDown','Escape','Home'].includes(event.key)) return
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Escape') {abort(); return}
        if (drag || !track.isAttached()) return
        if (event.key === 'Home') {reset(); return}
        const value = bounded((height.getValue() || measured()) + (event.key === 'ArrowUp' ? -4 : 4))
        if (height.getValue() !== value) p.editing.modify(() => height.setValue(value), true)
    }
    owner.own({terminate() {observer.disconnect(); abort(); grip.remove()}})
}
