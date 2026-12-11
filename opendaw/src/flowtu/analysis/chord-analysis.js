import {analysisSession} from '../analysis-capabilities.ts'
// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import { t } from '../analysis-language.ts'
import { requestAnalysis, traceMessage, traceJoin } from './analysis-trace.js'
import { audioRegions, fingerprint } from './dettato-studio.js'
import { readChordMarkers, writeChordMarkers } from './chord-ruler.js'

let native

export function configureChordAnalysis(dependencies) {
  native = dependencies
}

export function chordAnalysisWindow(target, selection) {
  const regions = audioRegions(target).filter(region => (target.region || !region.mute)
    && (!selection || (region.position < selection.end && region.complete > selection.start)))
  if (!regions.length) return undefined
  const start = Math.max(selection?.start ?? 0, Math.round(Math.min(...regions.map(region => region.position))))
  const end = Math.min(selection?.end ?? Infinity, Math.round(Math.max(...regions.map(region => region.complete))))
  return end > start ? { regions, start, end } : undefined
}

function regionStamp(window) {
  if (!window) return ''
  const { regions, start, end } = window
  return JSON.stringify([start, end, fingerprint(regions), regions.map(region =>
    region.observableOptPlayMode.unwrapOrNull()?.box.transpose?.getValue())])
}

function markersInRange(project, start, end) {
  return readChordMarkers(project).filter(chord => chord.end > start && chord.start < end)
}

// Convert every boundary through the native tempo map. A selection can start
// partway into a song and contain several tempo changes or ramps.
function toProjectChords(chords, tempoMap, start, end, alternate = false) {
  if (!Array.isArray(chords)) throw new Error(t('The analyzer returned incomplete chord data.'))
  const origin = tempoMap.ppqnToSeconds(start)
  const toTick = seconds => Math.max(start, Math.min(end, Math.round(tempoMap.secondsToPPQN(origin + seconds))))
  const markers = []
  for (const chord of chords) {
    if (!Number.isFinite(chord.start) || !Number.isFinite(chord.end) || typeof chord.label !== 'string') {
      throw new Error(t('The analyzer returned an invalid chord name or time.'))
    }
    const label = (alternate && typeof chord.alternateLabel === 'string' ? chord.alternateLabel : chord.label).trim()
    if (!label || label === 'N' || label === 'X') continue
    const left = toTick(chord.start), right = toTick(chord.end)
    if (right <= left) continue
    const previous = markers.at(-1)
    if (previous && previous.end === left && previous.label === label) previous.end = right
    else markers.push({ start: left, end: right, label })
  }
  return markers
}

const clock = value => {
  const seconds = Math.max(0, Math.round(value * 10) / 10)
  return Math.floor(seconds / 60) + ':' + (seconds % 60).toFixed(1).padStart(4, '0')
}

