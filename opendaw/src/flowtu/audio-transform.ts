import {AudioSignalsmithBox, AudioFileBox, ValueEventCollectionBox, WarpMarkerBox} from '@opendaw/studio-boxes'
import {TimeBase, WavFile} from '@opendaw/lib-dsp'
import {SampleStorage, type Project} from '@opendaw/studio-core'
import {UUID} from '@opendaw/lib-std'
import {type AudioRegionBoxAdapter, type Sample} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import {assertAudioEditorRegion} from './editor-audio-actions'
import {crossfades, syncCrossfades} from './crossfades'
import {renderAsset} from './take-audition'
import {tr} from './studio-language'

export const audioTransformLabels = {pitch: 'Pitch Shift', reverse: 'Reverse', stretch: 'Stretch by percentage…'} as const
export type AudioTransform = keyof typeof audioTransformLabels
export type StretchBounds = {start: number; end: number}
type Marker = {position: number; seconds: number}
const lastTick = 0x7fffffff

export function stretchLimits(region: AudioRegionBoxAdapter) {
    let minStart = 0, maxEnd = lastTick
    for (const other of region.trackBoxAdapter.unwrap().regions.collection.asArray()) {
        if (other === region) continue
        if (other.position < region.position) minStart = Math.max(minStart, Math.min(region.position, Math.ceil(other.complete)))
        if (other.complete > region.complete) maxEnd = Math.min(maxEnd, Math.max(Math.ceil(region.complete), Math.floor(other.position)))
    }
    return {minStart, maxEnd}
}

function reusableSource(region: AudioRegionBoxAdapter): Marker[] | undefined {
    const file = region.optFile.unwrapOrNull()
    if (!file || region.loopOffset !== 0 || region.waveformOffset.getValue() !== 0 ||
        Math.abs(region.duration - region.loopDuration) > .001 || region.fading.in || region.fading.out ||
        region.optCollection.unwrapOrNull()?.events.length()) return undefined
    if (region.isPlayModeNoStretch && region.timeBase === TimeBase.Seconds && file.startInSeconds === 0 &&
        Math.abs(region.box.duration.getValue() - file.endInSeconds) < .0001) {
        return [{position: 0, seconds: 0}, {position: region.duration, seconds: file.endInSeconds}]
    }
    const markers = region.asPlayModeSignalsmith.unwrapOrNull()?.warpMarkers.asArray()
    if (region.timeBase !== TimeBase.Musical || !markers || markers.length < 2 || markers[0].position !== 0 ||
        Math.abs(markers[markers.length - 1].position - region.duration) > .01 ||
        markers.some((mark, i) => i > 0 && (mark.position <= markers[i - 1].position || mark.seconds <= markers[i - 1].seconds))) return undefined
    return markers.map(({position, seconds}) => ({position, seconds}))
}

function sourceSeconds(markers: Marker[], position: number) {
    let left = 0, right = markers.length - 1
    while (right - left > 1) {
        const mid = (left + right) >>> 1
        if (markers[mid].position <= position) left = mid
        else right = mid
    }
    const a = markers[left], b = markers[right]
    return a.seconds + (b.seconds - a.seconds) * Math.max(0, Math.min(1, (position - a.position) / (b.position - a.position)))
}

// A uniform stretch is in elapsed seconds. Add warp points where either tempo
// curve changes and subdivide curved spans until the source error is sub-ms.
function remapWarp(project: Project, region: AudioRegionBoxAdapter, bounds: StretchBounds,
                   duration: number, source: Marker[] | undefined, sample: Sample | undefined): Marker[] {
    const {start, end} = bounds, map = project.tempoMap
    const newDuration = map.intervalToSeconds(start, end)
    const newBase = map.ppqnToSeconds(start), oldBase = map.ppqnToSeconds(region.position)
    const final = sample?.duration ?? source?.at(-1)?.seconds ?? duration
    const pins = new Map<number, number>([[start, source?.[0].seconds ?? 0], [end, final]])
    const boundaries = new Set([end])
    const oldToNew = (old: number) => Math.round(map.secondsToPPQN(newBase +
        (map.ppqnToSeconds(old) - oldBase) * newDuration / duration))
    // Only musical source positions are warp points. A plain seconds-based
    // take needs no source-side warp or old tempo boundary.
    const warped = source && region.timeBase === TimeBase.Musical ? source : undefined
    for (const mark of warped?.slice(1, -1) ?? []) {
        const tick = oldToNew(region.position + mark.position)
        if (tick > start && tick < end) {boundaries.add(tick); pins.set(tick, mark.seconds)}
    }
    if (project.timelineBox.tempoTrack.enabled.getValue()) {
        for (const event of project.timelineBoxAdapter.tempoTrackEvents.unwrap().events.asArray()) {
            if (event.position > start && event.position < end) boundaries.add(event.position)
            if (warped && event.position > region.position && event.position < region.complete) {
                const tick = oldToNew(event.position)
                if (tick > start && tick < end) boundaries.add(tick)
            }
        }
    }
    const at = (tick: number) => {
        const fraction = (map.ppqnToSeconds(tick) - newBase) / newDuration
        return pins.get(tick) ?? (warped
            ? sourceSeconds(warped, map.secondsToPPQN(oldBase + fraction * duration) - region.position)
            : fraction * final)
    }
    const marks: Marker[] = [{position: 0, seconds: at(start)}]
    const append = (left: number, right: number, from: number, to: number) => {
        const mid = Math.floor((left + right) / 2)
        if (mid > left) {
            const actual = at(mid)
            if (actual > from && actual < to && Math.abs(actual - (from + (to - from) * (mid - left) / (right - left))) > .0005) {
                append(left, mid, from, actual)
                append(mid, right, actual, to)
                return
            }
        }
        if (to > marks[marks.length - 1].seconds) marks.push({position: right - start, seconds: to})
    }
    let left = start
    for (const right of [...boundaries].sort((a, b) => a - b)) {
        append(left, right, marks[marks.length - 1].seconds, at(right))
        left = right
    }
    if (marks.length < 2 || marks.at(-1)?.position !== end - start || marks.length > 16000) {
        throw new Error(tr('The selected stretch cannot be represented on the timeline.'))
    }
    return marks
}

