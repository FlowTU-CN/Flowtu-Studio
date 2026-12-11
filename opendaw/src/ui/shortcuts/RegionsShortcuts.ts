import {Key, Shortcut, ShortcutDefinitions, ShortcutValidator} from "@opendaw/lib-dom"
import {CommonShortcuts} from "@/ui/shortcuts/CommonShortcuts"

export const RegionsShortcutsFactory = ShortcutValidator.validate({
    ...CommonShortcuts.Selection,
    ...CommonShortcuts.Snapping,
    "loop-selection": {
        shortcut: Shortcut.of(Key.KeyL, {ctrl: true, shift: true}),
        description: "Loop time selection"
    }
})

export const RegionsShortcuts = ShortcutDefinitions.copy(RegionsShortcutsFactory)

const regionDuplicateKey = Key.KeyD
export const regionDuplicateShortcut = Shortcut.of(regionDuplicateKey, {ctrl: true})

// Accept the physical Control key on macOS as well as the platform's Command key.
export const isRegionDuplicateShortcut = (event: KeyboardEvent): boolean =>
    event.code === regionDuplicateKey && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
