import {musicEndpoint, platformFetch} from './studio-transport.mjs'
import {AudioData, WavFile} from '@opendaw/lib-dsp'
import {MetaData, TrackType} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {liteTracks} from './lite-track-edit'
import {pickupInfo} from './StudioConductor'
import {timelinePosition} from './timeline-seek'
import type {SimpleSelection} from './simple-types'

import type {GenerationKind,HistoryMode} from './lyria-actions'
import {localStemHeaders} from './music-separation'
import {projectMusicFetch} from './lyria-portable'
import {normalizeSongInfo} from './SongTags'
import {lyriaSongRequest} from './smart-music'
export type {GenerationKind,HistoryMode} from './lyria-actions'
export {detectLyriaAction} from './lyria-actions'
export type MusicReference = {mimeType: 'audio/mpeg' | 'audio/wav' | 'audio/mp4', data: string}
export type MusicStatus = {configured: boolean, provider: string, model: string, capabilities: string[],
    projectOriginals?:boolean,
    mureka?:{configured:boolean,model:string,capabilities:string[]},
    separation?: {recipient:string,configured:boolean,instrumentalOnly:boolean,provider:string,model:string,instruments:string[]}}
export type MusicInput = {
    kind: GenerationKind, instrument: string, style: string, prompt: string, bpm: number, key: string,
    start: number, duration: number, tracks: string[], hifi: boolean, reference?: MusicReference,
    parent?:string, history?:HistoryMode, guide?:string, contextual?:boolean,
    layerRange?:{offset:number,length:number}
    sourceRange?:{offset:number,length:number}
    lyrics?:string,instrumental?:boolean,lyricEdit?:boolean
}

const families: [RegExp,string][] = [
    [/drum|beat|percussion|鼓|打击/i, 'Drums'], [/bass|贝斯/i, 'Bass'], [/guitar|吉他/i, 'Guitar'],
    [/piano|keyboard|keys|钢琴|键盘/i, 'Keys'], [/strings|violin|cello|弦乐|提琴/i, 'Strings'],
    [/synth|pad|合成器/i, 'Synth'], [/vocals?|人声/i, 'Vocals']
]

// Do not send track names or file names. Solo is a monitoring choice. Retain every active accompaniment part.
export function musicContext(p: Project, selection: SimpleSelection, seconds: number, includeTracks: boolean, bars = 0) {
    const ranged = selection.end > selection.start
    const start = ranged ? selection.start : p.tempoMap.ppqnToSeconds(timelinePosition(p))
    const at = Math.round(p.tempoMap.secondsToPPQN(start))
    const signature = p.timelineBoxAdapter.signatureTrack
    const musicStart = Math.max(at,pickupInfo(p).first)
    let until = musicStart
    for (let i = 0; i < bars; i++) until += signature.barLengthAt(until)
    const duration = ranged ? selection.end - selection.start :
        bars ? p.tempoMap.intervalToSeconds(at, until) : seconds
    const rows = includeTracks ? liteTracks(p) : []
    const tracks = rows.filter(row => row.track.enabled.getValue() && !row.unit.box.mute.getValue()
        && row.unit.box.volume.getValue() > -100
        && row.clips.some(c => !c.region.mute && c.start < start + duration && c.end > start))
        .map(row => families.find(([pattern]) => pattern.test(row.label))?.[1]
            ?? (row.track.type === TrackType.Notes ? 'MIDI' : 'Audio'))
    return {start, duration, tracks, bpm: +p.tempoMap.getTempoAt(musicStart).toFixed(2)}
}

