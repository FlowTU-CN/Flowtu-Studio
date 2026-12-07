import {LoopableRegion, PPQN, WavFile} from '@opendaw/lib-dsp'
import {UUID} from '@opendaw/lib-std'
import {SoundfontDeviceBoxAdapter, type AudioUnitBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {collectCubaseClips, type CubaseClips} from './cubase-clips.js'
import {cubaseProject, storeProjectFiles} from './cubase-project.js'
import {areaFrames, exportTracks, prepareExportCopy, renderArea, type ExportTrack} from './work-area-render'
import {projectExtent} from './work-area'
import {studioAuthHeaders} from './studio-auth'
import {tr} from './studio-language'

export type ExchangeTarget = 'cubase' | 'logic' | 'protools'
type ExportPhase = 'converting' | 'packaging'
type Note = {start: number; end: number; pitch: number; velocity: number}
type Voice = ExportTrack & {program: number; isDrum: boolean; notes: Note[]}
type MidiEvent = {tick: number; priority: number; bytes: number[]}
export type ExchangeScore = ReturnType<typeof collectScore>
export type Exchange = {
    name: string
    durationSeconds: number
    tracks: (ExportTrack & {wav: Blob})[]
    master: Blob
    score: ExchangeScore
    cubaseClips?: CubaseClips
}
export const exchangeRate = 48000
const ppq = PPQN.Quarter
const maxExchange = 2 ** 31 - 65536
export const exchangeName = (name: string) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 96) || 'FlowTU Studio'

export function collectScore(project: Project, endTick: number, rows: ExportTrack[]) {
    const units = new Map<string, AudioUnitBoxAdapter>(project.rootBoxAdapter.audioUnits.adapters().map(unit => [UUID.toString(unit.uuid), unit]))
    const tracks: Voice[] = [], times = new Set([0, endTick])
    for (const row of rows) {
        const unit = units.get(row.unit)!
        const notes: Note[] = []
        for (const lane of unit.tracks.values()) {
            if (!row.lanes.includes(UUID.toString(lane.uuid)) || !lane.enabled.getValue()) continue
            for (const region of lane.regions.collection.asArray()) {
                if (!region.isNoteRegion() || region.mute || region.loopDuration <= 0) continue
                const items = region.optCollection.unwrapOrNull()?.events.asArray() ?? []
                if (!items.length) continue
                for (const pass of LoopableRegion.locateLoops(region, region.position, Math.min(endTick, region.complete))) {
                    for (const note of items) {
                        const onset = pass.rawStart + note.position
                        if (onset >= pass.resultEnd) break
                        if (!note.chance || !note.velocity) continue
                        const pitch = Math.max(0, Math.min(127, Math.round(note.pitch)))
                        const velocity = Math.max(1, Math.min(127, Math.round(note.velocity * 127)))
                        for (let hit = 0; hit < note.playCount; hit++) {
                            const offset = Math.floor(note.computeCurveValue(hit / note.playCount) * note.duration)
                            const next = Math.floor(note.computeCurveValue((hit + 1) / note.playCount) * note.duration)
                            const start = Math.round(Math.max(pass.resultStart, onset + offset))
                            const end = Math.round(Math.min(pass.resultEnd, onset + next))
                            if (end <= start) continue
                            if (notes.length >= 200000) throw new Error('Too many MIDI notes to export.')
                            notes.push({start, end, pitch, velocity})
                            times.add(start); times.add(end)
                        }
                    }
                }
            }
        }
        if (!notes.length) continue
        const device = unit.input.adapter().unwrapOrNull()
        const preset = device instanceof SoundfontDeviceBoxAdapter
            ? device.soundfont.unwrapOrNull()?.presets[device.presetIndex]?.header : undefined
        tracks.push({...row, program:preset?.preset ?? 0, isDrum:preset?.bank === 128, notes})
    }
    const timeline = project.timelineBoxAdapter, map = project.tempoMap
    const exact = new Set([0])
    if (project.timelineBox.tempoTrack.enabled.getValue()) {
        for (const event of timeline.tempoTrackEvents.unwrap().events.asArray()) {
            if (event.position >= 0 && event.position < endTick) exact.add(Math.round(event.position))
        }
        for (const tick of exact) {
            times.add(tick)
            if (tick + 1 < endTick) times.add(tick + 1)
        }
        // SMF uses stepped tempi. Sample ramps and pin every MIDI note edge.
        for (let tick = ppq / 8; tick < endTick; tick += ppq / 8) times.add(tick)
    }
    const sorted = [...times].sort((a, b) => a - b), tempos: {tick: number; bpm: number}[] = []
    let lastMicros = -1
    for (const [i, tick] of sorted.entries()) {
        const next = sorted[i + 1]
        const micros = Math.max(1, Math.min(0xffffff, Math.round(next === undefined || exact.has(tick)
            ? 60000000 / map.getTempoAt(tick) : map.intervalToSeconds(tick, next) * ppq * 1000000 / (next - tick))))
        if (micros !== lastMicros) tempos.push({tick, bpm:60000000 / micros})
        lastMicros = micros
    }
    const meters = [...timeline.signatureTrack.iterateAll()].filter(s => s.accumulatedPpqn <= endTick)
        .map(s => ({tick: Math.max(0, s.accumulatedPpqn), numerator:s.nominator, denominator:s.denominator}))
    return {ppq, endTick, tempos, meters, tracks}
}

