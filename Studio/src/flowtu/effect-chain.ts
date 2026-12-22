import type {Box} from '@opendaw/lib-box'
import {Pointers} from '@opendaw/studio-enums'
import {AutomatableParameterFieldAdapter, WerkstattDeviceBoxAdapter, Devices, MetaData, type AudioEffectDeviceAdapter, type AudioUnitBoxAdapter} from '@opendaw/studio-adapters'
import {UUID} from '@opendaw/lib-std'

import {airwindowsControls} from './Airwindows'

// Changes to the signal path and its recall state share one project editing transaction.
const bypassOrigin = 'flowtu:fx-bypass:v1'
const compareOrigin = 'flowtu:fx-compare:v1'
const idOf = (effect:AudioEffectDeviceAdapter) => UUID.toString(effect.uuid)
export const audioInserts = (unit:AudioUnitBoxAdapter) => unit.audioEffects.unwrapOrNull()?.adapters() ?? []

export function toggleInserts(unit:AudioUnitBoxAdapter) {
    const effects = audioInserts(unit)
    if (!effects.length) return
    const active = effects.filter(fx=>fx.enabledField.getValue())
    if (active.length) {
        MetaData.store(unit.box,active.map(idOf),bypassOrigin)
        for (const fx of active) fx.enabledField.setValue(false)
    } else {
        const saved = MetaData.read(unit.box,bypassOrigin)
        const restore = Array.isArray(saved) ? effects.filter(fx=>saved.includes(idOf(fx))) : []
        for (const fx of restore.length ? restore : effects) fx.enabledField.setValue(true)
        MetaData.clear(unit.box,bypassOrigin)
    }
}

export function clearInserts(unit:AudioUnitBoxAdapter) {
    MetaData.clear(unit.box,bypassOrigin)
    Devices.deleteEffectDevices(audioInserts(unit))
}

export function moveInsert(unit:AudioUnitBoxAdapter, fx:AudioEffectDeviceAdapter, direction:-1|1) {
    const chain = unit.audioEffects.unwrapOrNull()
    if (!chain) return
    const index = chain.adapters().indexOf(fx)
    if (index < 0 || !chain.adapters()[index+direction]) return
    chain.moveIndex(index,direction)
}

// Only compare named controls on this device. Routing, automation lanes, the bypass
// switch, sample references and the other inserts must never be replaced in an A/B.
function controlsOf(fx:AudioEffectDeviceAdapter) {
    const params = new Map<string,AutomatableParameterFieldAdapter>()
    function collect(node:unknown) {
        if (node instanceof AutomatableParameterFieldAdapter) {
            if (node.field.box !== fx.box || !['number','boolean'].includes(typeof node.getValue())) return
            params.set(node.address.fieldKeys.join('.'),node)
        } else if (node && typeof node === 'object' && (Object.getPrototypeOf(node) === Object.prototype || Array.isArray(node))) {
            for (const child of Object.values(node)) collect(child)
        }
    }
    if ('namedParameter' in fx) collect(fx.namedParameter)
    if (fx instanceof WerkstattDeviceBoxAdapter) for (const {key,value} of airwindowsControls(fx.box)) {
        const adapter = fx.parameters.parameters().find(p=>p.field === value)
        if (adapter) params.set(key,adapter)
    }
    return params
}

const canStore = (box:Box):box is Box<Pointers> => box.pointerRules.accepts.includes(Pointers.MetaData)
export const supportsComparison = (fx:AudioEffectDeviceAdapter) => canStore(fx.box) && controlsOf(fx).size > 0
function comparison(fx:AudioEffectDeviceAdapter) {
    const data = canStore(fx.box) ? MetaData.read(fx.box,compareOrigin) : null
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
}
export const comparisonSlot = (fx:AudioEffectDeviceAdapter) => comparison(fx).active === 'B' ? 'B' : 'A'

export function compareInsert(fx:AudioEffectDeviceAdapter, next:'A'|'B') {
    if (!canStore(fx.box) || comparisonSlot(fx) === next) return
    const params = controlsOf(fx)
    if (!params.size) return
    const stored = comparison(fx).alternate
    const previous = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
    const alternate:Record<string,number|boolean|string> = {}
    for (const [key,param] of params) {
        const value = param.getValue()
        alternate[key] = value === -Infinity ? '-inf' : value
        const target = previous[key] === '-inf' ? -Infinity : previous[key]
        if (typeof target === 'number' && typeof value === 'number') param.setValue(param.valueMapping.clamp(target))
        else if (typeof target === 'boolean' && typeof value === 'boolean') param.setValue(target)
    }
    // The first switch creates a copy. Subsequent changes affect only the active side.
    MetaData.store(fx.box,{active:next,alternate},compareOrigin)
}
