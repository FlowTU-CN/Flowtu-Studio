// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import { t } from '../analysis-language.ts'
// Use the same project metadata and pulse coordinates as Studio's native notes ruler.
const chordKey = 'flowtu:chord-ruler:v1'
const rulerViews = new WeakMap()
let native

export function configureChordRuler(dependencies) { native = dependencies }

function validInterval(start, end) {
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start
}
function validSegment(segment) {
  return segment && validInterval(segment.start, segment.end) && typeof segment.label === 'string' && segment.label.trim().length > 0
}

export function readChordMarkers(project) {
  const data = native.metadata.read(project.rootBox, chordKey)
  return Array.isArray(data) ? data.filter(validSegment).sort((a, b) => a.start - b.start) : []
}

// Intersections are replaced; two surviving portions of one original marker stay independent.
export function writeChordMarkers(project, { start, end, chords }) {
  if (!validInterval(start, end) || !Array.isArray(chords)) throw new Error(t('Invalid chord marker range.'))
  const additions = chords.map(marker => {
    if (!validSegment(marker) || marker.start < start || marker.end > end) throw new Error(t('A chord marker is outside the selection.'))
    return { start: marker.start, end: marker.end, label: marker.label.trim() }
  }).sort((a, b) => a.start - b.start)
  if (additions.some((item, i) => i && item.start < additions[i - 1].end)) throw new Error(t('Chord markers overlap.'))
  const previous = readChordMarkers(project)
  const next = []
  for (const marker of previous) {
    if (marker.end <= start || marker.start >= end) next.push(marker)
    else {
      if (marker.start < start) next.push({ ...marker, end: start })
      if (marker.end > end) next.push({ ...marker, start: end })
    }
  }
  next.push(...additions)
  next.sort((a, b) => a.start - b.start)
  if (JSON.stringify(previous) !== JSON.stringify(next)) {
    project.editing.modify(() => native.metadata.store(project.rootBox, next, chordKey), true)
  }
  for (const view of rulerViews.get(project) ?? []) {
    if (!view.visible.chords) view.show('chords', true)
  }
}

function loadStyles() {
  if (document.querySelector('link[data-chord-ruler]')) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = new URL('./chord-ruler.css', import.meta.url).href
  link.dataset.chordRuler = ''
  document.head.append(link)
}

export function createChordRuler(service, range, lifecycle, rulers) {
  const project = service.project
  loadStyles()
  const views = rulerViews.get(project) ?? new Set()
  views.add(rulers)
  rulerViews.set(project, views)
  const lane = document.createElement('div')
  lane.className = 'ft-chord-ruler'
  lane.dataset.ruler = 'chords'
  lane.dataset.i18n = ''
  lane.setAttribute('aria-label', 'Chord track')
  const prompt = document.createElement('button')
  prompt.type = 'button'
  prompt.className = 'ft-chord-start'
  prompt.dataset.i18n = ''
  prompt.textContent = 'Analyze chords…'
  prompt.onclick = () => native.openAnalysis(service)
  let markers = readChordMarkers(project)
  const { request } = lifecycle.own(native.frame(() => {
    if (!lane.clientWidth || !Number.isFinite(range.width)) return
    if (!markers.length) { lane.replaceChildren(prompt); return }
    const fragment = document.createDocumentFragment()
    const left = range.xToUnit(0)
    const right = range.xToUnit(lane.clientWidth)
    for (const marker of markers) {
      if (marker.end <= left) continue
      if (marker.start >= right) break
      const x = Math.max(0, range.unitToX(marker.start))
      const end = Math.min(lane.clientWidth, range.unitToX(marker.end))
      if (end <= x) continue
      const cell = document.createElement('span')
      cell.className = 'ft-chord-marker'
      cell.dataset.noI18n = ''
      cell.dataset.start = String(marker.start)
      cell.dataset.end = String(marker.end)
      cell.textContent = cell.title = marker.label
      cell.style.left = x + 'px'
      cell.style.width = (end - x) + 'px'
      fragment.append(cell)
    }
    lane.replaceChildren(fragment)
  }))
  lifecycle.ownAll(range.subscribe(request), native.resize(lane, request),
    native.metadata.catchupAndSubscribe(project.rootBox, chordKey, () => { markers = readChordMarkers(project); request() }),
    { terminate: () => views.delete(rulers) })
  request()
  return lane
}
