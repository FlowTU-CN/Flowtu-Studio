import type {ElementCapturing, TimelineRange} from '@opendaw/studio-core'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import type {TracksManager} from '../ui/timeline/tracks/audio-unit/TracksManager'
import type {TrackContext} from '../ui/timeline/tracks/audio-unit/TrackContext'
import type {RegionCaptureTarget} from '../ui/timeline/tracks/audio-unit/regions/RegionCapturing'
import {clipDragSnap} from '../ui/timeline/AudioClipSnap'
import {editingTool} from './editing-state'
import {applyAudioTransform, stretchLimits} from './audio-transform'
import {showRangeNotice} from './RangeSelection'
import {tr} from './studio-language'
import './audio-transform.css'

function captureWaveform(source: HTMLCanvasElement | null, view: DOMRect, start: number, end: number) {
    if (!source?.width || !source.height || end <= start) return
    const rect = source.getBoundingClientRect()
    const left = Math.max(view.left + start, view.left, rect.left)
    const right = Math.min(view.left + end, view.right, rect.right)
    if (right <= left || !rect.height) return
    const scale = source.width / rect.width
    const canvas = source.ownerDocument.createElement('canvas')
    canvas.width = Math.max(1, Math.round((right - left) * scale))
    canvas.height = source.height
    canvas.getContext('2d')!.drawImage(source, (left - rect.left) * scale, 0, (right - left) * scale,
        source.height, 0, 0, canvas.width, canvas.height)
    return {canvas, offset: (left - view.left - start) / (end - start), span: (right - left) / (end - start)}
}

