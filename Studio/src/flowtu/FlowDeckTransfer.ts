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
import {readDeckSongs} from './flowdeck-song-info'
import {canvasFiles} from './canvas-draft'
import {songInfo, storeSongInfo, type SongInfo} from './SongInfo'
import {portalSession} from './studio-transport.mjs'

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
    if (!portalSession()) throw Error('请先登录主站。')
    const session = await cloudLibrary()
    if (session.kind !== 'online' || session.library.accountId !== deck.accountId) {
        throw new Error('无法确认主站账号，请检查网络并使用打开分轨时的账号重试。')
    }
}

async function reconcileDeck(project: Project, service: StudioService, deck: DeckTransfer, previous: DeckAnchor[], check: () => void, tell: (text:string) => void) {
    const pendingSongs = readDeckSongs(deck.clips)
    const indexed = new Map(previous.map(anchor => [anchor.id, anchor]))
    const plans: ImportPlan[] = []
    const deleted: DeckAnchor[] = []
    let index = 0
    for (const clip of deck.clips) {
        check()
        tell('正在导入主站音轨 ' + (++index) + ' / ' + deck.clips.length)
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
        const sample = reuse ? undefined : await prepareFlowDeckAudio(service, clip.track.label, deck.files[clip.id])
        const start = preserve && saved ? saved.start : clip.start
        const sourceEnd = sample?.duration ?? saved?.sourceEnd ?? clip.sourceEnd
        const end = preserve && saved ? saved.end : full ? sourceEnd : Math.min(clip.end, sourceEnd)
        if (end <= start) throw new Error('主站片段超出原音频时长。')
        const tick = Math.round(project.tempoMap.secondsToPPQN(clip.at))
        if (!Number.isSafeInteger(tick) || tick >= 0x7fffffff) throw new Error('音轨超出时间线范围。')
        plans.push({clip, source, preserve, saved, original, reuse, sample, start, end, tick})
    }
    const songs = await pendingSongs
    check()
    const files = new Map<string, SongInfo>()
    const anchors = project.editing.modify(() => {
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
            const regionId = UUID.toString(region.uuid), sampleId = sample?.uuid ?? saved!.sampleId
            const info = songs.get(clip.id)
            // 重开时仅为同一素材补齐缺失资料，不覆盖在 Studio 内已有的内容或替换后的音频。
            const reusedFile = !sample && region.optFile.unwrapOrNull()
            if (sample || reusedFile && UUID.toString(reusedFile.uuid) === sampleId) {
                const previousInfo = songInfo(project, regionId)
                const merged = {...info, ...previousInfo}
                if (merged.prompt) delete merged.creationDescription
                if (info || previousInfo)
                    files.set(sampleId, {...merged, prompt:merged.prompt ?? merged.creationDescription})
                if (info && (info.prompt && !previousInfo?.prompt || info.lyrics && !previousInfo?.lyrics ||
                    !merged.prompt && info.creationDescription && !previousInfo?.creationDescription))
                    storeSongInfo(project, regionId, merged)
            }
            return {id: clip.id, source, regionId, sampleId,
                at: preserve && saved && !sample ? saved.at : clip.at, start, end,
                sourceEnd: sample?.duration ?? saved?.sourceEnd ?? region.optFile.unwrap().endInSeconds}
        })]
    }, true).unwrap()
    if (files.size) canvasFiles.set(project, files)
    return anchors
}

type Open = (archive: Blob | undefined, name: string, prepare: (project: Project) => Promise<void>) => Promise<Project>

// 仅在账号和空白工程都未变化时替换工作台。保留主站传输，直到成功写回。
export async function openDeckTransfer(service: StudioService, id: string, open: Open,
    valid: () => boolean, tell: (text:string) => void) {
    const token = portalSession()
    const check = () => {
        if (!valid() || !token || portalSession() !== token)
            throw Error('工程或登录状态已变化，已停止导入。')
    }
    tell('正在读取主站音轨…')
    const deck = await readDeckTransfer(id)
    await verifyAccount(deck)
    check()
    const stored = await readDeckSnapshot(deck)
    check()
    let revision = stored?.revision
    let anchors: DeckAnchor[] = []
    const project = await open(stored?.archive, deck.projectKey, async pending => {
        anchors = await reconcileDeck(pending, service, deck, stored?.regions ?? [], check, tell)
        check()
    })
    // 输入 Blob 留在 IndexedDB，工作台内只保留关联信息。
    deck.files = {}
    const count = anchors.filter(a => audioRegion(project, a.regionId)).length
    return {
        project, count, account: deck.accountId,
        async sync(snapshot: () => Promise<Blob>, current: () => boolean) {
            const session = portalSession()
            const guard = () => {
                if (!current() || !session || portalSession() !== session)
                    throw Error('工程或账号已变化，请重新确认。')
            }
            guard()
            await verifyAccount(deck)
            guard()
            const result = deckChanges(project, anchors, deck.preserveStudioEdits)
            const archive = await snapshot()
            guard()
            revision = await saveDeckSnapshot(deck, {archive, regions: result.regions}, revision)
            guard()
            const ends = new Map(anchors.map(anchor => [anchor.id, anchor.sourceEnd]))
            sessionStorage.setItem(deckReturnKey, JSON.stringify({
                projectKey: deck.projectKey, nodeId: deck.selected, accountId: deck.accountId,
                studioScope: deck.studioScope, transferId: id,
                clips: deck.clips.map(clip => ({...clip, sourceEnd:ends.get(clip.id) ?? clip.sourceEnd})),
                changes: result.changes, viewport: deck.viewport
            }))
            return {url:deck.returnUrl, cleanup:()=>removeDeckTransfer(id)}
        }
    }
}
