import { t } from '../analysis-language.ts'

let noticeId = 0

export function showStudioNotice(message, ...args) {
  const dialog = document.createElement('dialog')
  dialog.className = 'flowtu-video-import ft-studio-notice'
  dialog.setAttribute('role', 'alertdialog')
  dialog.setAttribute('aria-label', 'FlowTU Studio')
  const heading = document.createElement('h2')
  heading.textContent = 'FlowTU Studio'
  const detail = document.createElement('p')
  detail.className = 'video-import-hint'
  detail.id = 'ft-studio-notice-' + ++noticeId
  detail.textContent = t(message, ...args)
  dialog.setAttribute('aria-describedby', detail.id)
  const form = document.createElement('form')
  form.method = 'dialog'
  const footer = document.createElement('footer')
  const action = document.createElement('button')
  action.type = 'submit'
  action.className = 'video-import-confirm'
  action.textContent = t('Close')
  footer.append(action)
  form.append(footer)
  dialog.append(heading, detail, form)
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.body.append(dialog)
  dialog.showModal()
}
