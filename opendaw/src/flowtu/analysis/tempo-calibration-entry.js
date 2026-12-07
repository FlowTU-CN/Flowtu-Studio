import {canAnalyze,loadAnalysisCapabilities} from '../analysis-capabilities.ts'
// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import { t, w as onLanguageChange } from '../analysis-language.ts'
import { analysisTraceButton, attachLastAnalysis, createAnalysisTrace } from './analysis-trace.js'
import { audioRegions, dettatoItems } from './dettato-studio.js'
import { configureTempoCalibration, mountTempoCalibration } from './tempo-calibration.js'
import { mountChordAnalysis } from './chord-analysis.js'

let native
let active
export function configureAudioTools(dependencies) {
  native = dependencies
  configureTempoCalibration(dependencies)
}

const proMode = () => !document.documentElement.classList.contains('ft-lite-open')
const available = target => audioRegions(target).some(region => target.region || !region.mute)

export function audioToolItems(service, target) {
  const items = dettatoItems(service, target)
  if (!proMode() || !target || !audioRegions(target).length || !canAnalyze({kind:'tempo'})) return items
  return [...items, native.menu.default({ label: t('Calibrate tempo'), selectable: available(target) })
    .setTriggerProcedure(() => openAnalysis(service, 'tempo', target, true))]
}

export function chordAnalysisItems(service, target) {
  if (!target || (target.region ? !(target.region instanceof native.AudioRegion) : target.track?.type !== native.audioType)) return []
  return [native.menu.default({ label: t('Analyze chords'), selectable: service.hasProfile && available(target) })
    .setTriggerProcedure(() => openChordAnalysis(service, target))]
}

export function attachAudioTools(lifecycle, element, service, getTarget) {
  lifecycle.own(native.contextMenu.subscribe(element, menu => menu.addItems(...audioToolItems(service, getTarget()))))
}

function trackName(track) {
  return track?.targetName?.unwrapOrNull() || track?.optAudioUnit?.unwrapOrNull()?.label || t('Track')
}

function referenceSources(project, explicit) {
  if (explicit) return [explicit]
  const selected = project.regionSelection.selected().filter(region => region instanceof native.AudioRegion)
  if (selected.length === 1) return [{ region: selected[0] }]
  if (selected.length > 1) {
    const unit = selected[0].trackBoxAdapter.unwrap().audioUnit
    if (selected.every(region => region.trackBoxAdapter.unwrap().audioUnit === unit)) {
      return [{ regions: selected, track: selected[0].trackBoxAdapter.unwrap() }]
    }
    // A native offline render represents a single audio unit. Give each
    // selected unit its own reference instead of silently dropping tracks.
    const groups = new Map()
    for (const region of selected) {
      const track = region.trackBoxAdapter.unwrap()
      if (!groups.has(track.audioUnit)) groups.set(track.audioUnit, { track, regions: [] })
      groups.get(track.audioUnit).regions.push(region)
    }
    return [...groups.values()]
  }
  const focus = project.timelineFocus.track.unwrapOrNull()
  const choices = []
  for (const unit of project.rootBoxAdapter.audioUnits.adapters()) {
    for (const track of unit.tracks.values()) {
      if (track.type === native.audioType && native.parentLane(track) === track && available({ track })) {
        if (focus?.type === native.audioType && native.parentLane(focus) === track) choices.unshift({ track })
        else choices.push({ track })
      }
    }
  }
  return choices
}

function sourceName(target) {
  if (target.region) return target.region.box.label.getValue() || t('Selected clip')
  const name = trackName(target.track)
  return target.regions?.length > 1 ? t('{0} · {1} clips', name, target.regions.length) : name
}

