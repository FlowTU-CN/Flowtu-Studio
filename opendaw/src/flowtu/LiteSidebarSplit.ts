import {Dragging} from '@opendaw/lib-dom'
import {Option} from '@opendaw/lib-std'
import {tr} from './studio-language'

const preference = 'flowtu.studio.lite.sidebar-width'
const widthProperty = '--ft-lite-sidebar-width'
const minWidth = 208, maxWidth = 560, minEditorWidth = 560

export function installLiteSidebarSplit(layout: HTMLElement, rail: HTMLElement) {
    const grip = document.createElement('div')
    grip.className = 'ft-lite-sidebar-split'
    grip.tabIndex = 0
    grip.setAttribute('role', 'separator')
    grip.setAttribute('aria-orientation', 'vertical')
    grip.ariaValueMin = String(minWidth)
    rail.after(grip)

    let panel: HTMLElement | undefined, manual: number | undefined, gesture: AbortController | undefined
    try {
        const saved = Number(localStorage.getItem(preference))
        if (saved >= minWidth && saved <= maxWidth) manual = saved
    } catch { /* Storage is optional. */ }
    const save = () => {
        try {
            if (manual === undefined) localStorage.removeItem(preference)
            else localStorage.setItem(preference, String(manual))
        } catch { /* Keep the session width. */ }
    }
    // Window resizing can temporarily constrain the chosen width without changing the preference.
    const paint = (requested?: number) => {
        if (!panel) return
        const available = layout.clientWidth - rail.offsetWidth - grip.offsetWidth - minEditorWidth
        const max = Math.max(minWidth, Math.min(maxWidth, available))
        if (requested !== undefined) manual = Math.max(minWidth, Math.min(max, Math.round(requested)))
        grip.ariaValueMax = String(max)
        if (manual === undefined) {
            layout.style.removeProperty(widthProperty)
            grip.ariaValueNow = String(panel.offsetWidth)
        } else {
            const shown = Math.min(max, manual)
            layout.style.setProperty(widthProperty, shown + 'px')
            grip.ariaValueNow = String(shown)
        }
    }
    const drag = Dragging.attach(grip, start => {
        if (!panel) return Option.None
        const initial = panel.offsetWidth, before = manual
        gesture = new AbortController()
        return Option.wrap({
            abortSignal: gesture.signal,
            update: move => paint(initial + move.clientX - start.clientX),
            approve: save,
            cancel: () => {manual = before; paint()},
            finally: () => {gesture = undefined}
        })
    })
    const reset = () => {manual = undefined; paint(); save()}
    grip.ondblclick = reset
    grip.onkeydown = event => {
        if (!panel || !['Home', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
        event.preventDefault(); event.stopPropagation()
        if (event.key === 'Home') return reset()
        paint(panel.offsetWidth + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 32 : 8))
        save()
    }
    const observer = new ResizeObserver(() => paint())
    return {
        sync(next?: HTMLElement) {
            if (panel !== next) gesture?.abort()
            panel = next
            grip.hidden = !panel
            if (!panel) {observer.disconnect(); return}
            observer.observe(layout)
            grip.setAttribute('aria-controls', panel.id)
            grip.title = grip.ariaLabel = tr('Resize scoring sidebar')
            paint()
        },
        dispose() {
            gesture?.abort()
            drag.terminate(); observer.disconnect(); grip.remove()
            layout.style.removeProperty(widthProperty)
        }
    }
}
