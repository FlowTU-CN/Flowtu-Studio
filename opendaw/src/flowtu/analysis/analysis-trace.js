// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import {runAudioAnalysis} from '../studio-audio-analysis.ts'
import {analysisSession} from '../analysis-capabilities.ts'
import { t } from '../analysis-language.ts'
// A run only contains work reported by the browser or the local analysis worker.
import { workerRows } from '../analysis-messages.ts'
import { openLoomMonitor } from './loom-monitor.js'

const titles = { chords: 'Chord analysis', tempo: 'Tempo and meter analysis', midi: 'Audio to MIDI', bpm: 'BPM detection', material: 'Material analysis' }
const labels = {
  input: 'Reference audio', render: 'Read selected audio', uploading: 'Uploading reference audio', submitting: 'Submitting analysis task', queued: 'Queued', fetching: 'Fetching audio', request: 'Server analysis', receiving: 'Receive audio', validated: 'Validate audio',
  starting: 'Start analysis', decoding: 'Decode audio', tonality: 'Detect key', model: 'Load model', chords: 'Detect chords',
  spelling: 'Spell chord names', beats: 'Detect beats', pulse: 'Estimate pulse', tempo: 'Build tempo and meter map',
  separating: 'Separate instruments', transcribing: 'Transcribe instruments and notes', notes: 'Organize notes', unpack: 'Unpack MIDI parts', result: 'Analysis results',
  cache: 'Check model cache', download: 'Download tempo model', bpm: 'Estimate tempo', material: 'Analyze audio material',
}
const explanations = {
  render: 'Render the selected timeline clips for analysis.',
  receiving: 'The analysis service is receiving the selected WAV audio.', validated: 'The WAV header is valid.',
  starting: 'Start the audio analysis task.', decoding: 'Decode audio samples for the model.',
  tonality: 'Estimate the key and key signature of the clip.', chords: 'Identify chords and their boundaries in the audio.',
  spelling: 'Use the key to choose enharmonic chord spellings.', beats: 'Locate beats and downbeats.',
  pulse: 'Align beats to transients.', tempo: 'Estimate tempo and meter from successive beats.',
  transcribing: 'Detect pitch, onset and duration for each part.', notes: 'Arrange the pitch, duration and velocity of each part.',
  unpack: 'Read notes and track data from each MIDI part.', cache: 'Check for a locally cached tempo model.',
  bpm: 'Estimate beats per minute from the selected audio.', material: 'Analyze duration and note onsets.',
}
const models = { chords: 'ChordFormer Full', tempo: 'Beat This!', midi: 'Dettato' }
const statusLabel = { pending: 'Pending', active: 'In progress', done: 'Completed', error: 'Failed', cancelled: 'Cancelled' }
const workerMessages = new Map(workerRows.split('\n').map(row => {
  const [key, source] = row.split('|')
  return [source, key]
}))
workerMessages.set('当前音频超过 512 MB，请选择较短的片段。', 'The audio exceeds 512 MB. Choose a shorter clip.')
workerMessages.set('音频采样含有无效值。', 'The audio contains invalid samples.')
function localizeWorkerMessage(detail) {
  if (typeof detail !== 'string') return detail
  // Keep unknown diagnostic text, paths and error codes from the worker.
  let message = detail
  for (const [source, key] of workerMessages) {
    if (message.includes(source)) message = message.replace(source, () => t(key) + (message.endsWith(source) ? '' : ' '))
  }
  return message
}
function localizeWorkerResult(result) {
  if (Array.isArray(result?.warnings)) return { ...result, warnings: result.warnings.map(localizeWorkerMessage) }
  return result
}

// A completed trace may be opened in another language. Store scalar message
// arguments with the trace and defer formatting until the monitor reads it.
export const traceMessage = (key, ...args) => () => t(key, ...args)
export const traceJoin = (...parts) => () => parts.map(part => typeof part === 'function' ? part() : part)
  .filter(Boolean).join(' · ')
const last = new WeakMap()
const history = new EventTarget()