function keyName(key) {
  if (!key || typeof key.root !== 'string' || !/^[A-G][#b]?$/.test(key.root)
      || !['major', 'minor'].includes(key.mode) || !Number.isInteger(key.fifths) || Math.abs(key.fifths) > 7) return ''
  return t(key.mode === 'minor' ? '{0} minor' : '{0} major', key.root.replace('#', '♯').replace('b', '♭'))
}

function signatureName(fifths) {
  if (!fifths) return t('No sharps or flats')
  if (Math.abs(fifths) === 1) return t(fifths > 0 ? '1 sharp' : '1 flat')
  return t(fifths > 0 ? '{0} sharps' : '{0} flats', Math.abs(fifths))
}

function previewChords(list, chords, tempoMap) {
  const rows = document.createDocumentFragment()
  for (const chord of chords) {
    const row = document.createElement('li')
    const time = document.createElement('span')
    time.textContent = clock(tempoMap.ppqnToSeconds(chord.start))
    const label = document.createElement('strong')
    label.textContent = chord.label
    label.dataset.noI18n = ''
    row.append(time, label)
    rows.append(row)
  }
  list.replaceChildren(rows)
  list.hidden = !chords.length
}

export async function mountChordAnalysis(service, choice, panel, session, selection) {
  const project = service.project, owner=analysisSession()
  panel.innerHTML = `<p role="status" aria-live="polite"></p>
    <section data-tonality aria-label="${t('Key and key signature')}" hidden>
      <p data-key-summary></p>
      <p class="ft-tempo-note" data-key-model hidden></p>
      <label class="ft-reference-picker" data-key-choice hidden>${t('Enharmonic spelling')}<select aria-label="${t('Enharmonic spelling')}"></select></label>
      <details data-key-regions hidden><summary>${t('Keys by section')}</summary><ul></ul></details>
    </section>
    <ol data-chords aria-label="${t('Detected chords')}" hidden></ol>
    <button type="button" data-show-all hidden></button>
    <p data-impact hidden></p>
    <footer><button type="button" class="ft-tempo-primary" data-apply hidden>${t('Write to chord track')}</button></footer>`
  const el = selector => panel.querySelector(selector)
  const status = text => { el('[role=status]').textContent = text }
  const controller = new AbortController()
  const subscriptions = []
  let complete = false, invalid = false, pending, checkSource
  session.onDispose(() => {
    complete = true
    session.trace.stop(traceMessage('Analysis closed.'), true)
    controller.abort()
    for (const subscription of subscriptions) subscription.terminate()
  })
  function invalidate() {
    if (complete || invalid) return
    invalid = true
    session.trace.stop(traceMessage('The reference audio or project tempo changed.'), true)
    controller.abort()
    el('[data-apply]').hidden = true
    el('[data-key-choice] select').disabled = true
    status(t('The reference audio or tempo changed. Run the analysis again.'))
  }
  function check() {
    controller.signal.throwIfAborted()
    if (analysisSession()!==owner || !service.hasProfile || service.project !== project || !checkSource()) {
      invalidate()
      throw new Error(t('The reference audio or project changed.'))
    }
  }
  function fail(error) {
    if (complete || invalid) return
    session.trace.stop(error)
    status(error instanceof Error ? error.message : String(error))
    el('[data-apply]').hidden = true
  }

  el('[data-apply]').onclick = () => {
    if (!pending || complete || invalid) return
    try {
      check()
      const { start, end, chords, originalMarkers } = pending
      if (JSON.stringify(markersInRange(project, start, end)) !== originalMarkers) {
        throw new Error(t('Chord markers in this range were edited. Run the analysis again.'))
      }
      writeChordMarkers(project, { start, end, chords })
      session.close()
    } catch (error) { fail(error) }
  }

  try {
    const window = chordAnalysisWindow(choice, selection)
    if (!window) throw new Error(t(selection ? 'No reference audio overlaps the selected time range.' : 'Add audio containing chords to the timeline first.'))
    const { regions, start, end } = window
    if (regions.some(region => region.optFile.isEmpty())) throw new Error(t('Some selected audio files have not loaded.'))
    const signature = regionStamp(window)
    const originalMarkers = JSON.stringify(markersInRange(project, start, end))
    checkSource = () => regionStamp(chordAnalysisWindow(choice, selection)) === signature
    let subscribed = false
    subscriptions.push(project.tempoMap.subscribe(() => { if (subscribed) invalidate() }))
    for (const region of regions) {
      if (region.subscribeChange) subscriptions.push(region.subscribeChange(() => {
        if (subscribed && !complete && !invalid && !checkSource()) invalidate()
      }))
    }
    subscribed = true
    const ids = regions.map(region => native.uuid.toString(region.uuid))
    session.trace.step('render')
    status(t('Reading audio…'))
    const audio = await native.render(project, ids[0], 44100, controller.signal, ids, { start, end }, true)
    check()
    const wav = native.wave.encodeInts16({ sampleRate: audio.sampleRate, length: audio.numberOfFrames,
      numberOfChannels: audio.frames.length, getChannelData: i => audio.frames[i] })
    status(t('Analyzing key and chords…'))
    const result = await requestAnalysis({kind:'chords'}, wav, controller.signal, session.trace, ()=>{check();return true})
    check()
    const origin = project.tempoMap.ppqnToSeconds(start)
    const finish = project.tempoMap.ppqnToSeconds(end)
    const key = result.tonality
    const modelName = typeof result.keyDetector === 'string' ? result.keyDetector.trim() : ''
    if (modelName) {
      const description = el('[data-key-model]')
      let text = t('Key model: {0}', modelName)
      if (Number.isInteger(key?.cadenceCount) && key.cadenceCount > 0) {
        text += ' · ' + t('Dominant-to-tonic resolutions: {0}', key.cadenceCount)
      }
      description.textContent = text
      description.hidden = false
    }
    const regionsByKey = Array.isArray(key?.regions) ? key.regions.filter(region =>
      keyName(region) && Number.isFinite(region.start) && Number.isFinite(region.end) && region.end > region.start) : []
    const more = el('[data-show-all]')
    let showAll = false
    function preview(chords) {
      previewChords(el('[data-chords]'), showAll ? chords : chords.slice(0, 4), project.tempoMap)
      more.hidden = showAll || chords.length <= 4
      more.textContent = t('Show all sections ({0})', chords.length)
    }
    more.onclick = () => {
      showAll = true
      preview(pending.chords)
    }
    function spell(alternate) {
      const selected = alternate ? key.alternate : key
      el('[data-key-summary]').textContent = keyName(selected)
        ? t('Key: {0} · Signature: {1}', keyName(selected), signatureName(selected.fifths)) : t('Key undetermined')
      const chords = toProjectChords(result.chords, project.tempoMap, start, end, alternate)
      preview(chords)
      pending = { start, end, chords, originalMarkers }
      status(chords.length ? t('Chord segments: {0}', chords.length) : t('No clear chords were detected in this audio.'))
    }
    spell(false)
    session.showResultDetails(el('[data-key-model]'), el('[data-key-regions]'))
    el('[data-tonality]').hidden = false
    if (regionsByKey.length > 1) {
      const details = el('[data-key-regions]')
      for (const region of regionsByKey) {
        const row = document.createElement('li')
        row.textContent = clock(origin + region.start) + ' – ' + clock(origin + region.end)
          + '　' + keyName(region) + ' · ' + signatureName(region.fifths)
        details.querySelector('ul').append(row)
      }
      details.hidden = false
    } else if (keyName(key) && keyName(key.alternate) && pending.chords.length) {
      const picker = el('[data-key-choice]')
      const select = picker.querySelector('select')
      for (const [index, option] of [key, key.alternate].entries()) {
        select.add(new Option(keyName(option) + ' · ' + signatureName(option.fifths), String(index)))
      }
      select.onchange = () => { if (!complete && !invalid) spell(select.selectedIndex === 1) }
      picker.hidden = false
    }
    const firstChords = pending.chords.slice(0, 8).map(chord => chord.label).join(' → ')
    const keyText = keyName(key) ? traceMessage(key.mode === 'minor' ? '{0} minor' : '{0} major',
      key.root.replace('#', '♯').replace('b', '♭')) : undefined
    session.trace.finish(traceJoin(keyText ?? traceMessage('Key undetermined'), traceMessage('Chord segments: {0}', pending.chords.length), firstChords), {
      tonality: traceJoin(keyText, modelName), spelling: firstChords,
    })
    if (!pending.chords.length) return
    const impact = el('[data-impact]')
    const hasExisting = originalMarkers !== '[]'
    impact.textContent = t(hasExisting ? 'Replace chord markers from {0} to {1}. You can undo this.' : 'Write chord markers from {0} to {1}. You can undo this.', clock(origin), clock(finish))
    impact.hidden = false
    el('[data-apply]').hidden = false
  } catch (error) { fail(error) }
}
