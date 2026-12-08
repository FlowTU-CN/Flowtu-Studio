import {Terminator} from '@opendaw/lib-std'
import type {Project} from '@opendaw/studio-core'
import {Mixer} from '../ui/mixer/Mixer'
import type {StudioService} from '../service/StudioService'
import {tr, watchStudioLanguage} from './studio-language'
import {timelinePosition} from './timeline-seek'
import {formatTimelineTime, getFrameRate} from './time-format'
import {timeSettings} from './time-settings'
import './project-monitor.css'

const labels = {time:'Time', bars:'Bars / Beats', timecode:'Timecode', samples:'Samples', mixer:'Mixer', video:'Video'} as const
type View = keyof typeof labels
type NonVideoView = Exclude<View, 'video'>
const preference = 'flowtu.studio.audioMonitor.view'

export function installProjectMonitor(stage: HTMLElement, service: StudioService) {
    const id = `project-monitor-${crypto.randomUUID()}`
    const tabs = document.createElement('div'), panel = document.createElement('div')
    tabs.className = 'ft-project-monitor-tabs'; tabs.setAttribute('role', 'tablist')
    panel.id = id; panel.className = 'ft-project-monitor-panel'; panel.setAttribute('role', 'tabpanel')
    const clock = document.createElement('div'), value = document.createElement('output'), unit = document.createElement('small')
    clock.className = 'ft-project-monitor-clock'; value.setAttribute('role', 'timer'); value.setAttribute('aria-live', 'off')
    clock.append(value, unit)
    const mixer = document.createElement('div')
    mixer.className = 'ft-project-monitor-mixer'; panel.append(clock, mixer)
    stage.before(tabs); stage.append(panel)
    stage.id ||= `${id}-video`
    let previousView: NonVideoView = 'time'
    try {
        const saved = localStorage.getItem(preference)
        if (saved && saved !== 'video' && Object.hasOwn(labels, saved)) previousView = saved as NonVideoView
    } catch { /* The monitor also works without persisted preferences. */ }
    let current: View = previousView
    let hasPicture = false
    const buttons = new Map<View, HTMLButtonElement>()
    for (const view of Object.keys(labels) as View[]) {
        const button = document.createElement('button')
        button.type = 'button'; button.id = `${id}-${view}`; button.dataset.monitorView = view
        button.setAttribute('role', 'tab'); button.setAttribute('aria-controls', view === 'video' ? stage.id : id)
        button.onclick = () => select(view)
        buttons.set(view, button); tabs.append(button)
    }
    let visible = false, mountedProject: Project | undefined
    const mixerLife = new Terminator()
    function refresh(onScreen = visible) {
        visible = onScreen
        const project = service.hasProfile ? service.project : undefined
        const desired = visible && current === 'mixer' ? project : undefined
        if (desired !== mountedProject) {
            mixerLife.terminate(); mixer.replaceChildren(); mountedProject = desired
            if (desired) mixer.append(Mixer({lifecycle:mixerLife, service, compact:true, monitor:true}))
        }
        if (!visible || current === 'video' || current === 'mixer') return
        const rate = service.audioContext.sampleRate, fps = getFrameRate(timeSettings.fps)
        let primary = '—', secondary = ''
        if (project) {
            const tick = Math.max(0, timelinePosition(project)), seconds = project.tempoMap.ppqnToSeconds(tick)
            if (current === 'bars') {
                const signature = project.timelineBoxAdapter.signatureTrack
                const {bars, beats} = signature.toParts(tick)
                primary = `${bars + 1} · ${beats + 1}`; secondary = signature.signatureAt(tick).join('/')
            } else if (current === 'samples') {
                primary = String(Math.round(seconds * rate)); secondary = `${rate / 1000} kHz`
            } else {
                primary = formatTimelineTime(seconds, current, fps)
                if (current === 'timecode') secondary = fps.label
            }
        }
        if (value.textContent !== primary) value.textContent = primary
        if (unit.textContent !== secondary) unit.textContent = secondary
    }
    const paint = () => {
        stage.dataset.projectMonitorView = current
        panel.hidden = current === 'video'; clock.hidden = current === 'mixer'; mixer.hidden = current !== 'mixer'
        panel.setAttribute('aria-labelledby', buttons.get(current)!.id)
        for (const [view, button] of buttons) {
            button.setAttribute('aria-selected', String(current === view)); button.tabIndex = current === view ? 0 : -1
        }
        refresh()
    }
    function select(view: View) {
        current = view
        if (view !== 'video') {
            previousView = view
            try {localStorage.setItem(preference, view)} catch { /* In-memory display still updates. */ }
        }
        paint()
    }
    function setPicturePresent(present: boolean) {
        if (hasPicture === present) return
        hasPicture = present
        select(present ? 'video' : previousView)
    }
    tabs.onkeydown = event => {
        const views = [...buttons.keys()], index = views.indexOf(current)
        const next = event.key === 'Home' ? views[0] : event.key === 'End' ? views.at(-1) :
            event.key === 'ArrowLeft' ? views[(index + views.length - 1) % views.length] :
            event.key === 'ArrowRight' ? views[(index + 1) % views.length] : undefined
        if (!next) return
        event.preventDefault(); event.stopPropagation(); select(next); buttons.get(next)?.focus()
    }
    const translate = () => {
        tabs.setAttribute('aria-label', tr('Project monitor'))
        for (const [view, button] of buttons) button.textContent = tr(labels[view])
    }
    const unlang = watchStudioLanguage(translate)
    translate(); paint()
    return {refresh, setPicturePresent, dispose() {mixerLife.terminate(); unlang(); tabs.remove(); panel.remove(); delete stage.dataset.projectMonitorView}}
}