export function attachLastAnalysis(button, service) {
  const latest = () => service.hasProfile ? last.get(service.project) : undefined
  const update = () => { button.hidden = !latest() }
  const observer = service.projectProfileService.subscribe(update)
  history.addEventListener('change', update)
  button.onclick = () => latest()?.open(button)
  update()
  return () => { observer.terminate(); history.removeEventListener('change', update) }
}

export function createAnalysisTrace(kind, subject, project) {
  const run = new EventTarget()
  const stages = [{ id: 'input', kind: 'input', state: 'pending', detail: subject }]
  let state = 'pending'
  let startedAt = 0
  let revision = 0
  // Format stage labels when the monitor reads them, including when a past
  // analysis is reopened after a language switch.
  Object.defineProperty(run, 'snapshot', { get() {
    return { title: t(titles[kind]), subject, state, revision, stages: stages.map(stage => ({
      ...stage, label: t(labels[stage.id]), status: t(statusLabel[stage.state]),
      detail: typeof stage.detail === 'function' ? stage.detail() : stage.detail,
    })) }
  } })
  const publish = () => { revision++; run.dispatchEvent(new Event('change')) }
  const set = (stage, next, detail) => {
    stage.state = next
    if (detail !== undefined) stage.detail = detail
  }
  function step(id, detail, format = detail) {
    if (state !== 'active' || !Object.hasOwn(labels, id)) return
    let current = stages.at(-1)
    if (current.id !== id) {
      set(current, 'done')
      current = { id, parentId: current.id, kind: id === 'result' ? 'output' : 'thinking',
        offsetMs: Math.max(0, performance.now() - startedAt),
        detail: id === 'model' ? models[kind] ?? '' : () => t(explanations[id] ?? '') }
      stages.push(current)
    }
    set(current, 'active', format)
    publish()
  }
  const trace = {
    open(button) {
      // Failure to load the visualization must never abort a running audio job.
      Promise.resolve(openLoomMonitor(run, button)).catch(e => console.warn('[FlowTU Loom]', e))
    },
    subject(name) {
      if (state !== 'pending') return
      subject = String(name ?? '')
      stages[0].detail = subject
      publish()
    },
    start(button, { open = true } = {}) {
      if (state !== 'pending') return
      state = 'active'
      startedAt = performance.now()
      stages[0].offsetMs = 0
      set(stages[0], 'active')
      if (project) { last.set(project, trace); history.dispatchEvent(new Event('change')) }
      publish()
      if (open) trace.open(button)
    },
    step,
    finish(detail, results = {}) {
      if (state !== 'active') return
      for (const stage of stages) {
        if (results[stage.id]) stage.detail = results[stage.id]
      }
      step('result', detail)
      state = 'done'
      set(stages.at(-1), state)
      publish()
    },
    stop(error, cancelled = false) {
      if (state !== 'active') return
      state = cancelled ? 'cancelled' : 'error'
      set(stages.at(-1), state, error instanceof Error ? error.message : error)
      publish()
    },
  }
  publish()
  return trace
}

export function analysisTraceButton(trace) {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = t('Loom · Analysis progress')
  btn.setAttribute('aria-haspopup', 'dialog')
  btn.onclick = () => trace.open(btn)
  return btn
}

export async function requestAnalysis(spec, wav, signal, trace, valid=()=>true) {
  const session = analysisSession();
  return runAudioAnalysis(spec, wav, {
    signal, valid: () => analysisSession() === session && valid(),
    onPhase: phase => trace.step(phase, traceMessage(phase === 'uploading' ? 'Uploading reference audio' : 'Submitting analysis task')),
    onState: task => {
      const id = task.status === 'queued' ? 'queued' : Object.hasOwn(labels, task.stage ?? '') ? task.stage : 'request';
      const detail = Number.isInteger(task.completed) && Number.isInteger(task.total)
        ? traceMessage('Processed {0} / {1} model windows', task.completed, task.total)
        : task.status === 'queued' && Number.isInteger(task.queuePosition) ? () => t('Queue position: {0}', task.queuePosition) : undefined;
      trace.step(id, detail?.(), detail);
    }
  });
}
