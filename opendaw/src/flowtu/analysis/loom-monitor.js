import {t, w as watchLanguage} from '../analysis-language.ts'
import './loom-monitor.css'

const opened = new WeakSet()
const colors = {pending: '#708490', active: '#ffe0a3', done: '#9ce8d7', error: '#ff977f', cancelled: '#d2a5bc'}

function drawThumbnail(canvas, stages) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.save()
  ctx.scale(2, 2)
  ctx.clearRect(0, 0, 80, 66)
  const center = {x: 47, y: 33}
  const atmosphere = ctx.createRadialGradient(center.x, center.y, 4, center.x, center.y, 33)
  atmosphere.addColorStop(0, '#39505a')
  atmosphere.addColorStop(.62, '#243744')
  atmosphere.addColorStop(1, '#10151a')
  ctx.fillStyle = atmosphere
  ctx.fillRect(0, 0, 80, 66)
  for (const radius of [17, 21, 25, 28]) {
    ctx.beginPath()
    ctx.ellipse(center.x, center.y, radius, radius * .91, -.19, 0, Math.PI * 2)
    ctx.strokeStyle = radius === 25 ? '#829eb9a6' : '#5d77895e'
    ctx.lineWidth = radius === 25 ? .8 : .5
    ctx.stroke()
  }
  for (let index = 0; index < 20; index++) {
    const angle = index * Math.PI / 10
    ctx.fillStyle = '#c3d8ec99'
    ctx.fillRect(center.x + 25 * Math.cos(angle), center.y + 23 * Math.sin(angle), .8, .8)
  }
  const recent = stages.slice(-7)
  recent.forEach((stage, index) => {
    const y = 33 + (index - (recent.length - 1) / 2) * 6
    const angle = Math.PI - (y - 33) / 18
    const x = center.x + 25 * Math.cos(angle), end = center.y + 23 * Math.sin(angle)
    const color = colors[stage.state] ?? colors.pending
    ctx.strokeStyle = color
    ctx.globalAlpha = stage.state === 'active' ? .9 : .46
    ctx.lineWidth = stage.state === 'active' ? 1.35 : .7
    ctx.beginPath()
    ctx.moveTo(5, y)
    ctx.bezierCurveTo(14, y, x - 8, end, x, end)
    ctx.bezierCurveTo(x + 9, end, center.x - 9, center.y, center.x, center.y)
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, end, stage.state === 'active' ? 2.1 : 1.25, 0, Math.PI * 2)
    ctx.fill()
  })
  ctx.fillStyle = colors[stages.at(-1)?.state] ?? colors.pending
  ctx.shadowColor = ctx.fillStyle
  ctx.shadowBlur = 9
  ctx.beginPath()
  ctx.arc(center.x, center.y, 3.3, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export async function openLoomMonitor(run, opener) {
  if (opened.has(run)) return
  const doc = opener?.ownerDocument ?? document
  const parent = opener?.closest('dialog[open]')
  const dialog = doc.createElement('dialog')
  dialog.className = 'ft-loom-card'
  dialog.innerHTML = `<div class="ft-loom-row">
    <div class="ft-loom-thumb" aria-hidden="true"><canvas width="160" height="132"></canvas></div>
    <div class="ft-loom-body"><h2></h2><p class="ft-loom-subject"></p><p role="status"></p></div>
    <button type="button" class="ft-loom-close" autofocus>×</button>
  </div><p class="ft-loom-result" hidden></p><details hidden><summary></summary><ol></ol></details>`
  const title = dialog.querySelector('h2'), subject = dialog.querySelector('.ft-loom-subject')
  const status = dialog.querySelector('[role=status]'), thumbnail = dialog.querySelector('canvas')
  const result = dialog.querySelector('.ft-loom-result'), details = dialog.querySelector('details')
  const list = details.querySelector('ol'), close = dialog.querySelector('button')
  close.onclick = () => dialog.close()
  const follow = run.snapshot.state === 'active'
  let timer
  const update = () => {
    const snapshot = run.snapshot
    const latest = snapshot.stages.at(-1)
    const running = snapshot.state === 'active'
    title.textContent = dialog.ariaLabel = snapshot.title
    close.ariaLabel = t('Close')
    details.querySelector('summary').textContent = t('Analysis details')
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
  const unwatch = watchLanguage(update)
  const dispose = () => {
    clearTimeout(timer)
    opened.delete(run)
    unwatch()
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
