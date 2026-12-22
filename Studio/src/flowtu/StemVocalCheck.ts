type VoiceCheck = 'vocals' | 'instrumental' | 'unknown'

/** Check sound, never filenames or track labels. Only bounded copies of PCM
 * cross the worker boundary, so transferring them cannot detach the DAW buffer. */
export async function checkStemVocals(buffer:AudioBuffer, signal?:AbortSignal):Promise<VoiceCheck> {
    signal?.throwIfAborted()
    if (typeof Worker === 'undefined' || !buffer.numberOfChannels || !(buffer.duration >= .25)) return 'unknown'
    const rate = buffer.sampleRate
    const width = Math.min(buffer.length, Math.round(rate * 2.88))
    const count = Math.min(14, Math.ceil(buffer.length / width))
    let worker:Worker | undefined
    try {
        const windows = Array.from({length:count}, (_, i) => {
            const start = Math.round((buffer.length - width) * i / Math.max(1, count - 1))
            return Array.from({length:Math.min(2,buffer.numberOfChannels)}, (_, ch) =>
                buffer.getChannelData(ch).slice(start, start + width))
        })
        const detector = worker = new Worker((import.meta.env?.BASE_URL ?? '/') + 'studio-vocals/detect.js', {name:'FlowTU vocal check'})
        return await new Promise<VoiceCheck>((resolve, reject) => {
            const finish = (result:VoiceCheck) => {
                clearTimeout(timer)
                signal?.removeEventListener('abort',abort)
                if (signal?.aborted) reject(signal.reason)
                else resolve(result)
            }
            const abort = () => finish('unknown')
            const timer = setTimeout(abort, 30_000)
            signal?.addEventListener('abort',abort,{once:true})
            detector.onmessage = ({data}) => finish(data === 'vocals' || data === 'instrumental' ? data : 'unknown')
            detector.onerror = detector.onmessageerror = abort
            try { detector.postMessage({rate, windows}, windows.flat().map(channel => channel.buffer)) }
            catch { finish('unknown') }
        })
    } catch {
        signal?.throwIfAborted()
        return 'unknown'
    } finally {
        worker?.terminate()
    }
}
