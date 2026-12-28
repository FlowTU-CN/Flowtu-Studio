import type {DeckClip} from './flowdeck-transfer'
import type {SongInfo} from './SongInfo'
import {normalizeSongInfo} from './SongTags.ts'
import {platformFetch, portalSession, songDetailPath} from './studio-transport.mjs'

// 画布单曲和分轨的 sourceKey 均为数组。第一项可能是歌曲 ID，也可能是去掉签名的音频地址。
function sourceSong(clip: DeckClip): string | undefined {
    const {sourceKey, audioUrl} = clip.track
    let source: unknown = audioUrl
    if (sourceKey) {
        try {
            const parts: unknown = JSON.parse(sourceKey)
            if (!Array.isArray(parts)) return
            source = parts[0]
        } catch { return }
    }
    if (typeof source !== 'string') return
    if (songDetailPath(source)) return source
    try {
        const url = new URL(source, location.origin)
        if (url.origin !== location.origin) return
        const match = /^\/api\/e\/me\/songs\/([^/]+)\/audio$/.exec(url.pathname)
        if (match) return decodeURIComponent(match[1])
    } catch { return }
    return undefined
}

type Details = {info?: SongInfo; parent?: string}

async function fetchDetails(key: string, signal: AbortSignal): Promise<Details | undefined> {
    const path = songDetailPath(key)
    if (!path) return
    try {
        const response = await platformFetch(path, {signal, headers: {Accept:'application/json'}})
        if (!response.ok) return
        const item = (await response.json())?.song
        if (item?.songKey !== key || !item.song) return
        const song = item.song
        const lyrics = Array.isArray(song.lyrics)
            ? song.lyrics.filter((line: unknown) => typeof line === 'string').join('\n')
            : song.lyrics
        // 仅保存用户原话。扩写提示词、风格、分享令牌和完整响应不得进入工程。
        // Older canvas records can retain the creator's input in flowtuInput.
        // A copied node may also mirror the generated text there, so reject aliases.
        const input = song.metadata?.flowtuInput
        const saved = [song.originalPrompt, input?.originalPrompt].find(v => typeof v === 'string' && v.trim())
        const text = typeof input?.prompt === 'string' ? input.prompt.trim() : ''
        const copied = [song.generationPrompt, song.prompt].some(v => typeof v === 'string' && v.trim() === text)
        const info = normalizeSongInfo({origin:'studio', lyrics, prompt:saved ?? (copied ? undefined : text)})
        const parent = (song.assetType === 'clip' || song.assetType === 'stem') &&
            typeof song.sourceSongKey === 'string' ? song.sourceSongKey : undefined
        return {info, parent}
    } catch { return }
}

// 简单模式的创作方案与用户原话分开保存。仅提取描述，不把整份方案写进工程。
async function libraryDescription(key: string, signal: AbortSignal): Promise<string | undefined> {
    const path = songDetailPath(key)
    if (!path) return
    try {
        const response = await platformFetch(path + '?view=library', {signal, headers: {Accept:'application/json'}})
        if (!response.ok) return
        const song = (await response.json())?.song
        if (song?.songKey !== key || song.state !== 'active' || song.assetType !== 'song') return
        const value = song.creation?.styleText
        if (typeof value === 'string' && value.trim()) return value
    } catch { /* 资产库不可用时仍保留普通详情的歌词。 */ }
    return undefined
}

// 每次导入单独去重。与解码并行，整批共用超时，资料查询失败不阻断音频。
export async function readDeckSongs(clips: DeckClip[]) {
    const session = portalSession()
    const result = new Map<string, SongInfo>()
    if (!session) return result
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    const cache = new Map<string, Promise<Details | undefined>>()
    function get(key: string) {
        let request = cache.get(key)
        if (!request && !controller.signal.aborted && portalSession() === session) {
            request = fetchDetails(key, controller.signal)
            cache.set(key, request)
        }
        return request
    }
    const descriptions = new Map<string, Promise<string | undefined>>()
    function description(key: string) {
        if (controller.signal.aborted || portalSession() !== session) return
        let request = descriptions.get(key)
        if (!request) {
            request = libraryDescription(key, controller.signal)
            descriptions.set(key, request)
        }
        return request
    }
    const queue = clips.values()
    async function worker() {
        for (const clip of queue) {
            const key = sourceSong(clip)
            if (!key) continue
            const details = await get(key)
            if (!details) continue
            // 单独入库的片段或声部只保留了来源歌曲键，最多回查一层。
            const parent = details.parent && (!details.info?.lyrics || !details.info?.prompt)
                ? (await get(details.parent))?.info : undefined
            const merged = {...parent, ...details.info}
            if (!merged.prompt) merged.creationDescription = await description(details.parent || key)
            const info = normalizeSongInfo({...merged, origin:'studio'})
            if (info) result.set(clip.id, info)
        }
    }
    try {
        await Promise.all(Array.from({length: Math.min(4, clips.length)}, worker))
        if (portalSession() !== session) result.clear()
        return result
    } finally { clearTimeout(timeout) }
}
