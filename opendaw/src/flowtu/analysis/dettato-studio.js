import {canAnalyze,analysisSession} from '../analysis-capabilities.ts'
// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import { t } from '../analysis-language.ts'
// Adapter for the published FlowTU Studio engine. Keep musical time in project pulses.
import { analysisTraceButton, createAnalysisTrace, requestAnalysis, traceMessage } from './analysis-trace.js'
import { showStudioNotice } from "./studio-notice.js"
import { downloadMidi, midiFiles, unpackMidiStems } from './dettato-midi-file.js'

const MENU_LABEL = 'Audio to MIDI (Dettato · Fast)'
const BANK_ID = '15ec10b0-6095-4ef3-9561-c13c6c72b9a2'
let native
let active
let cachedBank
let panel

export function configureDettato(engine) {
  native = engine
}

export function audioRegions(target) {
  if (target.regions) return target.regions.filter(region => region instanceof native.AudioRegion && region.box.isAttached())
  if (target.region) return target.region instanceof native.AudioRegion && target.region.box.isAttached() ? [target.region] : []
  if (!target.track?.box.isAttached()) return []
  // The displayed audio track can contain additional lanes for overlapping
  // clips and crossfades. A right click on an individual child lane stays local.
  const track = target.track
  const lanes = native.parentLane(track) === track ? native.trackLanes(track) : [track]
  const audible = lanes.length > 1 ? lanes.filter(lane => lane.enabled.getValue()) : lanes
  return audible.flatMap(lane => lane.regions.collection.asArray())
    .filter(region => region instanceof native.AudioRegion)
}

export function dettatoItems(service, target) {
  if (!target || (target.region ? !(target.region instanceof native.AudioRegion) : target.track?.type !== native.audioType)) return []
  const selectable = audioRegions(target).some(region => target.region || !region.mute)
  return [
    ...(canAnalyze({kind:'midi',mode:'stems'})?[native.menu.default({label:t('Split MIDI by instrument (match sounds automatically)'),selectable}).setTriggerProcedure(()=>transcribe(service,target,true))]:[]),
    ...(canAnalyze({kind:'midi',mode:'direct'})?[native.menu.default({label:t(MENU_LABEL),selectable}).setTriggerProcedure(()=>transcribe(service,target))]:[]),
  ]
}

export function attachDettatoMenu(lifecycle, element, service, getTarget) {
  lifecycle.own(native.contextMenu.subscribe(element, menu => menu.addItems(...dettatoItems(service, getTarget()))))
}

function show(message, actions = [], failure = false, trace) {
  panel?.remove()
  panel = document.createElement('section')
  panel.className = 'ft-dettato-status'
  panel.style.cssText = 'position:fixed;right:18px;bottom:24px;z-index:2147483000;max-width:min(460px,90vw);padding:13px 16px;background:#202126;border:1px solid #52565d;border-radius:8px;box-shadow:0 8px 30px #0006;color:#f4f4f4;font:14px/1.5 system-ui;'
  const returnBar = document.querySelector('.ft-flowdeck-status')
  if (returnBar) panel.style.bottom = Math.max(24, window.innerHeight - returnBar.getBoundingClientRect().top + 8) + 'px'
  const status = document.createElement('div')
  status.setAttribute('role', failure ? 'alert' : 'status')
  status.textContent = message
  panel.append(status)
  for (const [label, action] of actions) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.style.cssText = 'margin:8px 8px 0 0;padding:4px 9px;border-radius:4px;border:1px solid #62666c;color:inherit;background:#34363c;cursor:pointer'
    button.onclick = action
    panel.append(button)
  }
  const opener = trace && analysisTraceButton(trace)
  if (opener) panel.append(opener)
  document.body.append(panel)
  return opener
}

const dismiss = () => panel?.remove()
const close = () => [t('Close'), dismiss]
const describe = error => error instanceof Error ? error.message : String(error)

