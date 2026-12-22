import {UUID} from '@opendaw/lib-std'
import {WerkstattDeviceBox, WerkstattParameterBox, type AudioUnitBox} from '@opendaw/studio-boxes'
import {EffectFactories, type Project} from '@opendaw/studio-core'
import type {AudioUnitBoxAdapter} from '@opendaw/studio-adapters'
import {airSpecs, airSpecForTag, airLabel} from './airwindows-spec.mjs'

export {airSpecs}
export type AirId = keyof typeof airSpecs
export const airNames:Record<AirId,string> = {
    debess:airSpecs.debess.name, totape6:airSpecs.totape6.name, cliponly2:airSpecs.cliponly2.name
}
export const airwindowsId = (box:unknown):AirId|undefined =>
    box instanceof WerkstattDeviceBox ? airSpecForTag(box.code.getValue())?.id : undefined

export function airwindowsControls(box:unknown) {
    if (!(box instanceof WerkstattDeviceBox)) return []
    const spec = airSpecForTag(box.code.getValue())
    if (!spec) return []
    const parameters = new Map<number,WerkstattParameterBox>()
    for (const ptr of box.parameters.pointerHub.incoming()) {
        const param = ptr.box
        if (param instanceof WerkstattParameterBox) parameters.set(param.index.getValue(),param)
    }
    return spec.keys.flatMap((key,i)=>{
        const param = parameters.get(spec.base+i)
        return param ? [{key,label:param.label.getValue(),value:param.value,initial:spec.initial[i]}] : []
    })
}

// Caller owns the editing transaction so an insert and all its settings undo together.
export function insertAirwindowsBox(p:Project,box:AudioUnitBox,id:AirId) {
    const spec = airSpecs[id]
    const fx = p.api.insertEffect(box.audioEffects,EffectFactories.Werkstatt)
    if (!(fx instanceof WerkstattDeviceBox)) throw Error('Invalid audio effect factory')
    fx.label.setValue(spec.name)
    fx.code.setValue(spec.tag)
    spec.keys.forEach((key,i)=>WerkstattParameterBox.create(p.boxGraph,UUID.generate(),param=>{
        param.index.setValue(spec.base+i)
        param.label.setValue(airLabel(key))
        param.defaultValue.setValue(spec.initial[i])
        param.value.setValue(spec.initial[i])
        param.owner.refer(fx.parameters)
    }))
    return fx
}
export function insertAirwindows(p:Project,unit:AudioUnitBoxAdapter,id:AirId) {
    return insertAirwindowsBox(p,unit.box,id)
}
