import {TimeBase, WavFile} from '@opendaw/lib-dsp'
import {Progress, UUID} from '@opendaw/lib-std'
import {type AnyRegionBoxAdapter, AudioRegionBoxAdapter, InstrumentFactories, TrackBoxAdapter} from '@opendaw/studio-adapters'
import {AudioFileBox, type TrackBox} from '@opendaw/studio-boxes'
import {AudioContentFactory, type Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {assignStudioTint} from './StudioPalette'
import {createStudioMidi, type StudioMidiModel} from './StudioMidi'
import {cutWithCrossfade} from './crossfades'
import {liteTracks} from './lite-track-edit'
import type {SimpleSelection} from './simple-types'

export {applyProducerChannels, type ProducerChannelStep} from './ProducerChannels'

export type ProducerInsertOptions = {
    /** Exact lanes included in the processed print. Empty for a new parallel layer. */
    trackIds: readonly string[]
    /** Never alter these lanes, even if the upstream request mistakenly included them. */
    protectedIds?: readonly string[]
    valid: () => boolean
    signal?: AbortSignal
    name?: string
    /** Optional editable performance already audible in the print. Do not double it. */
    midi?: {model: StudioMidiModel, prompt: string}
}

const stale = '工程或选区已变化，请核对后再创建。'
const mismatch = '生成音频与选区长度不一致，未更改原轨。'

function boundaries(p: Project, area: SimpleSelection) {
    if (!Number.isFinite(area.start) || !Number.isFinite(area.end) || area.start < 0 || area.end <= area.start)
        throw Error('请先选择有效的工作区域。')
    const start = Math.round(p.tempoMap.secondsToPPQN(area.start))
    const end = Math.round(p.tempoMap.secondsToPPQN(area.end))
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > 0x7fffffff)
        throw Error('请先选择有效的工作区域。')
    const duration = p.tempoMap.intervalToSeconds(start,end)
    return {start, end, duration, rounding:Math.abs(duration - (area.end - area.start))}
}

// Native second-based durations are float32. Round toward the earlier edge
// to avoid a sub-frame overlap with the next take on playback and reload.
function durationBeforeCut(seconds:number) {
    const value = new Float32Array([seconds])
    if (value[0] > seconds) new Uint32Array(value.buffer)[0]--
    return value[0]
}

// A seconds-based region copied beyond a tempo change otherwise resolves
// its loop at the new BPM and wraps to a different section of the source.
// Preserve the original loop in musical time, including its current pass.
function split(p:Project, source:AnyRegionBoxAdapter, at:number) {
    const right = cutWithCrossfade(p,source,at,true).unwrap('无法切分选区。')
    if (source instanceof AudioRegionBoxAdapter && source.timeBase === TimeBase.Seconds &&
        right instanceof AudioRegionBoxAdapter && Math.abs(source.loopDuration-right.loopDuration) > .01) {
        right.loopDuration = source.loopDuration
        right.loopOffset = (source.loopOffset + at - source.position) % source.loopDuration
    }
    return right
}

// Decode the final print before touching the graph. Never mask a missing result
// by padding it with silence, stretching it or replaying the start as a loop.
async function preparePrint(service: StudioService, source: AudioBuffer | Blob, duration: number, rounding: number, check: () => void) {
    const audio = source instanceof Blob
        ? await service.audioContext.decodeAudioData(await source.arrayBuffer()) : source
    check()
    if (audio.numberOfChannels !== 2 || !Number.isFinite(audio.sampleRate) || audio.sampleRate <= 0 ||
        !Number.isSafeInteger(audio.length) || audio.length <= 0 ||
        Math.abs(audio.length / audio.sampleRate - duration) > rounding + 2 / audio.sampleRate) throw Error(mismatch)
    let peak = 0
    for (let channel = 0; channel < 2; channel++) {
        const data = audio.getChannelData(channel)
        for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]))
    }
    if (!Number.isFinite(peak) || peak < .00001) throw Error('生成音频为空或含无效采样，原轨已保留。')
    return {data:WavFile.encodeFloats(audio), rate:audio.sampleRate}
}

/**
 * Commit only the accepted audition. Existing source files and channel strips
 * stay intact. Clip splits, span mutes, new track and selection share one undo.
 * The caller supplies a live selection / permission guard for async rendering.
 */
