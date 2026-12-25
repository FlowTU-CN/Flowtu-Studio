import {analyzeWave} from './analysis-jobs.ts'
import {analysisEndpoint, isPortalOrigin, platformFetch} from '../studio-transport.mjs'
export const labels = {
  input: '参考音频', render: '读取选区音频', request: '请求本地分析', receiving: '接收音频', validated: '校验音频',
  starting: '启动分析器', decoding: '解码音频', tonality: '检测调性', model: '载入模型', chords: '识别和弦',
  spelling: '整理和弦记谱', beats: '检测拍点', pulse: '估算节拍脉冲', tempo: '生成速度与拍号',
  transcribing: '转录乐器与音符', notes: '整理音符', unpack: '解包 MIDI 声部', result: '分析结果',
  cache: '检查模型缓存', download: '下载速度模型', bpm: '检测速度', material: '分析音频素材',
}
export async function requestAnalysis(path, wav, signal, trace, onData) {
  if (isPortalOrigin()) {
    if (!path.startsWith(analysisEndpoint)) throw Error('分析地址无效。')
    return analyzeWave(path.slice(analysisEndpoint.length), wav, signal, trace)
  }
  const bytes = wav.byteLength ?? wav.size
  trace.step('request', Number.isFinite(bytes) ? 'WAV · ' + (bytes / 1024 / 1024).toFixed(2) + ' MiB' : '发送选区音频至本机分析器。')
  const pending = platformFetch(path, {
    method: 'POST', headers: { 'Content-Type': 'audio/wav', Accept: 'application/x-ndjson' }, body: wav, signal,
  })
  wav = undefined
  const response = await pending
  signal.throwIfAborted()
  if (!response.ok) {
    if (onData && [401, 403, 429].includes(response.status)) {
      void response.body?.cancel().catch(() => {})
      throw Object.assign(new Error('HTTP ' + response.status), {status:response.status, retryAfter:response.headers.get('Retry-After')})
    }
    const data = await response.json().catch(() => ({}))
    const message = data?.error?.message || data?.error || '分析服务不可用（HTTP ' + response.status + '）'
    throw Object.assign(new Error(message), {status:response.status, retryAfter:response.headers.get('Retry-After')})
  }
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) return response.json()
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const fragments = []
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, {once:true})
  try {
    onData?.()
    while (true) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (value?.byteLength) onData?.()
      const lines = (done ? decoder.decode() : decoder.decode(value, { stream: true })).split('\n')
      for (const [i, piece] of lines.entries()) {
        if (piece) fragments.push(piece)
        if (i === lines.length - 1 && !done) break
        const line = fragments.join('')
        fragments.length = 0
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (event.type === 'error') throw new Error(event.error?.message || event.error || '分析失败。')
        if (event.type === 'result') return event.result
        if (event.type === 'stage') {
          const {completed, total} = event
          const valid = Number.isSafeInteger(completed) && Number.isSafeInteger(total) &&
            total > 0 && completed >= 0 && completed <= total
          const detail = valid ? '已处理 ' + completed + ' / ' + total + ' 个模型窗口' : undefined
          trace.step(event.stage, detail, valid ? {completed, total} : undefined)
        }
      }
      if (done) throw new Error('分析连接中断，尚未收到结果。')
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!signal.aborted) cancel()
    reader.releaseLock()
  }
}
