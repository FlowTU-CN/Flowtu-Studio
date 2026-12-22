import {studioFetch, studioRoutes, readStudioJson, StudioSessionError} from './studio-api.ts'
import type {StudioService} from '../service/StudioService'
import type {SimpleSelection} from './simple-types'
import {selectedReference} from './WorkbenchAudio'
import {wavBytes} from './producer-audio.mjs'

type Analysis = {lyrics?: string, prompt?: string, origin: 'analysis'}
const rate = 24000, maxFrames = 60 * rate

// Decode to a fixed-rate listening copy. Re-encoding just the PCM removes
// embedded metadata. Keep an individual channel if stereo would cancel.
function mono(buffer: AudioBuffer, length: number) {
    const left = buffer.getChannelData(0)
    if (buffer.numberOfChannels === 1) return left.subarray(0, length)
    const right = buffer.getChannelData(1), centre = new Float32Array(length)
    let l = 0, r = 0, mid = 0
    for (let i = 0; i < length; i++) {
        const m = centre[i] = (left[i]+right[i]) * .5
        l += left[i]**2
        r += right[i]**2
        mid += m*m
    }
    return mid < .02 * (l+r) ? (l >= r ? left : right).subarray(0, length) : centre
}

// Balance chunk lengths, preferring a quiet 50 ms around each cut. Every
// sample belongs to one chunk so an intentionally repeated chorus survives.
function* parts(samples: Float32Array) {
    const count = Math.ceil(samples.length / maxFrames)
    let from = 0
    for (let i = 1; i <= count; i++) {
        let until = samples.length
        if (i < count) {
            const ideal = Math.round(samples.length*i/count)
            const low = Math.max(ideal-2*rate, samples.length-(count-i)*maxFrames)
            const high = Math.min(ideal+2*rate, from+maxFrames)
            let best = Infinity
            for (let cut = low; cut <= high; cut += rate/40) {
                let power = 0
                for (let j = cut-rate/40; j < cut+rate/40; j++) power += samples[j]**2
                if (power < best) {best = power; until = cut}
            }
        }
        const clip = samples.subarray(from, until)
        if (clip.some(x => Math.abs(x) > .00003)) yield clip
        from = until
    }
}

/** Called only by the workbench's explicit transcription action. A standalone
 * file takes precedence. Never fall back to the project mix or a signed parent. */
export async function transcribeSong(service: StudioService, area: SimpleSelection, file: Blob | undefined,
                                     signal: AbortSignal): Promise<Analysis> {
    signal.throwIfAborted()
    if (typeof location !== 'undefined' && location.protocol !== 'https:' && !['127.0.0.1','localhost','[::1]'].includes(location.hostname))
        throw Error('请通过 HTTPS 打开 Studio 后使用音频识别。')
    const selected = {...area}
    const source = file ?? await selectedReference(service, selected, true, signal)
    signal.throwIfAborted()
    if (!source.size || source.size > 128*1024*1024) throw Error('请选择不超过 128 MiB 的音频文件。')
    const bytes = await source.arrayBuffer()
    signal.throwIfAborted()
    const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes).catch(() => {
        signal.throwIfAborted()
        throw Error('无法读取识别用音频。')
    })
    signal.throwIfAborted()
    // selectedReference can pad very short selections for music providers.
    const length = file ? decoded.length : Math.min(decoded.length, Math.round((selected.end-selected.start)*rate))
    if (!(length >= .05*rate && length <= 307.001*rate)) throw Error('请在本轨上选择 0.05 至 307 秒的音频。')
    const lyrics: string[] = [], styles = new Set<string>()
    const samples = mono(decoded, length)
    let sent = false
    for (const clip of parts(samples)) {
        signal.throwIfAborted()
        const timeout = AbortSignal.timeout(100000)
        const response = await studioFetch(studioRoutes['agent/song-transcription'], {
            method:'POST',
            headers:{'content-type':'audio/wav', 'x-flowtu-action':'transcribe-song'},
            body:wavBytes([clip], rate), signal:AbortSignal.any([signal, timeout])
        }).catch(error => {
            signal.throwIfAborted()
            if (error instanceof StudioSessionError) throw error
            throw Error(timeout.aborted ? '模型响应超时，请检查用量后再试。' : '音频识别暂不可用，请稍后重试。')
        })
        sent = true
        const data = await readStudioJson(response)
        signal.throwIfAborted()
        if (!response.ok || data?.origin !== 'analysis')
            throw Error(typeof data?.error === 'string' ? data.error : '音频识别暂不可用，请稍后重试。')
        if (typeof data.lyrics === 'string' && data.lyrics.trim()) lyrics.push(data.lyrics.trim())
        if (typeof data.prompt === 'string' && data.prompt.trim()) styles.add(data.prompt.trim())
    }
    signal.throwIfAborted()
    if (!sent) throw Error('本次选区导出为静音，未提交。请检查片段位置和音源加载状态。')
    return {origin:'analysis', ...lyrics.length ? {lyrics:lyrics.join('\n')} : {},
        ...styles.size ? {prompt:[...styles].join('\n')} : {}}
}