export function fingerprint(regions) {
  return JSON.stringify(regions.map(region => {
    const file = region.optFile.unwrapOrNull()
    const warp = region.optWarpMarkers.unwrapOrNull()
    const mode = region.observableOptPlayMode.unwrapOrNull()
    return [
      native.uuid.toString(region.uuid), region.position, region.complete, region.loopDuration, region.loopOffset,
      region.waveformOffset.getValue(), region.gain.getValue(), region.mute,
      region.fading.in, region.fading.out, region.fading.inSlope, region.fading.outSlope,
      file && native.uuid.toString(file.box.address.uuid), file?.startInSeconds, file?.endInSeconds,
      mode && native.uuid.toString(mode.box.address.uuid), mode?.playbackRate, mode?.cents, mode?.transientPlayMode,
      warp && Array.from(warp.iterateFrom(0), marker => [marker.position, marker.seconds])
    ]
  }))
}

async function checkedFetch(url, options) {
  const response = await fetch(url, options)
  if (!response.ok) {
    const info = await response.json().catch(() => ({}))
    const detail = info.error?.message ?? info.error ?? info.detail
    throw new Error(typeof detail === 'string' ? detail : t('Request failed (HTTP {0})', response.status))
  }
  return response
}

const fallbackName = 'TimGM6mb'
async function bundledBank() {
  if (!cachedBank) {
    cachedBank = checkedFetch('/studio/sounds/dettato-gm-presets.json')
      .then(response => response.json())
      .then(async presets => {
        if(!Array.isArray(presets))throw new Error(t('No matching sound'))
        const installed=(await native.bankStore.get().list()).some(entry=>entry.uuid===BANK_ID)
        if(!installed){
          const file=await checkedFetch('/studio/sounds/dettato-gm.sf2',{method:'HEAD',signal:AbortSignal.timeout(5000)})
          if(file.headers.get('content-type')?.includes('text/html'))throw new Error(t('No matching sound'))
        }
        return {id:BANK_ID,uuid:native.uuid.parse(BANK_ID),name:fallbackName,presets}
      })
      .catch(error => { cachedBank = undefined; throw error })
  }
  return cachedBank
}

async function installBundledBank(bank) {
  const store = native.bankStore.get()
  if ((await store.list()).some(entry => entry.uuid === BANK_ID)) return
  const meta = { name: fallbackName, origin: 'import', url: '/studio/sounds/dettato-gm.sf2', license: 'GPL-2.0-only' }
  const file = await (await checkedFetch(meta.url)).arrayBuffer()
  await store.save({ uuid: bank.uuid, file, meta: { ...meta, size: file.byteLength } })
}

export async function dettatoSoundbanks(project) {
  const banks = new Map()
  for (const unit of project.rootBoxAdapter.audioUnits.adapters()) {
    const device = unit.input.adapter().unwrapOrNull()
    if (!(device?.box instanceof native.SoundfontDevice)) continue
    const file = device.box.file.targetVertex.unwrapOrNull()?.box
    const source = device.soundfont.unwrapOrNull()
    if (!file || !source) continue
    const id = native.uuid.toString(file.address.uuid)
    // A bank added by an earlier transcription is always the last resort.
    if (id === BANK_ID) continue
    let bank = banks.get(id)
    if (!bank) {
      bank = { id, uuid: file.address.uuid, name: file.fileName.getValue(), active: new Set(),
        presets: source.presets.map(({ header }, index) =>
          ({ name: header.name, bank: header.bank, program: header.preset, index })) }
      bank.fullGM = new Set(bank.presets.filter(p => p.bank === 0).map(p => p.program)).size === 128
      banks.set(id, bank)
    }
    bank.active.add(device.presetIndex)
  }
  const fallback=await bundledBank().catch(()=>null)
  return [...banks.values(), ...(fallback?[fallback]:[])]
}

function normalizeInstrument(name) {
  const terms = { '钢琴': 'piano', '键盘': 'piano', '贝斯': 'bass', '吉他': 'guitar',
    '人声': 'voice', '小提琴': 'violin', '长笛': 'flute' }
  return String(name ?? '').toLowerCase().replace(/钢琴|键盘|贝斯|吉他|人声|小提琴|长笛/g,
    term => ' ' + terms[term] + ' ').replace(/[^a-z0-9]+/g, ' ').trim()
}