function variable(value: number) {
    const bytes = [value & 127]
    while ((value = Math.floor(value / 128)) > 0) bytes.unshift((value & 127) | 128)
    return bytes
}

function midiChunk(name: string, events: MidiEvent[]) {
    const utf8 = new TextEncoder().encode(name)
    const data = [0, 255, 3, ...variable(utf8.length), ...utf8]
    let last = 0
    for (const event of events.sort((a, b) => a.tick - b.tick || a.priority - b.priority)) {
        data.push(...variable(event.tick - last), ...event.bytes)
        last = event.tick
    }
    data.push(0, 255, 47, 0)
    const chunk = new Uint8Array(data.length + 8)
    chunk.set([77, 84, 114, 107])
    new DataView(chunk.buffer).setUint32(4, data.length)
    chunk.set(data, 8)
    return chunk
}

export function exchangeMidi(score: ExchangeScore) {
    const conductor = score.tempos.map(({tick, bpm}) => {
        const us = Math.round(60000000 / bpm)
        return {tick, priority:0, bytes:[255, 81, 3, us >>> 16, us >>> 8 & 255, us & 255]}
    })
    for (const {tick, numerator, denominator} of score.meters)
        conductor.push({tick, priority:1, bytes:[255, 88, 4, numerator, Math.round(Math.log2(denominator)), 24, 8]})
    const chunks = [midiChunk('Tempo', conductor)]
    let melodic = 0, drums = 0
    for (const {name, program, isDrum, notes} of score.tracks) {
        const n = isDrum ? drums++ : melodic++
        const channel = isDrum ? 9 : n % 15 + (n % 15 >= 9 ? 1 : 0)
        const port = isDrum ? n : Math.floor(n / 15)
        const events = [
            {tick:0, priority:-2, bytes:[255, 33, 1, port & 127]},
            {tick:0, priority:-1, bytes:[192 | channel, program & 127]}
        ]
        for (const note of notes) {
            events.push({tick:note.start, priority:1, bytes:[144 | channel, note.pitch, note.velocity]})
            events.push({tick:note.end, priority:0, bytes:[128 | channel, note.pitch, 0]})
        }
        chunks.push(midiChunk(name, events))
    }
    const file = new Uint8Array(14 + chunks.reduce((total, item) => total + item.length, 0))
    file.set([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, chunks.length >>> 8, chunks.length & 255, ppq >>> 8, ppq & 255])
    let at = 14
    for (const chunk of chunks) {file.set(chunk, at); at += chunk.length}
    return file
}

export async function collectExchange(project: Project, name: string, withClips: boolean, signal: AbortSignal,
                                      report: (fraction: number) => void): Promise<Exchange> {
    const area = projectExtent(project)
    if (!(area.end > 0)) throw new Error('Add an audio or MIDI clip to the timeline first.')
    const snapshot = project.copy()
    try {
        const rows = exportTracks(snapshot)
        if (!rows.length) throw new Error('The project has no tracks to export.')
        const {to} = areaFrames(snapshot, area, exchangeRate)
        const renderedBytes = (rows.length + 1) * (to * 6 + 1024)
        if (renderedBytes >= maxExchange) throw new Error('The DAW export exceeds its 2 GiB audio limit.')
        const score = collectScore(snapshot, area.end, rows)
        const tracks: Exchange['tracks'] = []
        let master: Blob | undefined
        const steps = rows.length + 1
        for (const [index, row] of [...rows, undefined].entries()) {
            signal.throwIfAborted()
            const copy = snapshot.copy()
            try {
                prepareExportCopy(copy, true, row)
                const audio = await renderArea(copy, area, exchangeRate, signal, value => report((index + value) / steps))
                const wav = new Blob([WavFile.encodeInts24(audio)], {type:'audio/wav'})
                if (row) tracks.push({...row, wav})
                else master = wav
            } finally {copy.terminate()}
        }
        return {name, tracks, master:master!, durationSeconds:to / exchangeRate, score,
            cubaseClips:withClips ? await collectCubaseClips(snapshot, rows, signal, renderedBytes) : undefined}
    } finally {snapshot.terminate()}
}

