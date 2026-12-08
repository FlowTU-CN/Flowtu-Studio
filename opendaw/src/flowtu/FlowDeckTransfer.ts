import {TimeBase} from '@opendaw/lib-dsp'
import {UUID} from '@opendaw/lib-std'
import {AudioRegionBoxAdapter, type Sample} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {deleteScoringRegion, takeRegion} from './scoring-model'
import {placeFlowDeckAudio, prepareFlowDeckAudio} from './media-import'
import {cloudLibrary} from './project-library'
import {deckReturnKey, readDeckSnapshot, readDeckTransfer, removeDeckTransfer, saveDeckSnapshot,
    type DeckAnchor, type DeckChange, type DeckClip, type DeckTransfer} from './flowdeck-transfer'
import {tr, watchStudioLanguage} from './studio-language'
import {projectExtent} from './work-area'
import './flowdeck-transfer.css'

const sourceOf = (clip: DeckClip) => clip.track.sourceKey || clip.track.audioUrl
const audioRegion = (project: Project, id: string) => {
    const region = takeRegion(project, id)
    return region instanceof AudioRegionBoxAdapter ? region : undefined
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-5
type ImportPlan = {
    clip: DeckClip; source: string; preserve: boolean; saved?: DeckAnchor; original?: AudioRegionBoxAdapter
    reuse?: AudioRegionBoxAdapter; sample?: Sample; start: number; end: number; tick: number
}

function sourceTrim(region: AudioRegionBoxAdapter, anchor: DeckAnchor) {
    const file = region.optFile.unwrapOrNull(), {box} = region
    const start = box.waveformOffset.getValue() + box.loopOffset.getValue()
    const end = start + box.duration.getValue()
    return region.isPlayModeNoStretch && region.timeBase === TimeBase.Seconds && file &&
        UUID.toString(file.uuid) === anchor.sampleId && file.startInSeconds === 0 &&
        box.loopOffset.getValue() + box.duration.getValue() <= box.loopDuration.getValue() + 1e-5 &&
        start >= 0 && end <= file.endInSeconds + 1e-5
        ? {start, end: Math.min(end, file.endInSeconds)} : {start: anchor.start, end: anchor.end}
}

export function deckChanges(project: Project, anchors: DeckAnchor[], preserveStudioEdits = false) {
    const regions: DeckAnchor[] = [], changes: DeckChange[] = []
    for (const anchor of anchors) {
        const region = audioRegion(project, anchor.regionId)
        if (!region) {
            changes.push({id: anchor.id, deleted: true})
            if (preserveStudioEdits) regions.push(anchor)
            continue
        }
        const at = project.tempoMap.ppqnToSeconds(region.position)
        const trim = sourceTrim(region, anchor)
        changes.push({id: anchor.id, at: near(at, anchor.at) ? anchor.at : at, ...trim})
        regions.push({...anchor, at: near(at, anchor.at) ? anchor.at : at, ...trim})
    }
    return {regions, changes}
}

async function verifyAccount(deck: DeckTransfer) {
    if (!deck.accountId) return
    const session = await cloudLibrary()
    if (session.kind !== 'online' || session.library.accountId !== deck.accountId) {
        throw new Error('Switch to the FlowDeck account and open Studio again.')
    }
}

export async function reconcileDeck(project: Project, service: StudioService, deck: DeckTransfer, previous: DeckAnchor[]) {
    const indexed = new Map(previous.map(anchor => [anchor.id, anchor]))
    const plans: ImportPlan[] = []
    const deleted: DeckAnchor[] = []
    for (const clip of deck.clips) {
        const source = sourceOf(clip)
        const saved = indexed.get(clip.id)
        const original = saved && audioRegion(project, saved.regionId)
        const sameSource = saved?.source === source
        const preserve = !!deck.preserveStudioEdits && sameSource
        if (preserve && saved && !original) {deleted.push(saved); continue}
        const full = deck.fullLengthIds.includes(clip.id)
        const requestedEnd = full ? saved?.sourceEnd : clip.end
        const reuse = saved && sameSource && (preserve || requestedEnd !== undefined &&
            near(saved.start, clip.start) && near(saved.end, requestedEnd)) ? original : undefined
        const sample = reuse ? undefined : await prepareFlowDeckAudio(service, project, clip.track.label, deck.files[clip.id])
        const start = preserve && saved ? saved.start : clip.start
        const sourceEnd = sample?.duration ?? saved?.sourceEnd ?? clip.sourceEnd
        const end = preserve && saved ? saved.end : full ? sourceEnd : Math.min(clip.end, sourceEnd)
        if (end <= start) throw new Error('The FlowDeck clip lies outside its source audio.')
        const tick = Math.round(project.tempoMap.secondsToPPQN(clip.at))
        if (!Number.isSafeInteger(tick) || tick >= 0x7fffffff) throw new Error('The import exceeds the timeline duration limit.')
        plans.push({clip, source, preserve, saved, original, reuse, sample, start, end, tick})
    }
    return project.editing.modify(() => {
        const keep = new Set(plans.flatMap(plan => plan.reuse ?? []))
        for (const {regionId} of previous) {
            const region = audioRegion(project, regionId)
            if (region && !keep.has(region)) deleteScoringRegion(project, region, false)
        }
        const length = project.timelineBox.durationInPulses
        return [...deleted, ...plans.map(({clip, preserve, saved, original, source, sample, start, end, tick}) => {
            const region = sample ? placeFlowDeckAudio(project, clip.track.label, sample, clip.at, start, end) : original!
            if (!sample && !preserve && saved && !near(saved.at, clip.at)) region.box.position.setValue(tick)
            length.setValue(Math.max(length.getValue(), Math.ceil(region.complete)))
            return {id: clip.id, source, regionId: UUID.toString(region.uuid), sampleId: sample?.uuid ?? saved!.sampleId,
                at: preserve && saved && !sample ? saved.at : clip.at, start, end,
                sourceEnd: sample?.duration ?? saved?.sourceEnd ?? region.optFile.unwrap().endInSeconds}
        })]
    }, true).unwrap()
}

type Commands = {
    open: (archive: Blob | undefined, name: string, prepare: (project: Project) => Promise<void>) => Promise<Project | undefined>
    snapshot: () => Promise<Blob>
    checkpoint: () => void
}

export function installFlowDeckTransfer(service: StudioService, id: string, commands: Commands) {
    const bar = document.createElement('aside'), status = document.createElement('span'), back = document.createElement('button')
    bar.className = 'ft-flowdeck-transfer'
    status.setAttribute('role', 'status')
    back.type = 'button'; back.hidden = true
    bar.append(status, back); document.body.append(bar)
    let deck: DeckTransfer | undefined, project: Project | undefined, revision: string | undefined, anchors: DeckAnchor[] = []
    let key = 'Loading FlowDeck tracks…', values: (string | number)[] = []
    const current = () => project && service.hasProfile && service.project === project
    const refresh = () => {
        status.textContent = tr(key, ...values)
        back.textContent = tr(current() ? 'Sync clips and return to FlowDeck' : 'Return to FlowDeck')
    }
    const show = (message: string, ...args: (string | number)[]) => {key = message; values = args; refresh()}
    const unlang = watchStudioLanguage(refresh)
    const binding = service.projectProfileService.subscribe(refresh)
    const dispose = () => {unlang(); binding.terminate(); bar.remove()}
    window.addEventListener('pagehide', dispose, {once: true})
    refresh()
    back.onclick = async () => {
        if (!deck || back.disabled) return
        const handoff = deck
        back.disabled = true
        try {
            if (project && current()) {
                const active = project
                await verifyAccount(handoff)
                if (!current()) throw new Error('The open project changed.')
                let edited = false
                const changes = active.editing.subscribe(() => {edited = true})
                try {
                    const result = deckChanges(active, anchors, handoff.preserveStudioEdits)
                    const archive = await commands.snapshot()
                    await verifyAccount(handoff)
                    if (edited || !current()) throw new Error('The open project changed.')
                    revision = await saveDeckSnapshot(handoff, {archive, regions: result.regions}, revision)
                    if (edited || !current()) throw new Error('The open project changed.')
                    const ends = new Map(anchors.map(anchor => [anchor.id, anchor.sourceEnd]))
                    sessionStorage.setItem(deckReturnKey, JSON.stringify({
                        projectKey: handoff.projectKey, nodeId: handoff.selected, accountId: handoff.accountId,
                        studioScope: handoff.studioScope, transferId: id,
                        clips: handoff.clips.map(clip => ({...clip, sourceEnd:ends.get(clip.id) ?? clip.sourceEnd})),
                        changes: result.changes, viewport: handoff.viewport
                    }))
                    commands.checkpoint()
                } finally {changes.terminate()}
            } else if (service.hasProfile && !await service.projectProfileService.approveLosingChanges()) {
                return
            }
            service.engine.stop(true)
            // Delete only after the archive and return data are durable.
            await removeDeckTransfer(id).catch(() => {})
            location.assign(handoff.returnUrl)
        } catch (error) {show(error instanceof Error ? error.message : String(error))}
        finally {back.disabled = false}
    }
    return {
        async open() {
            try {
                const handoff = await readDeckTransfer(id)
                await verifyAccount(handoff)
                deck = handoff
                const stored = await readDeckSnapshot(handoff)
                revision = stored?.revision
                project = await commands.open(stored?.archive, handoff.projectKey, async pending => {
                    anchors = await reconcileDeck(pending, service, handoff, stored?.regions ?? [])
                    await verifyAccount(handoff)
                })
                if (!project) {show('FlowDeck project was not opened.'); return false}
                const url = new URL(location.href)
                url.searchParams.set('flowdeck', id)
                history.replaceState(history.state, '', url)
                const end = projectExtent(project).end || project.timelineBox.durationInPulses.getValue()
                service.timeline.range.showUnitInterval(0, Math.max(1, end * 1.08))
                show('FlowDeck tracks loaded: {0}', anchors.filter(anchor => audioRegion(project!, anchor.regionId)).length)
                return true
            } catch (error) {
                show(error instanceof Error ? error.message : String(error))
                return false
            } finally {
                back.hidden = !deck
            }
        }
    }
}