// Dettato reports the first GM program of each recognized instrument. Other
// programs in that same class can reuse a player's existing performance patch.
const instrumentPrograms = [
  [0,1,2,3], [4,5], [16,17,18], [21,23], [24,25], [26,27,28,29,30,31],
  [32,43], [33,34,35,36,37], [38,39], [40,110], [44,45,48,49], [50,51],
  [52,53], [56,59], [62,63], [80,81,82,83,84,85,86,87],
  [88,89,90,91,92,93,94,95], [96,97,98,99,100,101,102,103], [120,121,122,123,124,125,126,127]
]

function presetScore(bank, preset, track, instrument, equivalents) {
  if ((preset.bank === 128) !== !!track.isDrum) return 0
  const exact = preset.program === track.program
  if (bank.id === BANK_ID) return exact ? 2 : track.isDrum && preset.program === 0 ? 1 : 0
  const active = bank.active?.has(preset.index)
  if (track.isDrum) return exact ? (active ? 12 : 10) : !track.exactProgram && preset.program === 0 ? 3 : 0

  // Many standalone instrument libraries use 0:0 regardless of their sound.
  // Trust those program-zero patches only when their name confirms the instrument.
  const label = ' ' + normalizeInstrument(preset.name) + ' '
  const bankLabel = bank.presets.length === 1 ? ' ' + normalizeInstrument(bank.name) + ' ' : ''
  const named = instrument && (label.includes(' ' + instrument + ' ') || bankLabel.includes(' ' + instrument + ' '))
  const trustworthy = bank.fullGM || preset.program !== 0 || named
  if (exact && trustworthy) return active ? 12 : preset.bank === 0 ? 10 : 8
  if (track.exactProgram) return 0
  const related = equivalents?.includes(preset.program) && trustworthy
  if (active && related) return 11
  if (named && !bank.fullGM) return active ? 11 : 9
  return related ? 5 : 0
}

export function resolveDettatoPreset(banks, track) {
  const instrument = normalizeInstrument(track.name)
  const equivalents = instrumentPrograms.find(programs => programs.includes(track.program))
  let best, bestScore = 0
  for (const bank of banks) {
    for (const preset of bank.presets) {
      const score = presetScore(bank, preset, track, instrument, equivalents)
      if (score > bestScore) { best = { bank, preset }; bestScore = score }
    }
  }
  return best
}

export function noteRegions(tempoMap, anchor, durationTicks, tracks) {
  if (!Number.isSafeInteger(anchor) || anchor < 0 || !Number.isSafeInteger(durationTicks) || durationTicks < 1 || !Array.isArray(tracks)) throw new Error(t('Invalid transcription time range.'))
  const origin = tempoMap.ppqnToSeconds(anchor)
  const toTick = seconds => Math.round(tempoMap.secondsToPPQN(origin + seconds)) - anchor
  return tracks.map((track, i) => {
    if (!Array.isArray(track.notes)) throw new Error(t('Invalid MIDI track in transcription.'))
    const notes = track.notes.map(note => {
      if (!Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127 || !Number.isFinite(note.start) || !Number.isFinite(note.duration) || note.duration <= 0 || !Number.isFinite(note.velocity)) throw new Error(t('Invalid note in transcription.'))
      const start = Math.max(0, toTick(note.start))
      const end = Math.min(durationTicks, Math.max(start + 1, toTick(note.start + note.duration)))
      if (end <= start) return undefined
      return { position: start, duration: end - start, pitch: note.pitch, velocity: Math.max(1, Math.min(127, Math.round(note.velocity))) / 127 }
    }).filter(Boolean)
    const program = Math.max(0, Math.min(127, Math.round(track.program ?? 0)))
    const isDrum = !!track.isDrum
    return { name: String(track.name || (isDrum ? 'Drums' : 'MIDI ' + (i + 1))), program, isDrum, notes }
  }).filter(track => track.notes.length)
}