function replaceSource(project: Project, region: AudioRegionBoxAdapter, file: AudioFileBox, mode?: AudioSignalsmithBox) {
    const box = region.box
    const oldSource = box.file.targetVertex.unwrap().box
    const oldMode = box.playMode.targetVertex.unwrapOrNull()?.box
    box.file.refer(file)
    if (mode) box.playMode.refer(mode)
    else box.playMode.defer()
    if (oldSource !== file && oldSource.pointerHub.isEmpty()) {
        project.keepSampleInStorage(oldSource.address.uuid)
        oldSource.delete()
    }
    if (oldMode && oldMode !== mode && oldMode.pointerHub.isEmpty()) oldMode.delete()
}

function resetBakedControls(project: Project, region: AudioRegionBoxAdapter, linkedIn: boolean, linkedOut: boolean) {
    const {box, fading} = region
    const collection = region.optCollection.unwrapOrNull()
    if (collection?.events.length()) {
        const empty = ValueEventCollectionBox.create(project.boxGraph, UUID.generate())
        box.events.refer(empty.owners)
        if (collection.box.owners.pointerHub.isEmpty()) collection.box.delete()
    }
    box.waveformOffset.setValue(0)
    box.loopOffset.setValue(0)
    box.gain.setValue(0)
    if (!linkedIn) {fading.inField.setValue(0); box.fading.inEqualPower.setValue(false)}
    if (!linkedOut) {fading.outField.setValue(0); box.fading.outEqualPower.setValue(false)}
}

function plannedSpan(project: Project, region: AudioRegionBoxAdapter, ratio: number, checkOverlap: boolean, explicit?: StretchBounds) {
    const duration = project.tempoMap.intervalToSeconds(region.position, region.complete)
    const start = explicit?.start ?? region.position
    const end = explicit?.end ?? Math.round(project.tempoMap.secondsToPPQN(project.tempoMap.ppqnToSeconds(start) + duration * ratio))
    if (!(duration > 0) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > lastTick) {
        throw new Error(tr('The new duration is outside the timeline.'))
    }
    const {minStart, maxEnd} = stretchLimits(region)
    if (checkOverlap && (start < minStart || end > maxEnd)) throw new Error(tr('The stretched clip would overlap another clip on its lane.'))
    return {duration, start, end}
}