function openAnalysis(service, initial, target, run = false) {
  if (!service.hasProfile) return
  if (active) { active.select(initial); return }
  const project = service.project
  const choices = referenceSources(project, target)
  if (!document.querySelector('link[data-tempo-calibration]')) {
    const style = document.createElement('link')
    style.dataset.tempoCalibration = ''
    style.rel = 'stylesheet'
    style.href = new URL('./tempo-calibration.css', import.meta.url).href
    document.head.append(style)
  }
  const dialog = document.createElement('dialog')
  dialog.className = 'ft-tempo-dialog'
  dialog.setAttribute('aria-labelledby', 'ft-analysis-heading')
  dialog.innerHTML = `<header><h2 id="ft-analysis-heading">${t('Audio analysis')}</h2><button type="button" data-close aria-label="${t('Close audio analysis')}">${t('Close')}</button></header>
    <div role="tablist" aria-label="${t('Analysis type')}">
      <button type="button" role="tab" id="ft-tab-tempo" aria-controls="ft-panel-tempo" data-tab="tempo">${t('Tempo detection')}</button>
      <button type="button" role="tab" id="ft-tab-chords" aria-controls="ft-panel-chords" data-tab="chords">${t('Chord analysis')}</button>
    </div>
    <div role="tabpanel" id="ft-panel-tempo" aria-labelledby="ft-tab-tempo"></div>
    <div role="tabpanel" id="ft-panel-chords" aria-labelledby="ft-tab-chords"></div>`
  if (!proMode()) {
    dialog.querySelector('#ft-tab-tempo').remove()
    dialog.querySelector('#ft-panel-tempo').remove()
  }
  const tabs = [...dialog.querySelectorAll('[role=tab]')]
  const closeButton = dialog.querySelector('[data-close]')
  const cleanup = []
  const hide = {}
  let current, locked = false, closed = false
  function close() {
    if (closed || locked) return
    closed = true
    for (const dispose of cleanup) dispose()
    active = undefined
    dialog.close()
    dialog.remove()
  }
  function lock(value) {
    locked = value
    closeButton.disabled = value
    for (const tab of tabs) tab.disabled = value
    if (!value && (!service.hasProfile || service.project !== project)) close()
  }
  function select(key) {
    if (locked) return
    if (current !== key) hide[current]?.()
    current = key
    for (const tab of tabs) {
      const selected = tab.dataset.tab === key
      tab.setAttribute('aria-selected', String(selected))
      tab.tabIndex = selected ? 0 : -1
      dialog.querySelector('#' + tab.getAttribute('aria-controls')).hidden = !selected
      if (selected && dialog.open) tab.focus()
    }
  }
  const start = {}
  for (const tab of tabs) {
    const key = tab.dataset.tab
    const panel = dialog.querySelector('#' + tab.getAttribute('aria-controls'))
    const harmony = key === 'chords'
    panel.innerHTML = `<p class="ft-tempo-note" data-engine>${t('Chord model · ChordFormer Full')}</p>
      <p class="ft-tempo-source" data-reference></p>
      <label class="ft-reference-picker" data-source-row>${t('Reference track')}<select aria-label="${t('Reference track')}" data-source></select></label>
      <div data-body><footer><button type="button" class="ft-tempo-primary" data-start></button></footer></div>`
    panel.querySelector('[data-engine]').hidden = !harmony
    const body = panel.querySelector('[data-body]')
    const source = panel.querySelector('[data-reference]')
    const picker = panel.querySelector('[data-source-row]')
    const input = panel.querySelector('select')
    const button = panel.querySelector('[data-start]')
    const choose = choices.length > 1
    picker.hidden = !choose
    source.hidden = choose
    if (choose) choices.forEach((choice, i) => input.add(new Option(sourceName(choice), String(i))))
    else source.textContent = choices.length ? sourceName(choices[0]) : t('Add an audio clip to the timeline first.')
    button.disabled=!canAnalyze({kind:key})
    void loadAnalysisCapabilities().then(()=>{if(button.isConnected)button.disabled=!canAnalyze({kind:key})}).catch(()=>{if(button.isConnected)source.textContent=t('This audio analysis is not available.')})
    button.hidden = !choices.length
    button.textContent = harmony ? t('Analyze harmony') : t('Detect tempo')
    const chosenName = () => choices.length ? sourceName(choices[choose ? input.selectedIndex : 0]) : ''
    const trace = createAnalysisTrace(key, chosenName(), project)
    const traceButton = analysisTraceButton(trace)
    panel.insertBefore(traceButton, body)
    function showResultDetails(...items) {
      const details = document.createElement('details')
      details.className = 'ft-analysis-details'
      const summary = document.createElement('summary')
      summary.textContent = t('Analysis details')
      details.append(summary)
      if (harmony) details.append(panel.querySelector('[data-engine]'))
      details.append(...items, traceButton)
      body.querySelector('footer').prepend(details)
      panel.dataset.analysisReady = ''
    }
    input.onchange = () => trace.subject(chosenName())
    start[key] = () => {
      const choice = choices[choose ? input.selectedIndex : 0]
      if (!choice || !button.isConnected || !service.hasProfile || service.project !== project) return
      picker.hidden = true
      source.hidden = false
      source.textContent = sourceName(choice)
      trace.subject(sourceName(choice))
      trace.start(traceButton)
      const session = { close, lock, trace, showResultDetails, onDispose: fn => cleanup.push(fn), onHide: fn => { hide[key] = fn } }
      const mount = harmony ? mountChordAnalysis : mountTempoCalibration
      void mount(service, choice, body, session).catch(error => {
        trace.stop(error)
        if (!closed) body.textContent = error.message || String(error)
      })
    }
    button.onclick = start[key]
    tab.onclick = () => select(key)
    tab.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : (tabs.find(item => item !== tab) || tab)
      select(next.dataset.tab)
    }
  }
  closeButton.onclick = close
  dialog.oncancel = event => { event.preventDefault(); close() }
  dialog.addEventListener('close', close)
  active = { select }
  select(initial)
  document.body.append(dialog)
  dialog.showModal()
  select(initial)
  const subscription = service.projectProfileService.subscribe(() => {
    if (!service.hasProfile || service.project !== project) close()
  })
  cleanup.push(() => subscription.terminate())
  if (run && choices.length === 1) start[initial]()
}

export function openChordAnalysis(service, target) {
  openAnalysis(service, 'chords', target, true)
}

export function addCalibrationButton(modeSwitch, service) {
  const button = document.createElement('button')
  button.className = 'ft-calibrate-tempo'
  button.type = 'button'
  const historyButton = document.createElement('button')
  const update = () => {
    button.textContent = t('Tempo / Chords')
    historyButton.textContent = t('Last analysis')
    button.disabled = !service.hasProfile
    button.title = service.hasProfile ? t('Tempo detection and chord analysis') : t('Open a project first')
  }
  update()
  const subscription = service.projectProfileService.subscribe(update)
  button.onclick = () => openAnalysis(service, proMode()?'tempo':'chords')
  historyButton.type = 'button'
  const releaseLanguage = onLanguageChange(update)
  historyButton.setAttribute('aria-haspopup', 'dialog')
  const releaseHistory = attachLastAnalysis(historyButton, service)
  modeSwitch.after(button, historyButton)
  return { remove() { releaseLanguage(); releaseHistory(); subscription.terminate(); historyButton.remove(); button.remove() } }
}