function alignedFiles(map, { name, anchor }, voices) {
  const origin = map.ppqnToSeconds(anchor)
  const tracks = voices.map(track => ({
    ...track, notes: track.notes.map(note => {
      const start = map.ppqnToSeconds(anchor + note.position)
      const end = map.ppqnToSeconds(anchor + note.position + note.duration)
      return { pitch: note.pitch, velocity: Math.round(note.velocity * 127), start: start - origin, duration: end - start }
    })
  }))
  return midiFiles({ name, anchor, tracks, tempoMap: map })
}

function downloadActions(files) {
  const download = async split => {
    try { await downloadMidi({ files, Zip: native.Zip }, split) }
    catch (error) { showStudioNotice('Download failed: {0}', describe(error)) }
  }
  return [[t('MIDI parts (ZIP)'), () => download(true)], [t('Multitrack MIDI'), () => download(false)]]
}

function confirmImport(job, { name, anchor }, voices, banks, map, downloads) {
  const count = voices.length
  const signal = job.controller.signal
  signal.throwIfAborted()
  const dialog = document.createElement('dialog')
  dialog.className = 'flowtu-video-import ft-dettato-import'
  dialog.setAttribute('aria-labelledby', 'ft-dettato-question')
  dialog.setAttribute('aria-describedby', 'ft-dettato-placement')
  dialog.style.cssText = 'inset:0;transform:none;margin:auto;height:fit-content'
  dialog.innerHTML = `<h2 id="ft-dettato-question">${t('Create new MIDI tracks?')}</h2>
    <p id="ft-dettato-placement" class="video-import-hint"></p>
    <footer><button type="button" class="cancel">${t('Cancel import')}</button>
    <button type="button" class="video-import-confirm">${t('Create tracks and import')}</button></footer>`
  const at = map.ppqnToSeconds(anchor).toFixed(3)
  dialog.querySelector('p').textContent = t('Unpacked {0} MIDI parts from “{1}”. Each gets a new track starting at {2} s, aligned with the audio.', count, name, at)
  const instruments = document.createElement('ul')
  instruments.style.cssText = 'margin:0 0 1rem;padding-left:1.4rem;max-height:30vh;overflow:auto'
  instruments.setAttribute('aria-label', t('Parts and instrument sounds'))
  for (const voice of voices) {
    const match = resolveDettatoPreset(banks, voice)
    const row = document.createElement('li')
    row.textContent = t('{0} · Notes: {1}', voice.name, voice.notes.length) + ' → ' +
      (match ? match.bank.name + ' / ' + match.preset.name : t('No matching sound'))
    instruments.append(row)
  }
  const parts = document.createElement('details')
  const summary = document.createElement('summary')
  summary.textContent = t('Parts and instrument sounds')
  parts.append(summary, instruments)
  dialog.querySelector('footer').before(parts)
  if(voices.some(voice=>!resolveDettatoPreset(banks,voice))){
    dialog.querySelector('.video-import-confirm').disabled=true
    const hint=document.createElement('p');hint.textContent=t('No matching sound. Download MIDI or install a matching SoundFont before importing.');dialog.querySelector('footer').before(hint)
  }
  dialog.querySelector('footer').prepend(analysisTraceButton(job.trace))
  for(const [label,action] of downloads){
    const button=document.createElement('button');button.type='button';button.textContent=label;button.onclick=action
    dialog.querySelector('footer').prepend(button)
  }
  document.body.append(dialog)
  return new Promise((resolve, reject) => {
    const finish = answer => {
      signal.removeEventListener('abort', abort)
      dialog.remove()
      resolve(answer)
    }
    const abort = () => { dialog.remove(); reject(signal.reason) }
    const open = () => {
      job.retained = false
      dismiss()
      dialog.showModal()
      dialog.querySelector('.video-import-confirm').focus()
    }
    const retain = () => {
      dialog.close()
      job.retained = true
      show(t('Import cancelled. {0} MIDI files are available to download or import again.', count), [
        [t('Import MIDI'), open], ...downloads, [t('Close'), () => { dismiss(); finish(false) }]
      ], false, job.trace)
    }
    signal.addEventListener('abort', abort, { once: true })
    dialog.querySelector('.cancel').onclick = retain
    dialog.querySelector('.video-import-confirm').onclick = () => finish(true)
    dialog.oncancel = event => { event.preventDefault(); retain() }
    open()
  })
}