// Only include chord symbols, never free-form section names, notes, or clip metadata.
export function musicHarmony(p: Project, start: number, duration: number) {
    const raw = MetaData.read(p.rootBox, 'flowtu:timeline:Chords:v1')
    const at = Math.round(p.tempoMap.secondsToPPQN(start))
    const to = Math.round(p.tempoMap.secondsToPPQN(start + duration))
    const meter = p.timelineBoxAdapter.signatureTrack.signatureAt(Math.max(at,pickupInfo(p).first)).join('/')
    const chords = Array.isArray(raw) ? raw.flatMap(o =>
        o && typeof o === 'object' && !Array.isArray(o) && typeof o.at === 'number' &&
        typeof o.name === 'string' && /^[A-G][b♯♭#]?(?:m|M|maj|min|dim|aug|add|sus)?[0-9]{0,2}(?:\/[A-G][b♯♭#]?)?$/.test(o.name)
            ? [{at:o.at,name:o.name,end:typeof o.end==='number'?o.end:undefined}] : []) : []
    const changes = chords.filter((c,i) => c.at < to && (c.end===undefined||c.end>at) && (!chords[i+1] || chords[i+1].at > at))
        .slice(0,32).map(c => c.name+' at '+Math.max(0,p.tempoMap.ppqnToSeconds(c.at)-start).toFixed(2)+'s')
    return 'Meter '+meter+'.'+(changes.length ? ' Chord changes: '+changes.join(', ')+'.' : '')
}

export async function readMusicReference(file: File, mureka=false): Promise<MusicReference> {
    if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('请选择不超过 10 MB 的非空参考音频。')
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    const head = String.fromCharCode(...bytes)
    const wav = head.startsWith('RIFF') && head.slice(8, 12) === 'WAVE'
    const mp3 = head.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224)
    const m4a = mureka && head.slice(4,8)==='ftyp' && /\.m4a$/i.test(file.name)
    if (!m4a && (!wav || !/\.wav$/i.test(file.name)) && (!mp3 || !/\.mp3$/i.test(file.name))) {
        throw new Error(mureka?'分轨请使用 MP3、M4A 或 WAV 文件。':'请使用 MP3 或 WAV 格式的纯器乐文件。')
    }
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('无法读取参考音频，请重新选择。'))
        reader.onload = () => resolve({mimeType: m4a?'audio/mp4':wav ? 'audio/wav' : 'audio/mpeg', data: String(reader.result).split(',')[1]})
        reader.readAsDataURL(file)
    })
}

export async function requestMusic(input: MusicInput, signal: AbortSignal, provider?:string, project?:Project) {
    const send=project&&input.history==='signed'&&(!provider||provider==='Lyria')?
        projectMusicFetch(project,input.kind==='song-gen'?undefined:input.parent):platformFetch
    const res = await send(musicEndpoint+input.kind, {
        method: 'POST', headers: {'Content-Type': 'application/json',...input.kind==='separate'?localStemHeaders:{}},
        body: JSON.stringify(input.kind==='separate'?{provider,instrument:input.instrument,reference:input.reference,hifi:input.hifi,parent:input.parent,
            instrumentalReference:provider==='Lyria'&&input.reference&&!input.parent?true:undefined,history:input.history}:
            input.kind==='song-gen'?lyriaSongRequest(input):input), signal
    })
    const type = res.headers.get('content-type')?.split(';')[0].toLowerCase()
    if (!res.ok || !type?.startsWith('audio/')) {
        const body = await res.json().catch(() => null)
        throw Object.assign(new Error(typeof body?.error === 'string' ? body.error.slice(0, 420) : '没有收到可播放的音频，请检查音乐生成服务。'),{status:res.status})
    }
    const file = await res.blob()
    if (!file.size) throw new Error('收到空音频，无法试听。')
    const metadata=(res as Response&{songText?:unknown}).songText
    let songInfo
    if(typeof metadata==='string'){
        try{songInfo=normalizeSongInfo(JSON.parse(metadata))}catch{/* Keep paid audio even for malformed optional metadata. */}
    }
    return {file,version:res.headers.get('X-Flowtu-Version')??undefined,songInfo}
}

// Trim locally *before* import so acceptance is a single native undo operation.
// Use a short fade only at the artificial cut. The untouched take remains downloadable.
export function trimMusic(buffer: AudioBuffer, seconds: number, offset=0) {
    const first = Math.max(0, Math.round(buffer.sampleRate * offset))
    if (first >= buffer.length) throw Error("生成结果未覆盖请求区间。")
    const length = Math.min(buffer.length-first, Math.max(1, Math.round(buffer.sampleRate * seconds)))
    const audio = AudioData.create(buffer.sampleRate, length, buffer.numberOfChannels)
    const fade = Math.min(length, Math.ceil(buffer.sampleRate * .005))
    audio.frames.forEach((channel, i) => {
        channel.set(buffer.getChannelData(i).subarray(first, first+length))
        if(first) for(let j=0;j<fade;j++) channel[j]*=j/fade
        if (first+length < buffer.length) {
            for (let j = 0; j < fade; j++) channel[length - j - 1] *= j / fade
        }
    })
    return new Blob([WavFile.encodeFloats(audio)], {type: 'audio/wav'})
}

export function previewPeaks(buffer: AudioBuffer) {
    const channel = buffer.getChannelData(0)
    const steps = 128, perStep = Math.max(1, Math.ceil(channel.length / steps))
    return Array.from({length: steps}, (_,i) => {
        let max = 0
        const end = Math.min(channel.length, (i+1) * perStep)
        for (let j = i * perStep; j < end; j += 4) max = Math.max(max, Math.abs(channel[j]))
        return Math.min(1, Math.sqrt(max))
    })
}
