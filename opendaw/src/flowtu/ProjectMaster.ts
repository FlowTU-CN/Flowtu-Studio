import type {Project} from '@opendaw/studio-core'
import {getWorkArea, hasTimelineMedia} from './work-area'
import {areaFrames, exportArea} from './work-area-render'
import {tr} from './studio-language'
import './project-library.css'

export function canRenderProjectMaster(project: Project) {
    const area = getWorkArea(project)
    return area.end > area.start && hasTimelineMedia(project)
}

export async function renderProjectMaster(project: Project, valid: () => boolean) {
    const area = getWorkArea(project)
    if (area.end <= area.start) throw new Error('Select a work area on the timeline first.')
    if (project.engine.isRecording.getValue()) throw new Error('Finish recording before exporting.')
    const {from, to} = areaFrames(project, area, 48000)
    if ((to - from) * 8 + 65536 >= 0xffffffff) {
        throw new Error('The project with its stereo mix exceeds the ZIP size limit. Save the project and WAV separately.')
    }
    const abort = new AbortController()
    const dialog = document.createElement('dialog')
    dialog.className = 'ft-project-library'
    const title = document.createElement('h2'), progress = document.createElement('progress')
    const footer = document.createElement('footer'), cancel = document.createElement('button')
    title.textContent = dialog.ariaLabel = progress.ariaLabel = tr('Rendering stereo master')
    progress.max = 1
    progress.value = 0
    cancel.type = 'button'
    cancel.textContent = tr('Cancel')
    cancel.onclick = () => {cancel.disabled = true; abort.abort()}
    dialog.oncancel = event => {event.preventDefault(); cancel.click()}
    footer.append(cancel)
    dialog.append(title, progress, footer)
    document.body.append(dialog)
    try {
        dialog.showModal()
        const wav = await exportArea(project, area, 'mix', true, abort.signal, fraction => {
            progress.value = fraction
            if (!valid()) abort.abort()
        })
        if (!valid()) abort.abort()
        abort.signal.throwIfAborted()
        return wav
    } finally {dialog.remove()}
}