// The project bridge can also supply Dettato's clip-relative transcription directly.
export async function insertDettatoTracks(service, data, { notify = true, makeFiles = false, prepared, check = () => {} } = {}) {
  const { name, anchor, durationTicks, tracks } = data
  const project = service.project
  check()
  const voices = prepared?.voices ?? noteRegions(project.tempoMap, anchor, durationTicks, tracks)
  if (!voices.length) throw new Error(t('No notes were detected in this audio.'))
  const banks = prepared?.banks ?? await dettatoSoundbanks(project)
  check()
  if (!service.hasProfile || service.project !== project) throw new Error(t('The open project changed.'))
  const resolved = voices.map(track => {
    const result = resolveDettatoPreset(banks, track)
    if (!result) throw new Error(t('Missing MIDI preset {0}', track.program))
    return result
  })
  const fallback = resolved.find(({ bank }) => bank.id === BANK_ID)
  if (fallback) await installBundledBank(fallback.bank)
  check()
  if (!service.hasProfile || service.project !== project) throw new Error(t('The open project changed.'))
  const files = prepared?.files ?? (makeFiles ? alignedFiles(project.tempoMap, data, voices) : undefined)
  const regionIds = [], trackIds = []
  let firstRegion
  project.editing.modify(() => {
    voices.forEach((voice, index) => {
      const { bank: source, preset } = resolved[index]
      const file = project.boxGraph.findBox(source.uuid).unwrapOrElse(() =>
        native.SoundfontFile.create(project.boxGraph, source.uuid, box => box.fileName.setValue(source.name)))
      const { audioUnitBox, instrumentBox, trackBox } = project.api.createInstrument(native.soundfont, { name: voice.name, attachment: file })
      instrumentBox.presetIndex.setValue(preset.index)
      native.nameTrack(audioUnitBox, voice.name)
      const region = project.api.createNoteRegion({ trackBox, position: anchor, duration: durationTicks, name: voice.name })
      region.hue.setValue((index * 47 + 196) % 360)
      for (const note of voice.notes) project.api.createNoteEvent({ owner: region, ...note })
      firstRegion ??= region
      trackIds.push(native.uuid.toString(trackBox.address.uuid))
      regionIds.push(native.uuid.toString(region.address.uuid))
    })
    const duration = project.timelineBox.durationInPulses
    if (duration && duration.getValue() < anchor + durationTicks) duration.setValue(anchor + durationTicks)
    const adapter = project.boxAdapters.adapterFor(firstRegion, native.NoteRegion)
    project.regionSelection.deselectAll()
    project.regionSelection.select(adapter)
    project.timelineFocus.focusRegion(adapter)
  }, true)
  if (notify) window.dispatchEvent(new CustomEvent('flowtu:dettato-inserted', {
    detail: { project, name, anchor, durationTicks, tracks, trackIds, regionIds }
  }))
  return { regionIds, trackIds, files }
}