export async function applyAudioTransform(service: StudioService, kind: AudioTransform, regions: readonly AudioRegionBoxAdapter[],
                                          amount: number, signal: AbortSignal, onProgress: (message: string) => void = () => {},
                                          bounds?: StretchBounds) {
    if (!service.hasProfile || !regions.length) throw new Error(tr('Select an audio clip.'))
    if (!Number.isFinite(amount) || kind === 'pitch' && Math.abs(amount) > 24 || kind === 'stretch' && amount <= 0 ||
        bounds && (kind !== 'stretch' || regions.length !== 1)) throw new Error(tr('Enter a valid amount.'))
    if (kind === 'pitch' && amount === 0 || kind === 'stretch' && amount === 100 && !bounds) return
    const project = service.project
    const invalidated = new AbortController(), cancel = AbortSignal.any([signal, invalidated.signal])
    const invalidate = () => invalidated.abort(new Error(tr('The project changed. Please try again.')))
    let observingTempo = false
    const editing = project.editing.subscribe(invalidate)
    const tempo = project.tempoMap.subscribe(() => {if (observingTempo) invalidate()})
    observingTempo = true
    const profile = service.projectProfileService.subscribe(() => {
        if (!service.hasProfile || service.project !== project) invalidate()
    })
    const check = () => {
        cancel.throwIfAborted()
        if (project.engine.isRecording.getValue() || project.engine.isCountingIn.getValue()) throw new Error(tr('Finish recording first.'))
    }
    const temporary: UUID.Bytes[] = []
    let committed = false
    try {
        check()
        const links = crossfades(project)
        const plans = [...new Set(regions)].map(region => {
            assertAudioEditorRegion(project, region)
            if (project.boxGraph.findBox(region.uuid).unwrapOrNull() !== region.box) throw new Error(tr('The project changed. Please try again.'))
            if (region.optFile.isEmpty()) throw new Error(tr('The source audio file is unavailable.'))
            const mode = region.asPlayModeSignalsmith.unwrapOrNull()
            const directPitch = kind === 'pitch' && mode !== null && Math.abs(mode.transpose + amount) <= 24
            const source = kind === 'reverse' || kind === 'pitch' && mode && !directPitch ? undefined : reusableSource(region)
            const linkedIn = links.some(link => link.b === region), linkedOut = links.some(link => link.a === region)
            return {region, mode, directPitch, source, linkedIn, linkedOut, sample: undefined as Sample | undefined,
                ...plannedSpan(project, region, kind === 'stretch' ? amount / 100 : 1, kind === 'stretch', bounds)}
        })
        if (bounds && plans[0].region.position === bounds.start && Math.abs(plans[0].region.complete - bounds.end) < .51) return
        for (const [index, plan] of plans.entries()) {
            if (plan.directPitch || plan.source) continue
            check()
            const {region, linkedIn, linkedOut} = plan, id = UUID.toString(region.uuid)
            onProgress(tr('Rendering clip {0} of {1}…', index + 1, plans.length))
            const audio = await renderAsset(project, id, service.audioContext.sampleRate, cancel, [id],
                {start: region.position, end: region.complete}, true, copy => {
                    if (linkedIn) copy.fading.inField.setValue(0)
                    if (linkedOut) copy.fading.outField.setValue(0)
                })
            check()
            if (!audio.numberOfFrames) throw new Error(tr('No audio in the clip.'))
            if (kind === 'reverse') for (const channel of audio.frames) channel.subarray(0, audio.numberOfFrames).reverse()
            const uuid = UUID.generate()
            temporary.push(uuid)
            plan.sample = await service.sampleService.importFile({uuid, bpm: 0, arrayBuffer: WavFile.encodeFloats(audio),
                name: region.box.label.getValue() + ' · ' + tr(audioTransformLabels[kind])})
            await service.sampleManager.getAudioData(uuid)
        }
        check()
        const edits = plans.map(plan => ({...plan, markers: kind !== 'reverse' && !plan.directPitch
            ? remapWarp(project, plan.region, plan, plan.duration, plan.source, plan.sample) : undefined}))
        editing.terminate()
        tempo.terminate()
        project.editing.modify(() => {
            for (const edit of edits) {
                const {region, mode, sample, markers} = edit, box = region.box
                if (edit.directPitch && mode) {
                    const shared = mode.box.pointerHub.incoming().length > 1
                    const playMode = shared ? mode.clone() : mode.box
                    playMode.transpose.setValue(mode.transpose + amount)
                    if (shared) box.playMode.refer(playMode)
                    continue
                }
                const file = sample ? AudioFileBox.create(project.boxGraph, UUID.parse(sample.uuid), created => {
                    created.fileName.setValue(sample.name)
                    created.endInSeconds.setValue(sample.duration)
                }) : box.file.targetVertex.unwrap().box as AudioFileBox
                if (sample) resetBakedControls(project, region, edit.linkedIn, edit.linkedOut)
                if (!markers) {
                    replaceSource(project, region, file)
                    box.timeBase.setValue(TimeBase.Seconds)
                    box.duration.setValue(edit.duration)
                    box.loopDuration.setValue(edit.duration)
                    continue
                }
                const playMode = AudioSignalsmithBox.create(project.boxGraph, UUID.generate(), created => {
                    created.transpose.setValue(kind === 'pitch' ? amount : edit.source ? mode?.transpose ?? 0 : 0)
                })
                for (const mark of markers) WarpMarkerBox.create(project.boxGraph, UUID.generate(), created => {
                    created.owner.refer(playMode.warpMarkers)
                    created.position.setValue(mark.position)
                    created.seconds.setValue(mark.seconds)
                })
                replaceSource(project, region, file, playMode)
                box.timeBase.setValue(TimeBase.Musical)
                box.position.setValue(edit.start)
                box.duration.setValue(edit.end - edit.start)
                box.loopDuration.setValue(edit.end - edit.start)
                const timeline = project.timelineBox.durationInPulses
                if (timeline.getValue() < edit.end) timeline.setValue(edit.end)
            }
            syncCrossfades(project)
        }, true)
        committed = true
        temporary.forEach(id => project.keepSampleInStorage(id))
    } finally {
        editing.terminate(); tempo.terminate(); profile.terminate()
        if (!committed) for (const id of temporary) {
            try {
                service.sampleManager.remove(id)
                await SampleStorage.get().deleteItem(id)
            } catch (error) {console.warn('Could not discard an unused audio sample', error)}
        }
    }
}