export function installStretchGesture(element: HTMLElement, service: StudioService, manager: TracksManager,
                                      range: TimelineRange, capturing: ElementCapturing<RegionCaptureTarget>) {
    const project = service.project, {snapping} = service.timeline
    const document = element.ownerDocument, window = document.defaultView!
    const life = new AbortController(), lifetime = {signal: life.signal}
    const hover = document.createElement('div')
    hover.className = 'ft-stretch-hover'
    hover.setAttribute('aria-hidden', 'true')
    hover.hidden = true
    const hideHover = () => {hover.hidden = true}
    let release: ((keepPreview?: boolean) => void) | undefined, pending: AbortController | undefined
    const isActive = () => editingTool.getValue() === 'stretch' && service.hasProfile && service.project === project
    const hit = (event: PointerEvent) => {
        if (release || pending || project.engine.isRecording.getValue() || project.engine.isCountingIn.getValue()) return
        const target = capturing.captureEvent(event)
        if (target?.type !== 'region' || !(target.region instanceof AudioRegionBoxAdapter)) return
        const {region} = target, originalStart = region.position, originalEnd = Math.round(region.complete)
        if (originalEnd <= originalStart) return
        const lane = region.trackBoxAdapter.unwrapOrNull()
        const track = lane && manager.tracks().find(row => manager.playbackLanes(row.trackBoxAdapter).includes(lane))
        if (!track) return
        const x = event.clientX - element.getBoundingClientRect().left
        const side = x < (range.unitToX(originalStart) + range.unitToX(originalEnd)) / 2 ? 'start' : 'end'
        return {region, originalStart, originalEnd, track, side, x} as const
    }
    const positionOverlay = (overlay: HTMLElement, track: TrackContext, from: number, to: number) => {
        const box = element.getBoundingClientRect()
        const rawStart = range.unitToX(from), rawEnd = range.unitToX(to)
        const start = Math.max(0, rawStart), end = Math.min(box.width, rawEnd)
        const rowTop = track.position - manager.scrollableContainer.scrollTop
        const top = Math.max(0, rowTop), bottom = Math.min(rowTop + track.size, box.height)
        overlay.hidden = end <= start || bottom <= top
        overlay.style.left = `${box.left + start}px`; overlay.style.top = `${box.top + top}px`
        overlay.style.width = `${Math.max(0, end - start)}px`; overlay.style.height = `${Math.max(0, bottom - top)}px`
        return {rawStart, rawEnd, start, end, rowTop}
    }
    const move = (event: PointerEvent) => {
        const target = event.pointerType !== 'touch' && !event.buttons && isActive() ? hit(event) : undefined
        if (!target) {hideHover(); return}
        const {track, originalStart, originalEnd, side} = target
        const {rawStart, rawEnd, start, end} = positionOverlay(hover, track, originalStart, originalEnd)
        hover.dataset.edge = side
        hover.toggleAttribute('data-edge-visible', side === 'start' ? start === rawStart : end === rawEnd)
        if (!hover.isConnected) document.body.append(hover)
    }
    const down = (event: PointerEvent) => {
        if (!isActive() || event.button !== 0 || !event.isPrimary) return
        event.preventDefault(); event.stopImmediatePropagation(); hideHover()
        const target = hit(event)
        if (!target) return
        const {region, originalStart, originalEnd, track, side, x} = target
        const snap = clipDragSnap(project, snapping, [region], region, side, range.xToUnit(x))
        const limits = stretchLimits(region), bounds = {start: originalStart, end: originalEnd}
        const originSeconds = project.tempoMap.intervalToSeconds(originalStart, originalEnd)
        const preview = document.createElement('div'), label = document.createElement('output')
        const image = document.createElement('div')
        image.className = 'ft-stretch-waveform'
        const waveform = captureWaveform(track.element.querySelector('canvas[data-region-lane-canvas]'),
            element.getBoundingClientRect(), range.unitToX(originalStart), range.unitToX(originalEnd))
        if (waveform) image.append(waveform.canvas)
        preview.className = 'ft-stretch-preview'; preview.dataset.edge = side
        preview.setAttribute('aria-hidden', 'true'); preview.append(image, label)
        document.body.append(preview)
        const events = new AbortController(), options = {capture: true, signal: events.signal}
        let moved = false
        const edits = project.editing.subscribe(() => release?.())
        release = (keepPreview = false) => {
            release = undefined; events.abort(); edits.terminate(); snapping.guide.setValue(null)
            if (!keepPreview) preview.remove()
            if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
        }
        const paint = () => {
            const {rawStart, rawEnd, start, rowTop} = positionOverlay(preview, track, bounds.start, bounds.end)
            if (waveform) {
                const span = rawEnd - rawStart
                waveform.canvas.style.width = `${span * waveform.span}px`
                waveform.canvas.style.left = `${rawStart - start + span * waveform.offset}px`
                waveform.canvas.style.height = `${track.size}px`
                waveform.canvas.style.top = `${Math.min(0, rowTop)}px`
            }
            const seconds = project.tempoMap.intervalToSeconds(bounds.start, bounds.end)
            label.textContent = `${seconds.toFixed(3)} s · ${Math.round(seconds / originSeconds * 100)}%`
        }
        const update = (next: PointerEvent) => {
            moved ||= Math.abs(next.clientX - event.clientX) >= 2
            if (!moved) return
            const delta = snap(next.clientX - element.getBoundingClientRect().left, next.shiftKey)
            if (side === 'start') bounds.start = Math.max(limits.minStart, Math.min(originalEnd - 1, Math.round(originalStart + delta)))
            else bounds.end = Math.min(limits.maxEnd, Math.max(originalStart + 1, Math.round(originalEnd + delta)))
            paint()
        }
        element.focus({preventScroll: true})
        element.setPointerCapture(event.pointerId)
        paint()
        window.addEventListener('pointermove', next => {
            if (next.pointerId !== event.pointerId) return
            next.preventDefault(); next.stopImmediatePropagation(); update(next)
        }, options)
        window.addEventListener('pointerup', next => {
            if (next.pointerId !== event.pointerId) return
            next.preventDefault(); next.stopImmediatePropagation(); update(next)
            const changed = moved && (bounds.start !== originalStart || bounds.end !== originalEnd)
            release?.(changed)
            if (!changed) return
            const controller = pending = new AbortController()
            label.textContent = tr('Applying audio edit…') + ' · ' + label.textContent
            controller.signal.addEventListener('abort', () => preview.remove(), {once: true})
            void applyAudioTransform(service, 'stretch', [region], 100, controller.signal, undefined, bounds)
                .catch(error => {if (!controller.signal.aborted) showRangeNotice(error instanceof Error ? error.message : String(error))})
                .finally(() => {pending = undefined; preview.remove()})
        }, options)
        const pointerLost = (next: PointerEvent) => {if (next.pointerId === event.pointerId) release?.()}
        window.addEventListener('pointercancel', pointerLost, options)
        element.addEventListener('lostpointercapture', pointerLost, options)
        window.addEventListener('blur', () => release?.(), options)
        document.addEventListener('scroll', paint, options)
    }
    element.addEventListener('pointerdown', down, {capture: true, ...lifetime})
    element.addEventListener('pointermove', move, lifetime)
    element.addEventListener('pointerleave', hideHover, lifetime)
    document.addEventListener('scroll', hideHover, {capture: true, ...lifetime})
    window.addEventListener('blur', hideHover, lifetime)
    window.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !release && !pending) return
        event.preventDefault(); event.stopImmediatePropagation(); release?.(); pending?.abort()
    }, {capture: true, ...lifetime})
    const mode = editingTool.subscribe(() => {hideHover(); release?.()})
    const edit = project.editing.subscribe(hideHover), zoom = range.subscribe(hideHover)
    return {terminate() {
        life.abort(); mode.terminate(); edit.terminate(); zoom.terminate(); hover.remove(); release?.(); pending?.abort()
    }}
}
