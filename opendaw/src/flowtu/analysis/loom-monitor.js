import {t} from '../analysis-language.ts'
import './loom-monitor.css'

const opened = new WeakSet()
const svgNamespace = 'http://www.w3.org/2000/svg'

function drawThumbnail(svg, stages) {
  // Use the reported steps as the signal path. Older steps stay in the detail list.
  const recent = stages.slice(-5)
  const doc = svg.ownerDocument
  const points = recent.map((stage, index) => {
    const node = doc.createElementNS(svgNamespace, 'circle')
    node.setAttribute('cx', String(10 + index * 12))
    node.setAttribute('cy', index % 2 ? '19' : '32')
    node.setAttribute('r', '3.3')
    node.dataset.state = stage.state
    return node
  })
  const path = doc.createElementNS(svgNamespace, 'polyline')
  path.setAttribute('points', points.map(node => node.getAttribute('cx') + ',' + node.getAttribute('cy')).join(' '))
  svg.replaceChildren(path, ...points)
}

export async function openLoomMonitor(run, opener) {
  if (opened.has(run)) return
  const doc = opener?.ownerDocument ?? document
  const parent = opener?.closest('dialog[open]')
  const dialog = doc.createElement('dialog')
  dialog.className = 'ft-loom-card'
  dialog.innerHTML = `<div class="ft-loom-row">
    <div class="ft-loom-thumb" aria-hidden="true"><svg viewBox="0 0 68 52"></svg></div>
    <div class="ft-loom-body"><h2></h2><p class="ft-loom-subject"></p><p role="status"></p></div>
    <button type="button" class="ft-loom-close" autofocus>×</button>
  </div><p class="ft-loom-result" hidden></p><details hidden><summary></summary><ol></ol></details>`
  const title = dialog.querySelector('h2'), subject = dialog.querySelector('.ft-loom-subject')
  const status = dialog.querySelector('[role=status]'), thumbnail = dialog.querySelector('svg')
  const result = dialog.querySelector('.ft-loom-result'), details = dialog.querySelector('details')
  const list = details.querySelector('ol'), close = dialog.querySelector('button')
  close.ariaLabel = t('Close')
  close.onclick = () => dialog.close()
  details.querySelector('summary').textContent = t('Analysis details')
  const follow = run.snapshot.state === 'active'
  let timer
  const update = () => {
    const snapshot = run.snapshot
    const latest = snapshot.stages.at(-1)
    const running = snapshot.state === 'active'
    title.textContent = dialog.ariaLabel = snapshot.title
    subject.textContent = subject.title = snapshot.subject
    const message = running ? latest.label : latest.status
    if (status.textContent !== message) status.textContent = message
    dialog.dataset.state = snapshot.state
    drawThumbnail(thumbnail, snapshot.stages)
    result.hidden = running || !latest.detail
    result.textContent = latest.detail ?? ''
    details.hidden = running || snapshot.stages.length < 2
    if (!details.hidden) list.replaceChildren(...snapshot.stages.map(stage => {
      const row = doc.createElement('li'), name = doc.createElement('strong'), detail = doc.createElement('span')
      name.textContent = stage.label
      detail.textContent = stage.detail || stage.status
      row.append(name, detail)
      return row
    }))
    if (follow && snapshot.state === 'done' && timer === undefined) {
      timer = setTimeout(() => {if (dialog.open) dialog.close()}, 600)
    }
  }
  const dispose = () => {
    clearTimeout(timer)
    opened.delete(run)
    run.removeEventListener('change', update)
    parent?.removeAttribute('data-loom-parent')
    dialog.remove()
    const openDialogs = doc.querySelectorAll('dialog[open]')
    if (opener?.isConnected && (!openDialogs.length || openDialogs[openDialogs.length - 1].contains(opener))) opener.focus()
  }
  for (const type of ['keydown', 'keyup', 'wheel']) dialog.addEventListener(type, event => event.stopPropagation())
  opened.add(run)
  dialog.onclose = dispose
  doc.body.append(dialog)
  try {
    update()
    dialog.showModal()
    parent?.setAttribute('data-loom-parent', '')
    run.addEventListener('change', update)
  } catch (error) {
    dispose()
    throw error
  }
}
