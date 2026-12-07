import type {StudioService} from '../service/StudioService'
import {chooseFileDestination, saveCancelled} from './file-destination'
import {tr} from './studio-language'

const formats = {
    cubase:{label:'Cubase · DAWproject', suffix:'.dawproject'},
    logic:{label:'Logic Pro · AAF', suffix:'.logic.zip'},
    protools:{label:'Pro Tools · AAF', suffix:'.protools.zip'}
} as const
// Enable after the same-origin conversion route is deployed for this environment.
const aafEnabled = import.meta.env.VITE_FLOWTU_AAF_EXPORT === 'true'

export function openDawExport(service: StudioService, notify: (message: string) => void) {
    if (!service.hasProfile || document.querySelector('dialog[data-daw-export]')) return
    const project = service.project, name = service.profile.meta.name
    const dialog = document.createElement('dialog')
    dialog.className = 'flowtu-video-import ft-media-import'; dialog.dataset.dawExport = ''
    dialog.innerHTML = `<form><h2></h2><label><span></span><select name="format"></select></label>
        <label data-media><input type="checkbox" name="media"><span></span></label>
        <p class="video-import-hint" data-details></p><small data-availability></small>
        <progress max="1" hidden></progress><p class="video-import-hint" role="status"></p>
        <footer><button type="button"></button><button type="submit" class="video-import-confirm"></button></footer></form>`
    const form = dialog.querySelector('form')!, select = dialog.querySelector('select')!, media = dialog.querySelector('input')!
    const cancel = dialog.querySelector<HTMLButtonElement>('button[type=button]')!, submit = dialog.querySelector<HTMLButtonElement>('button[type=submit]')!
    const progress = dialog.querySelector('progress')!, status = dialog.querySelector('[role=status]')!
    const heading = tr('Export to DAW…')
    dialog.setAttribute('aria-label', heading); dialog.querySelector('h2')!.textContent = heading
    dialog.querySelector('label span')!.textContent = tr('Project format')
    dialog.querySelector('[data-media] span')!.textContent = tr('Include a separate Audio folder (ZIP)')
    dialog.querySelector<HTMLElement>('[data-availability]')!.textContent = aafEnabled ? '' : tr('AAF requires a configured conversion service.')
    cancel.textContent = tr('Cancel'); submit.textContent = tr('Export')
    for (const [key, {label}] of Object.entries(formats)) {
        const option = new Option(label, key)
        option.disabled = key !== 'cubase' && !aafEnabled
        select.add(option)
    }
    const target = () => select.value as keyof typeof formats
    const paint = () => {
        dialog.querySelector<HTMLElement>('[data-media]')!.hidden = target() !== 'cubase'
        dialog.querySelector('[data-details]')!.textContent = tr(target() === 'cubase'
            ? 'Includes editable clips, source media, tempo, meter and track renders.'
            : 'Sends rendered tracks to the site conversion service. The ZIP includes the AAF, stereo mix and MIDI.')
    }
    let active: AbortController | undefined
    const stop = () => {if (active) active.abort(); else dialog.close()}
    const stillOpen = () => service.hasProfile && service.project === project
    const change = service.projectProfileService.subscribe(() => {if (!stillOpen()) stop()})
    cancel.onclick = stop
    dialog.oncancel = event => {event.preventDefault(); stop()}
    dialog.onclose = () => {active?.abort(); change.terminate(); dialog.remove()}
    select.onchange = paint; paint()
    form.onsubmit = async event => {
        event.preventDefault()
        const key = target()
        if (active || !stillOpen() || !Object.hasOwn(formats,key) || key !== 'cubase' && !aafEnabled) return
        const controller = active = new AbortController(), {signal} = controller
        const separate = key === 'cubase' && media.checked
        const {suffix, label} = formats[key]
        submit.disabled = select.disabled = media.disabled = true
        status.textContent = ''
        try {
            const extension = separate || suffix.endsWith('.zip') ? '.zip' : suffix
            const destination = await chooseFileDestination(name + (separate ? '.cubase.zip' : suffix), {
                types:[{description:label, accept:{'application/octet-stream':[extension]}}]
            })
            if (!destination) return
            signal.throwIfAborted()
            status.textContent = tr('Exporting project…')
            progress.hidden = false; progress.removeAttribute('value')
            const {exportExchange} = await import('./daw-exchange')
            const blob = await exportExchange(project, name, key, separate, signal, value => {progress.value = value}, phase => {
                status.textContent = tr(phase === 'converting' ? 'Sending tracks and converting to AAF…' : 'Packaging export files…')
                progress.removeAttribute('value')
            })
            signal.throwIfAborted()
            if (!stillOpen()) throw new Error('The open project changed.')
            cancel.disabled = true
            await destination.write(blob)
            notify(tr('Project exported'))
            dialog.close()
        } catch (error) {
            if (signal.aborted || saveCancelled(error)) {dialog.close(); return}
            status.textContent = tr(error instanceof Error ? error.message : String(error))
        } finally {
            active = undefined
            submit.disabled = select.disabled = media.disabled = cancel.disabled = false
            progress.hidden = true
        }
    }
    document.body.append(dialog); dialog.showModal(); select.focus()
}
