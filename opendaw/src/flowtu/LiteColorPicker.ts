import {MenuItem, ContextMenu} from '@opendaw/studio-core'
import type {Lifecycle} from '@opendaw/lib-std'
import {trackPalette} from './track-color'
import {tr, watchStudioLanguage} from './studio-language'
import './lite-color-picker.css'

type ColorChoice = {kind: 'clip' | 'track'; id: string; label: string; color: string; override?: string;
    apply(color?: string): void}

export function liteColorSwatch(owner: Lifecycle, target: HTMLElement, choice: ColorChoice) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `ft-lite-color-swatch ft-lite-${choice.kind}-swatch`
    const key = `${choice.kind}-${choice.id}`
    button.dataset.liteColor = key
    button.style.setProperty('--swatch', choice.color)
    const name = () => tr(choice.kind === 'clip' ? 'Clip color' : 'Track color')
    button.ariaLabel = `${name()} · ${choice.label}`
    button.title = name()
    button.setAttribute('aria-haspopup', 'dialog')
    const open = () => {
        if (document.querySelector('dialog.ft-lite-color-picker[open]')) return
        const dialog = document.createElement('dialog')
        dialog.className = 'ft-lite-color-picker'
        const heading = document.createElement('h2'), options = document.createElement('div')
        options.className = 'ft-lite-color-options'
        const select = (color?: string) => {choice.apply(color); dialog.close()}
        const labels = new Map<HTMLButtonElement, string>()
        for (const [label, hex] of Object.entries(trackPalette)) {
            const option = document.createElement('button')
            option.type = 'button'
            option.dataset.color = hex
            option.style.setProperty('--swatch', hex)
            option.setAttribute('aria-pressed', String(choice.override === hex))
            option.onclick = () => select(hex)
            options.append(option)
            labels.set(option, label)
        }
        const custom = document.createElement('label'), customLabel = document.createElement('span')
        const colorInput = document.createElement('input')
        colorInput.type = 'color'
        colorInput.value = choice.color
        colorInput.onchange = () => select(colorInput.value)
        custom.append(customLabel, colorInput)
        const footer = document.createElement('footer'), reset = document.createElement('button'), close = document.createElement('button')
        reset.type = close.type = 'button'
        reset.onclick = () => select()
        close.onclick = () => dialog.close()
        footer.append(reset, close)
        const translate = () => {
            heading.textContent = dialog.ariaLabel = name()
            labels.forEach((label, option) => {option.title = option.ariaLabel = tr(label)})
            customLabel.textContent = tr('Custom color')
            reset.textContent = tr(choice.kind === 'clip' ? 'Use track color' : 'Default / folder color')
            close.textContent = tr('Close')
        }
        translate()
        const unwatch = watchStudioLanguage(translate)
        dialog.addEventListener('close', () => {
            unwatch()
            dialog.remove()
            document.querySelector<HTMLElement>(`[data-lite-color="${key}"]`)?.focus({preventScroll: true})
        }, {once: true})
        dialog.append(heading, options, custom, footer)
        document.body.append(dialog)
        dialog.showModal()
    }
    button.onclick = open
    owner.own(ContextMenu.subscribe(target, menu =>
        menu.addItems(MenuItem.default({label: name() + '…'}).setTriggerProcedure(open))))
    return button
}