async function transcribe(service, target, splitStems = false) {
  if (active && !active.retained) return
  active?.controller.abort()
  const controller = new AbortController()
  const project = service.project, owner=analysisSession()
  const label = target.region?.label || target.track?.targetName?.unwrapOrNull() || t('Selected audio')
  const trace = createAnalysisTrace('midi', label, project)
  const job = { controller, retained: false, trace }
  active = job
  const cancel = [t('Cancel'), () => controller.abort()]
  let tempoSubscription
  let profileSubscription
  trace.start(show(t('Preparing selected audio…'), [cancel], false, trace), { open: false })
  try {
    const span = audioRegions(target)
    const regions = target.region ? span : span.filter(region => !region.mute)
    if (!regions.length) throw new Error(t('No audio clips to transcribe on this track.'))
    if (regions.some(r => r.optFile.isEmpty())) throw new Error(t('The source audio file is unavailable.'))
    const name = target.region?.label || target.track?.targetName.unwrapOrNull() || regions[0].label || 'MIDI'
    const ids = regions.map(region => native.uuid.toString(region.uuid))
    const signature = fingerprint(span)
    let observing = false
    let changedTempo = false
    tempoSubscription = project.tempoMap.subscribe(() => { if (observing) changedTempo = true })
    observing = true
    profileSubscription = service.projectProfileService.subscribe(() => {
      if (!service.hasProfile || service.project !== project) controller.abort()
    })
    const check = () => {
      controller.signal.throwIfAborted()
      if (analysisSession()!==owner || !service.hasProfile || service.project !== project || changedTempo || fingerprint(audioRegions(target)) !== signature) {
        throw new Error(t('The source track or tempo changed. Transcribe again.'))
      }
    }
    // Muted leading/trailing clips are rests in a track conversion and still
    // define its left and right edges. Only audible clips go into the render.
    const start = span.reduce((value, region) => Math.min(value, region.position), Infinity)
    const end = span.reduce((value, region) => Math.max(value, region.complete), start)
    const anchor = Math.round(start), durationTicks = Math.max(1, Math.round(end) - anchor)
    trace.step('render', name)
    show(t('Reading “{0}” from the project…', name), [cancel], false, trace)
    const audio = await native.render(project, ids[0], 44100, controller.signal, ids, { start, end }, true)
    check()
    const wav = native.wave.encodeInts16({ sampleRate: audio.sampleRate, length: audio.numberOfFrames,
      numberOfChannels: 2, getChannelData: channel => audio.frames[channel] ?? audio.frames[0] })
    show(splitStems ? t('Separating and transcribing instruments in “{0}”…', name) : t('Dettato is transcribing instruments and notes in “{0}”…', name), [cancel], false, trace)
    const result = await requestAnalysis({kind:'midi',mode:splitStems?'stems':'direct'}, wav, controller.signal, trace, ()=>{check();return true})
    if (result.mode !== (splitStems?'stems':'direct')) throw new Error(t('The analysis returned a different MIDI mode. Try again.'))
    const { tracks } = result
    check()
    const data = { name, anchor, durationTicks, tracks }
    const clipped = noteRegions(project.tempoMap, anchor, durationTicks, tracks)
    if (!clipped.length) throw new Error(t('No notes were detected in this audio.'))
    trace.step('unpack')
    show(t('Unpacking MIDI parts…'), [cancel], false, trace)
    const files = alignedFiles(project.tempoMap, data, clipped)
    const voices = await unpackMidiStems(files, { Zip: native.Zip, readMidi: native.readMidi, anchor, durationTicks })
    const banks = await dettatoSoundbanks(project)
    check()
    const noteCount = tracks.reduce((sum, track) => sum + track.notes.length, 0)
    const partSummaries = tracks.map(track => traceMessage('{0} · Notes: {1}', track.name, track.notes.length))
    trace.finish(traceMessage('MIDI parts: {0} · Notes: {1}', voices.length, noteCount), {
      notes: () => partSummaries.map(format => format()).join('\n'),
    })
    const downloads = downloadActions(files)
    if (!await confirmImport(job, data, voices, banks, project.tempoMap, downloads)) return
    check()
    show(t('Assigning sounds and importing MIDI tracks…'), [cancel], false, trace)
    const { regionIds } = await insertDettatoTracks(service, data, { check, prepared: { voices, files, banks } })
    show(t('Imported {0} MIDI tracks aligned with “{1}”.', regionIds.length, name), [...downloads, close()], false, trace)
  } catch (error) {
    trace.stop(controller.signal.aborted ? traceMessage('Transcription cancelled.') : error, controller.signal.aborted)
    if (active !== job) return
    if (controller.signal.aborted) show(t('Transcription cancelled.'), [close()], false, trace)
    else { console.error('[Dettato]', error); show(t('Transcription failed: {0}', describe(error)), [close()], true, trace) }
  } finally {
    tempoSubscription?.terminate()
    profileSubscription?.terminate()
    if (active === job) active = undefined
  }
}