export async function insertProducerMix(service: StudioService, area: SimpleSelection,
    audio: AudioBuffer | Blob, options: ProducerInsertOptions): Promise<SimpleSelection> {
    const {valid, signal} = options
    if (!service.hasProfile || !valid()) throw Error(stale)
    const p = service.project
    const range = {...area}
    const midi = options.midi && {prompt:options.midi.prompt, model:structuredClone(options.midi.model)}
    const lanes = new Set(options.trackIds)
    const protectedIds = new Set(options.protectedIds)
    if (lanes.size !== options.trackIds.length || [...lanes].some(id => protectedIds.has(id)))
        throw Error('混音范围包含受保护或重复的音轨，未更改工程。')
    const {start, end, duration, rounding} = boundaries(p,range)
    const name = options.name?.trim().slice(0,100) || 'FlowTU · Producer'
    let changed = false
    const watch = p.editing.subscribe(() => { changed = true })
    const check = () => {
        signal?.throwIfAborted()
        if (changed || !service.hasProfile || p !== service.project || p.isRecording() || !valid()) throw Error(stale)
    }
    try {
        check()
        const rows = liteTracks(p)
        const anchor = rows.find(r => r.id === range.trackId)
        if (range.trackId && !anchor) throw Error(stale)
        if (range.clipId && !rows.some(r => (!anchor || r === anchor) && r.clips.some(c => c.id === range.clipId)))
            throw Error(stale)
        const selected = rows.filter(row => lanes.has(row.id))
        if (selected.length !== lanes.size) throw Error(stale)
        const solo = rows.some(r => r.unit.box.solo.getValue())
        const clips = selected.flatMap(({unit,track,clips}) => {
            if (unit.box.mute.getValue() || !track.enabled.getValue() || p.audioUnitFreeze.isFrozen(unit) ||
                solo && !unit.box.solo.getValue()) throw Error('请检查音轨的静音、独奏和冻结状态。')
            const active = clips.filter(({region}) => !region.mute && region.position < end &&
                Math.round(region.complete) > start && region.trackBoxAdapter.unwrap().enabled.getValue())
            // A lane may contain alternate takes. Never punch material that was
            // not part of the renderer's explicit track set.
            if (!active.length) throw Error(stale)
            return active
        })

        const {data, rate} = await preparePrint(service,audio,duration,rounding,check)
        check()
        const sample = await service.sampleService.importFile({name, bpm:0, arrayBuffer:data, progressHandler:Progress.Empty})
        check()
        if (!Number.isFinite(sample.duration) || Math.abs(sample.duration-duration) > rounding + 2/rate) throw Error(mismatch)
        const id = UUID.parse(sample.uuid)
        await service.sampleManager.getAudioData(id)
        check()

        return p.editing.modify(() => {
            if (midi) {
                // Nested edits join the current transaction. Create the editable
                // version before changing the original anchor; then select the print.
                const backup = createStudioMidi(p,range,midi.prompt,midi.model).selection
                const lane = p.boxGraph.findBox<TrackBox>(UUID.parse(backup.trackId!)).unwrap()
                p.boxAdapters.adapterFor(lane,TrackBoxAdapter).audioUnit.mute.setValue(true)
            }
            const product = p.api.createInstrument(InstrumentFactories.Tape,{name})
            const unit = product.audioUnitBox
            assignStudioTint(p,unit)
            if (anchor) p.api.placeAudioUnit(unit,anchor.unit.box.index.getValue()+1)
            unit.volume.setValue(0) // Already mixed post-fader.
            if (solo) unit.solo.setValue(true)
            const file = p.boxGraph.findBox<AudioFileBox>(id).unwrapOrElse(() =>
                AudioFileBox.create(p.boxGraph,id,b => {
                    b.fileName.setValue(name)
                    b.endInSeconds.setValue(sample.duration)
                }))
            const box = AudioContentFactory.createNotStretchedRegion({
                boxGraph:p.boxGraph,targetTrack:product.trackBox,sample,audioFileBox:file,position:start,name
            })
            // Keep the right edge on the native musical tick, even for sample
            // rates whose frame length cannot exactly express that duration.
            box.duration.setValue(durationBeforeCut(duration))
            box.loopDuration.setValue(Math.max(sample.duration,duration))
            const region = p.boxAdapters.adapterFor(box,AudioRegionBoxAdapter)
            for (const {region: source} of clips) {
                const hasLead = source.position < start
                const hasTail = Math.round(source.complete) > end
                if (hasTail) split(p,source,end)
                const inside = hasLead ? split(p,source,start) : source
                if (hasLead && source instanceof AudioRegionBoxAdapter && source.timeBase === TimeBase.Seconds)
                    source.box.duration.setValue(durationBeforeCut(p.tempoMap.intervalToSeconds(source.position,start)))
                if (hasTail && inside instanceof AudioRegionBoxAdapter && inside.timeBase === TimeBase.Seconds)
                    inside.box.duration.setValue(durationBeforeCut(p.tempoMap.intervalToSeconds(inside.position,end)))
                inside.box.mute.setValue(true)
            }
            p.keepSampleInStorage(id)
            p.regionSelection.deselectAll()
            p.regionSelection.select(region)
            p.timelineFocus.focusRegion(region)
            const length = p.timelineBox.durationInPulses
            if (end > length.getValue()) length.setValue(end)
            return {trackId:UUID.toString(product.trackBox.address.uuid),clipId:UUID.toString(region.uuid),
                start:p.tempoMap.ppqnToSeconds(start),end:p.tempoMap.ppqnToSeconds(end)}
        },true).unwrap()
    } finally {watch.terminate()}
}

/** Use the same bounds checks, native notes and editable sounds as the MIDI editor. */
export function insertProducerMidi(p: Project, area: SimpleSelection, model: StudioMidiModel,
    prompt: string, valid: () => boolean): SimpleSelection {
    if (!valid() || !model || !Array.isArray(model.notes)) throw Error(stale)
    boundaries(p,area)
    return createStudioMidi(p,area,prompt,model).selection
}