function retryDelay(value: string | null) {
    if (!value) return undefined
    const seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000
    return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined
}

async function aafFailure(response: Response) {
    switch (response.status) {
        case 401: return tr('Sign in again to export AAF.')
        case 413: return tr('The AAF service rejected the audio size.')
        case 429: {
            const seconds = retryDelay(response.headers.get('retry-after'))
            return seconds === undefined ? tr('The AAF service is busy. Try again shortly.')
                : tr('The AAF service is busy. Try again in {0} seconds.', seconds)
        }
        case 504: return tr('AAF conversion timed out. Try a shorter project.')
        default: {
            const detail = await response.json().catch(() => undefined)
            return typeof detail?.message === 'string' && detail.message.trim()
                ? detail.message : tr('The AAF conversion service could not export this project.') + ` (HTTP ${response.status})`
        }
    }
}

async function convertAaf(exchange: Exchange, signal: AbortSignal, converting: () => void) {
    const tracks = exchange.tracks
    const files = new Map<string, Blob | string>([['tracks.json', JSON.stringify({
        name:exchange.name, tracks:tracks.map(({name}) => ({name}))
    })]])
    tracks.forEach(({wav}, index) => files.set(index + '.wav', wav))
    const body = await storeProjectFiles(files, signal)
    if (body.size >= 2 ** 31) throw new Error('The AAF service rejected the audio size.')
    converting()
    const response = await fetch('/api/e/me/studio/daw-exchange/aaf', {
        method:'POST', headers:studioAuthHeaders({'Content-Type':'application/zip'}), credentials:'same-origin',
        redirect:'error', body, signal
    })
    if (!response.ok) throw new Error(await aafFailure(response))
    if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream')
        throw new Error('The AAF conversion service returned an invalid file.')
    const format = new Uint8Array([208, 207, 17, 224, 161, 177, 26, 225])
    const media = await response.blob()
    const prefix = new Uint8Array(await media.slice(0, format.length).arrayBuffer())
    if (media.size <= format.length || media.size >= maxExchange || !format.every((byte, i) => prefix[i] === byte))
        throw new Error('The AAF conversion service returned an invalid file.')
    return media
}

export async function exportExchange(project: Project, name: string, target: ExchangeTarget, separateMedia: boolean,
                                     signal: AbortSignal, report: (fraction: number) => void,
                                     onPhase: (phase: ExportPhase) => void = () => {}) {
    const exchange = await collectExchange(project, name, target === 'cubase', signal, value => report(.8 * value))
    if (target === 'cubase') {
        const files = new Map<string, Blob>()
        const projectFile = await cubaseProject(exchange, signal, separateMedia ? (path, audio) => files.set(path, audio) : undefined)
        files.set(exchangeName(name) + '.dawproject', projectFile)
        report(.9)
        return separateMedia ? storeProjectFiles(files, signal) : projectFile
    }
    const media = await convertAaf(exchange, signal, () => onPhase('converting'))
    report(.92)
    onPhase('packaging')
    const host = target === 'logic' ? 'Logic Pro' : 'Pro Tools'
    const files = new Map<string, Blob | Uint8Array<ArrayBuffer> | string>([
        [exchangeName(name) + '.aaf', media], ['Master.wav', exchange.master], ['Notes and Tempo.mid', exchangeMidi(exchange.score)],
        ['Read me.txt', [
            'FlowTU Studio → ' + host,
            'Extract the ZIP and import the AAF into a 48 kHz session. The embedded stereo tracks start at project zero.',
            'Import Notes and Tempo.mid at project zero to edit the notes, tempo and meter. Assign instruments and mute the corresponding printed tracks.',
            'Master.wav contains the stereo reference mix. The audio prints include effects. Plug-ins and automation remain editable in the Studio project.'
        ].join('\n')]
    ])
    return storeProjectFiles(files, signal)
}
