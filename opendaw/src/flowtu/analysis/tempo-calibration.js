import {analysisSession} from '../analysis-capabilities.ts'
// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import { t } from '../analysis-language.ts'
import { requestAnalysis, traceMessage, traceJoin } from './analysis-trace.js'
import { audioRegions, fingerprint } from './dettato-studio.js'
import { applyCalibration, disposeCalibration, prepareCalibration } from './tempo-calibration-graph.js'
import { auditionPlayer } from './tempo-calibration-audition.js'
import { projectClicks } from './tempo-calibration-clicks.js'

let native
export function configureTempoCalibration(deps) { native = deps }

function clock(seconds) {
  const time = Math.max(0, Math.floor(seconds))
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0')
}
const bpmText = bpm => Number(bpm.toFixed(1)).toString()
const message = error => error instanceof Error ? error.message : String(error)

function showSections(container, analysis, seek) {
  const points = new Map()
  for (const meter of analysis.meters) {
    const type = meter.denominator === 8 && [6, 9, 12].includes(meter.numerator)
      ? t('Compound meter') : ({ 2:t('Duple meter'), 3:t('Triple meter'), 4:t('Quadruple meter'), 5:t('Quintuple meter'), 7:t('Septuple meter') }[meter.numerator] ?? t('Meter'))
    points.set(meter.time, [meter.numerator + '/' + meter.denominator + ' ' + type])
  }
  for (const tempo of analysis.tempos) {
    if (!points.has(tempo.time)) points.set(tempo.time, [])
    points.get(tempo.time).push(bpmText(tempo.bpm) + ' BPM')
  }
  for (const [time, values] of [...points].sort(([a], [b]) => a - b)) {
    const row = document.createElement('button')
    row.type = 'button'
    row.textContent = clock(time) + '.' + String(Math.floor(time * 100) % 100).padStart(2, '0') + '　' + values.join('　')
    row.title = t('Audition from this change')
    row.onclick = () => seek(time)
    container.append(row)
  }
}

// Only offer an assumed beat unit if the detector could not settle on a meter.
// Tempo events always store quarter-note BPM, including for compound meters.
function withManualMeter(analysis, value) {
  if (!value || analysis.meters.length) return analysis
  const [numerator, denominator, beatQuarters] = value.split('/').map(Number)
  const perBar = numerator * 4 / denominator / beatQuarters
  const start = analysis.downbeats[0] ?? analysis.beats[0]
  const first = analysis.beats.reduce((best, t, i) =>
    Math.abs(t - start) < Math.abs(analysis.beats[best] - start) ? i : best, 0)
  const downbeats = analysis.beats.filter((_, index) => (index - first) % perBar === 0)
  return {
    ...analysis, downbeats, bpm: analysis.bpm * beatQuarters,
    tempos: analysis.tempos.map(point => ({ ...point, bpm: point.bpm * beatQuarters })),
    meters: [{ time: downbeats[0], numerator, denominator, beatQuarters, confidence: 1 }],
  }
}

