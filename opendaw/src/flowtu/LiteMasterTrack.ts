import {StudioPreferences} from '@opendaw/studio-core'
import {Terminator, type Lifecycle} from '@opendaw/lib-std'
import type {StudioService} from '../service/StudioService'
import {AudioUnitChannelControls} from '../ui/timeline/tracks/audio-unit/AudioUnitChannelControls'
import {tr, watchStudioLanguage} from './studio-language'

export function mountLiteMasterTrack(anchor: HTMLElement, service: StudioService, lifecycle: Lifecycle) {
    const desktop = matchMedia('(min-width: 900px)')
    const controls = lifecycle.own(new Terminator())
    const row = document.createElement('section')
    row.className = 'ft-lite-master-output'
    row.dataset.masterTrack = ''
    row.setAttribute('role', 'group')
    row.hidden = true
    const title = document.createElement('strong')
    anchor.after(row)
    const translate = () => {row.ariaLabel = title.textContent = tr('Master output')}
    const refresh = () => {
        controls.terminate()
        const output = !desktop.matches && StudioPreferences.settings.visibility['show-output-track']
            ? service.optProject.map(project => project.rootBoxAdapter.audioUnits.adapters().find(unit => unit.isOutput)).unwrapOrNull()
            : undefined
        row.hidden = !output
        if (output) {
            row.replaceChildren(title, AudioUnitChannelControls({lifecycle: controls, service, adapter: output}))
        } else row.replaceChildren()
    }
    translate()
    desktop.addEventListener('change', refresh)
    lifecycle.ownAll(service.projectProfileService.catchupAndSubscribe(refresh),
        StudioPreferences.catchupAndSubscribe(refresh, 'visibility', 'show-output-track'),
        {terminate: watchStudioLanguage(translate)},
        {terminate: () => {desktop.removeEventListener('change', refresh); row.remove()}})
}
