import {AudioRegionBoxAdapter, InstrumentFactories, MetaData, TrackBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {UUID} from '@opendaw/lib-std'
import type {StudioService} from '../service/StudioService'
import {importGeneratedSong} from './media-import'
import {copyAssetTo} from './playback-lanes'

export type GeneratedAudioPlacement = {generationKey: string; start: number; end: number}
type Song = {songKey: string; title: string; playUrl: string | null}
export const generatedAudioOrigin = 'flowtu:generated-audio:v1'
const jobs = new WeakMap<Project, Map<string, Promise<string>>>()

function find(project: Project, song: Song, placement: GeneratedAudioPlacement, role: string) {
    for (const unit of project.rootBoxAdapter.audioUnits.adapters()) for (const track of unit.tracks.values()) {
        for (const region of track.regions.collection.asArray()) {
            if (!(region instanceof AudioRegionBoxAdapter)) continue
            const tag = MetaData.read(region.box, generatedAudioOrigin) as {generationKey?: string; songKey?: string; role?: string} | null
            if (tag?.generationKey === placement.generationKey && tag.songKey === song.songKey && tag.role === role) return region
        }
    }
    return undefined
}

/** Keep the full source as an asset; place a non-destructive, un-stretched excerpt on a new track. */
export async function placeGeneratedAudio(service: StudioService, song: Song, placement: GeneratedAudioPlacement): Promise<string> {
    if (!service.hasProfile) throw new Error('Create a project first.')
    if (!placement.generationKey || !Number.isFinite(placement.start) || !Number.isFinite(placement.end) || placement.start < 0 || placement.end <= placement.start)
        throw new Error('Choose a valid generation range.')
    const project = service.project, previous = find(project, song, placement, 'clip')
    if (previous) return UUID.toString(previous.uuid)
    const key = placement.generationKey + '\0' + song.songKey
    const active = jobs.get(project) ?? new Map<string, Promise<string>>()
    jobs.set(project, active)
    const existing = active.get(key)
    if (existing) return existing
    const task = (async () => {
        let source = find(project, song, placement, 'source')
        if (!source) {
            const id = await importGeneratedSong(service, song)
            if (!service.hasProfile || service.project !== project) throw new Error('The open project changed.')
            source = project.rootBoxAdapter.audioUnits.adapters().flatMap(u => u.tracks.values()).flatMap(t => t.regions.collection.asArray())
                .find(r => UUID.toString(r.uuid) === id) as AudioRegionBoxAdapter
            project.editing.append(() => MetaData.store(source!.box, {generationKey:placement.generationKey, songKey:song.songKey, role:'source'}, generatedAudioOrigin))
        }
        if (!service.hasProfile || service.project !== project) throw new Error('The open project changed.')
        const position = Math.round(project.tempoMap.secondsToPPQN(placement.start))
        const end = Math.ceil(project.tempoMap.secondsToPPQN(placement.end))
        if (!Number.isSafeInteger(position) || !Number.isSafeInteger(end) || end > 0x7fffffff) throw new Error('The import exceeds the timeline duration limit.')
        const seconds = Math.min(placement.end - placement.start, project.tempoMap.intervalToSeconds(source.position, source.complete))
        return project.editing.modify(() => {
            const product = project.api.createInstrument(InstrumentFactories.Tape, {name: song.title || song.songKey})
            const track = project.boxAdapters.adapterFor(product.trackBox, TrackBoxAdapter)
            const clip = copyAssetTo(source!, track, position)
            clip.box.duration.setValue(seconds)
            clip.box.mute.setValue(false)
            clip.box.label.setValue(song.title || song.songKey)
            MetaData.store(clip.box, {...placement, songKey:song.songKey, role:'clip'}, generatedAudioOrigin)
            project.regionSelection.deselectAll(); project.regionSelection.select(clip)
            project.timelineFocus.focusRegion(clip)
            const duration = project.timelineBox.durationInPulses
            if (clip.complete > duration.getValue()) duration.setValue(Math.ceil(clip.complete))
            return UUID.toString(clip.uuid)
        }, true).unwrap()
    })().finally(() => active.delete(key))
    active.set(key, task)
    return task
}