export async function mountTempoCalibration(service, target, panel, session) {
  const project = service.project, owner=analysisSession()
  panel.innerHTML = `<p class="ft-tempo-status" role="status"></p>
    <section data-result hidden>
      <p class="ft-tempo-summary"></p>
      <details data-tempo-changes><summary>${t('View tempo and meter changes')}</summary><div class="ft-tempo-segments"></div></details>
      <p class="ft-tempo-notice" data-analysis-warnings hidden></p>
      <label data-manual-meter hidden>${t('Set time signature')}　<select aria-label="${t('Set time signature')}">
        <option value="">${t('Keep project meter')}</option><option value="2/4/1">2/4</option><option value="3/4/1">3/4</option>
        <option value="4/4/1">4/4</option><option value="5/4/1">5/4</option><option value="7/4/1">7/4</option>
        <option value="6/8/1.5">${t('6/8 (two beats)')}</option><option value="6/8/0.5">${t('6/8 (six eighth notes)')}</option>
        <option value="7/8/0.5">${t('7/8 (seven eighth notes)')}</option></select></label>
    </section>
    <section data-options hidden><h3>${t('Calibration method')}</h3><div class="ft-tempo-options">
      <label><input type="radio" name="calibration-mode" value="follow" checked> ${t('Follow the original tempo with the project grid')}</label>
      <div class="ft-tempo-row"><label><input type="radio" name="calibration-mode" value="fixed"> ${t('Stretch audio to a fixed tempo')}</label>
        <label data-bpm hidden><input type="number" min="30" max="300" step="0.1" aria-label="${t('Target BPM')}"> BPM</label></div>
    </div></section>
    <section data-listen hidden><h3>${t('A/B audition')}</h3>
      <div class="ft-tempo-row"><button type="button" data-version="A" aria-pressed="true">${t('A · Original')}</button><button type="button" data-version="B" aria-pressed="false" disabled>${t('B · Calibrated')}</button><label class="ft-tempo-meter"><input type="checkbox" data-click checked> ${t('Metronome')}</label></div>
      <p class="ft-tempo-note" data-listen-hint></p>
      <div class="ft-tempo-row ft-tempo-seek"><button type="button" data-play>${t('Play')}</button><input type="range" data-seek aria-label="${t('Audition position')}" min="0" step="0.01" value="0"><output class="ft-tempo-clock" aria-live="off"></output></div>
    </section>
    <p class="ft-tempo-notice" data-plan-warnings hidden></p>
    <p class="ft-tempo-note" data-project-impact hidden></p>
    <footer><button type="button" data-apply class="ft-tempo-primary" hidden disabled>${t('Apply to project')}</button></footer>`
  const $ = selector => panel.querySelector(selector)
  const status = text => { $('.ft-tempo-status').textContent = text }
  const warn = (selector, lines) => { $(selector).textContent = lines.join('\n'); $(selector).hidden = !lines.length }
  const controller = new AbortController()
  const subscriptions = []
  let prepared, building, audio, analysis, span, regions, anchor, end, originalSeconds = 0
  let finished = false, committing = false, invalid = false, seeking = false, signature, writesMeter = false
  const player = auditionPlayer((pos, playing, side) => {
    const play = $('[data-play]'), label = playing ? t('Pause') : t('Play')
    if (play.textContent !== label) play.textContent = label
    if (!seeking) {
      $('[data-seek]').value = String(pos)
      const clockLabel = $('.ft-tempo-clock'), time = clock(pos) + ' / ' + clock(originalSeconds)
      if (clockLabel.textContent !== time) clockLabel.textContent = time
    }
    for (const button of panel.querySelectorAll('[data-version]')) {
      const pressed = String(button.dataset.version === side)
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed)
    }
  }, error => status(t('Audition failed: {0}', message(error))))
  const releasePrepared = () => {
    if (prepared) { disposeCalibration(prepared); prepared = undefined }
  }
  session.onDispose(() => {
    finished = true
    session.trace.stop(traceMessage('Analysis closed.'), true)
    controller.abort()
    building?.abort()
    subscriptions.forEach(subscription => subscription.terminate())
    player.dispose()
    releasePrepared()
  })
  session.onHide(player.pause)
  function check() {
    controller.signal.throwIfAborted()
    if (analysisSession()!==owner || invalid || !service.hasProfile || project !== service.project || fingerprint(audioRegions(target)) !== signature) {
      if (!invalid) invalidate()
      throw new Error(t('The audio, tempo or meter changed. Close the panel and analyze again.'))
    }
  }
  function invalidate() {
    if (committing || finished) return
    invalid = true
    session.trace.stop(traceMessage('The project changed.'), true)
    controller.abort()
    building?.abort()
    player.resetCalibrated()
    releasePrepared()
    $('[data-apply]').disabled = true
    $('[data-version="B"]').disabled = true
    status(t('The project changed. Close this panel and analyze again.'))
  }
  function mode() { return $('input[name="calibration-mode"]:checked').value }
  function showAnalysis(candidate) {
    const meters = [...new Set(candidate.meters.map(m => m.numerator + '/' + m.denominator))]
    const bpms = candidate.tempos.map(t => t.bpm).filter(Number.isFinite)
    const range = bpms.length > 1 ? '（' + bpmText(Math.min(...bpms)) + '–' + bpmText(Math.max(...bpms)) + '）' : ''
    const manual = $('[data-manual-meter] select').value !== ''
    const summary = traceJoin(bpmText(candidate.bpm) + ' BPM' + (range ? ' ' + range : ''),
      meters.length ? (manual ? traceMessage('{0} (manual)', meters.join(' → ')) : meters.join(' → ')) : traceMessage('Meter unconfirmed'))
    $('.ft-tempo-summary').textContent = summary()
    $('.ft-tempo-segments').replaceChildren()
    showSections($('.ft-tempo-segments'), candidate, player.seek)
    return summary
  }
  async function prepare() {
    if (finished || invalid) return
    building?.abort()
    const current = new AbortController()
    building = current
    player.resetCalibrated()
    releasePrepared()
    $('[data-version="B"]').disabled = true
    $('[data-apply]').disabled = true
    warn('[data-plan-warnings]', [])
    const fixed = mode() === 'fixed'
    const bpm = $('[data-bpm] input').valueAsNumber
    $('[data-bpm]').hidden = !fixed
    $('[data-listen-hint]').textContent = fixed ? t('B stretches the audio without changing pitch. Switch versions to compare the same phrase.') : t('A follows the project tempo. B follows the detected beats. Turn off the metronome to hear the audio alone.')
    $('[data-project-impact]').hidden = false
    $('[data-project-impact]').textContent = fixed
      ? t('The audio will stretch to the target BPM. Tempo and meter will be written to the project. MIDI in this range will follow the new tempo.')
      : t('Tempo and meter will be written to the project. MIDI in this range will follow the new tempo.')
    if (fixed && !(bpm >= 30 && bpm <= 300)) { status(t('Target tempo must be between 30 and 300 BPM.')); return }
    try {
      check()
      status(fixed ? t('Rendering the pitch-preserving version…') : t('Preparing calibrated tempo and meter tracks…'))
      const candidate = withManualMeter(analysis, $('[data-manual-meter] select').value)
      writesMeter = candidate.meters.length > 0
      const result = await prepareCalibration({ project, service, regions, anchor, end, audio, analysis: candidate,
        mode: mode(), targetBpm: bpm, signal: current.signal })
      if (finished || current.signal.aborted) { disposeCalibration(result); return }
      try { check() } catch (error) { disposeCalibration(result); throw error }
      prepared = result
      player.setCalibrated(prepared)
      $('[data-version="B"]').disabled = false
      $('[data-apply]').disabled = false
      warn('[data-plan-warnings]', result.warnings ?? [])
      status('')
    } catch (error) {
      if (!finished && !current.signal.aborted) status(t('Could not prepare preview: {0}', message(error)))
    }
  }
  async function apply() {
    if (!prepared || committing) return
    try {
      check()
      committing = true
      session.lock(true)
      $('[data-apply]').disabled = true
      $('section[data-options]').inert = true
      $('[data-manual-meter] select').disabled = true
      player.resetCalibrated()
      status(t('Writing to project…'))
      await applyCalibration(prepared)
      service.timeline?.primaryVisibility?.tempo?.setValue(true)
      if (writesMeter) service.timeline?.primaryVisibility?.signature?.setValue(true)
      status(t('Applied to the timeline. You can undo this calibration.'))
      // Keep both renders available for a final comparison after committing.
      player.setCalibrated(prepared)
      $('[data-apply]').hidden = true
      subscriptions.splice(0).forEach(subscription => subscription.terminate())
    } catch (error) {
      status(t('Could not apply: {0}', message(error)))
      $('section[data-options]').inert = false
      $('[data-manual-meter] select').disabled = false
      if (prepared) player.setCalibrated(prepared)
      $('[data-apply]').disabled = invalid || !prepared
    } finally { committing = false; session.lock(false) }
  }
  $('[data-play]').onclick = () => player.toggle()
  for (const button of panel.querySelectorAll('[data-version]')) button.onclick = () => player.select(button.dataset.version)
  $('[data-seek]').onchange = e => player.seek(Number(e.target.value))
  $('[data-seek]').onpointerdown = e => { seeking = true; e.target.setPointerCapture(e.pointerId) }
  $('[data-seek]').oninput = e => {
    $('.ft-tempo-clock').textContent = clock(Number(e.target.value)) + ' / ' + clock(originalSeconds)
  }
  $('[data-seek]').onlostpointercapture = () => { seeking = false }
  $('[data-click]').onchange = e => player.enableClicks(e.target.checked)
  $('[data-apply]').onclick = apply
  for (const field of panel.querySelectorAll('[name="calibration-mode"],[data-bpm] input')) field.onchange = prepare
  $('[data-manual-meter] select').onchange = () => {
    const updated = withManualMeter(analysis, $('[data-manual-meter] select').value)
    showAnalysis(updated)
    $('[data-bpm] input').value = String(Math.max(30, Math.min(300, Math.round(updated.bpm))))
    void prepare()
  }
  try {
    if (project.engine.isRecording.getValue()) throw new Error(t('Stop recording before calibrating tempo.'))
    if (project.engine.isPlaying.getValue()) project.engine.stop()
    span = audioRegions(target)
    regions = target.region ? span : span.filter(region => !region.mute)
    if (!regions.length) throw new Error(t('Select a clip or track containing audio.'))
    if (regions.some(region => region.optFile.isEmpty())) throw new Error(t('Some selected audio files are unavailable.'))
    signature = fingerprint(span)
    anchor = Math.round(Math.min(...span.map(region => region.position)))
    end = Math.round(Math.max(...span.map(region => region.complete)))
    let observing = false
    const change = () => { if (observing) invalidate() }
    subscriptions.push(project.tempoMap.subscribe(change), project.timelineBoxAdapter.signatureTrack.subscribe(change))
    for (const region of span) {
      if (region.subscribeChange) subscriptions.push(region.subscribeChange(() => {
        if (observing && !invalid && !committing && fingerprint(audioRegions(target)) !== signature) invalidate()
      }))
    }
    observing = true
    const ids = regions.map(region => native.uuid.toString(region.uuid))
    session.trace.step('render')
    status(t('Reading selected audio…'))
    audio = await native.render(project, ids[0], 44100, controller.signal, ids, { start: anchor, end }, true)
    check()
    originalSeconds = audio.numberOfFrames / audio.sampleRate
    $('[data-seek]').max = String(originalSeconds)
    player.setOriginal(audio, projectClicks(project, anchor, end))
    const wav = native.wave.encodeInts16({ sampleRate: audio.sampleRate, length: audio.numberOfFrames,
      numberOfChannels: audio.frames.length, getChannelData: i => audio.frames[i] })
    status(t('Detecting beats, tempo changes and meter locally…'))
    const result = await requestAnalysis({kind:'tempo'}, wav, controller.signal, session.trace, ()=>{check();return true})
    check()
    analysis = result
    if (!Array.isArray(analysis.beats) || analysis.beats.length < 2 || !Number.isFinite(analysis.bpm)) {
      throw new Error(analysis.warnings?.join(' ') || t('Too few clear beats were detected.'))
    }
    const summary = showAnalysis(analysis)
    session.showResultDetails($('[data-listen-hint]'), $('[data-tempo-changes]'))
    $('[data-listen]').after($('[data-options]'))
    const beats = traceMessage('Beats: {0}', analysis.beats.length)
    session.trace.finish(traceJoin(summary, beats), {
      beats: traceJoin(beats, Array.isArray(analysis.downbeats) ? traceMessage('Downbeats: {0}', analysis.downbeats.length) : ''),
      tempo: summary,
    })
    warn('[data-analysis-warnings]', analysis.warnings ?? [])
    $('[data-manual-meter]').hidden = analysis.meters.length > 0
    $('[data-bpm] input').value = String(Math.max(30, Math.min(300, Math.round(analysis.bpm))))
    for (const section of panel.querySelectorAll('[data-result],[data-options],[data-listen],[data-apply]')) section.hidden = false
    await prepare()
  } catch (error) {
    if (!controller.signal.aborted) { session.trace.stop(error); status(message(error)) }
  }
}
