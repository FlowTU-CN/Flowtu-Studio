import type {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import {applyAudioTransform, audioTransformLabels, type AudioTransform} from './audio-transform'
import {tr} from './studio-language'
import './audio-transform.css'

export function openAudioTransform(service: StudioService, kind: AudioTransform, regions: AudioRegionBoxAdapter[]) {
    if (!service.hasProfile || !regions.length || document.querySelector('dialog[data-audio-transform]')) return
    const project = service.project, controller = new AbortController()
    const dialog = document.createElement('dialog')
    dialog.className = 'flowtu-video-import ft-audio-transform'
    dialog.dataset.audioTransform = kind
    dialog.setAttribute('aria-label', tr(audioTransformLabels[kind]))
    dialog.innerHTML = `<form><h2></h2><p class="video-import-name"></p><label><span></span><input type="number" step="any" required></label>
        <p class="video-import-hint" role="status" aria-live="polite"></p>
        <footer><button type="button" data-cancel></button><button type="submit" class="video-import-confirm" data-apply></button></footer></form>`
    const form = dialog.querySelector('form')!, input = dialog.querySelector('input')!
    const status = dialog.querySelector('[role=status]')!, apply = dialog.querySelector<HTMLButtonElement>('[data-apply]')!
    const cancel = dialog.querySelector<HTMLButtonElement>('[data-cancel]')!
    dialog.querySelector('h2')!.textContent = tr(audioTransformLabels[kind])
    dialog.querySelector('.video-import-name')!.textContent = regions.length === 1
        ? regions[0].box.label.getValue() : tr('Selected audio clips: {0}', regions.length)
    if (kind === 'reverse') input.parentElement!.remove()
    else {
        dialog.querySelector('label span')!.textContent = tr(kind === 'pitch' ? 'Semitones (−24 to +24)' : 'Duration (% of original)')
        input.min = kind === 'pitch' ? '-24' : '0.000001'
        if (kind === 'pitch') input.max = '24'
        input.value = kind === 'pitch' ? '0' : '100'
    }
    cancel.textContent = tr('Cancel'); apply.textContent = tr('Apply')
    cancel.onclick = () => dialog.close()
    const profile = service.projectProfileService.subscribe(() => {
        if (!service.hasProfile || service.project !== project) dialog.close()
    })
    dialog.addEventListener('close', () => {
        controller.abort(); profile.terminate(); dialog.remove()
    }, {once: true})
    form.onsubmit = async event => {
        event.preventDefault()
        if (apply.disabled || !dialog.open) return
        apply.disabled = input.disabled = true
        status.textContent = tr('Applying audio edit…')
        try {
            await applyAudioTransform(service, kind, regions, kind === 'reverse' ? 1 : input.valueAsNumber,
                controller.signal, message => {status.textContent = message})
            dialog.close()
        } catch (error) {
            if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : String(error)
        } finally {apply.disabled = input.disabled = false}
    }
    document.body.append(dialog)
    dialog.showModal()
    if (kind !== 'reverse') {input.focus(); input.select()}
}
