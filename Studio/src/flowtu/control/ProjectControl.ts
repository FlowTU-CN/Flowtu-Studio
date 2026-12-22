// Local control adapter for the pinned openDAW core. No DOM or model SDK.
// Keep object references in the host. A model only receives a snapshot-local alias.
import type {Project} from '@opendaw/studio-core'
import {type AudioUnitBoxAdapter, MetaData, ValueRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {ValueRegionBox} from '@opendaw/studio-boxes'
import {Interpolation} from '@opendaw/lib-dsp'
import {PrimitiveField, type Box, type Field} from '@opendaw/lib-box'
import {Pointers} from '@opendaw/studio-enums'
import type {AutomatableParameterFieldAdapter} from '@opendaw/studio-adapters'

// Include live MIDI assignments as well as persistent modulation/controller links.
// The adapter reports current sources synchronously before subscribing.
export function externallyDriven(param:AutomatableParameterFieldAdapter){
    let blocked=false
    param.catchupAndSubscribeControlSources({
        onControlSourceAdd(source){if(source!=='automated')blocked=true},
        onControlSourceRemove(){}
    }).terminate()
    return blocked
}

const rampOwner='flowtu:agent:ramp:v1'

// This code runs only with a locally resolved parameter and timeline interval.
// Preserve old envelopes. An exact previously drawn, unshared ramp may be revised.
export function prepareRamp(project: Project, unit: AudioUnitBoxAdapter,
    param: AutomatableParameterFieldAdapter, start:number, end:number, from:number, to:number) {
    if (!Number.isSafeInteger(start) || start<0 || !Number.isSafeInteger(end) ||
        end-start<2 || end>0x7ffffffe) throw Error('INVALID_RANGE')
    const mapping=param.valueMapping,base=param.getUnitValue()
    // The engine holds the first node backwards and the last one forwards.
    // Anchor both edges to the base value. The active interval is [start,end).
    const origin=Math.max(0,start-1),offset=start-origin
    const positions=[offset,end-origin-1,end-origin]
    const values=[from,to,base]
    const interpolationAt=(i:number)=>i<offset||!mapping.floating()?Interpolation.None:Interpolation.Linear
    if(offset){positions.unshift(0);values.unshift(base)}
    if (!values.every(x=>Number.isFinite(x)&&x>=0&&x<=1)) throw Error('INVALID_VALUE')
    const track=unit.tracks.controls(param.field).unwrapOrUndefined()
    const existing=track?.regions.collection.asArray()??[]
    const exact=existing[0]
    const check=()=>{
        if (!unit.box.isAttached() || project.audioUnitFreeze.isFrozen(unit) ||
            !param.field.isAttached() || project.parameterFieldAdapters.opt(param.address).unwrapOrUndefined()!==param ||
            param.valueMapping!==mapping || param.getUnitValue()!==base ||
            param.optTracks().unwrapOrUndefined()!==unit.tracks || externallyDriven(param) ||
            param.track.unwrapOrUndefined()!==track) throw Error('EXTERNAL_CONTROL')
        if (!track) return
        if (!track.enabled.getValue() || track.clips.collection.adapters().length || existing.length>1)
            throw Error('EXISTING_CURVE')
        if(!exact)return
        if(!(exact instanceof ValueRegionBoxAdapter) || exact.position!==origin || exact.complete!==end+1 ||
            exact.loopOffset!==0 || exact.loopDuration!==exact.duration ||
            exact.optCollection.unwrap().numOwners!==1 || exact.mute)throw Error('EXISTING_CURVE')
        const nodes=exact.optCollection.unwrap().events.asArray()
        const saved=MetaData.read(exact.box,rampOwner)
        if(!Array.isArray(saved)||saved.length!==nodes.length||
            nodes.some((node,i)=>saved[i]!==Math.fround(node.value)))throw Error('EXISTING_CURVE')
        if(nodes.length!==positions.length || nodes.some((e,i)=>e.position!==positions[i] || e.interpolation.type!==interpolationAt(i).type ||
            (i<offset||i===positions.length-1)&&Math.abs(e.value-base)>1e-5))throw Error('EXISTING_CURVE')
    }
    check()
    return ()=>{
        if (!project.boxGraph.inTransaction()) throw Error('EDIT_REQUIRED')
        check()
        const region=exact instanceof ValueRegionBoxAdapter ? exact : project.boxAdapters.adapterFor(
            project.api.createTrackRegion(track?.box??project.api.createAutomationTrack(unit.box,param.field),
                origin,end-origin+1,{name:param.name}).unwrap() as ValueRegionBox,ValueRegionBoxAdapter)
        const collection=region.optCollection.unwrap()
        const previous=collection.events.asArray().slice()
        positions.forEach((position,i)=>{
            const node=previous[i]
            const interpolation=interpolationAt(i)
            if(node){node.box.value.setValue(values[i]);node.interpolation=interpolation}
            else collection.createEvent({position,index:0,value:values[i],interpolation})
        })
        MetaData.store(region.box,values.map(Math.fround),rampOwner)
        unit.automationCollapsed.setValue(false)
        return ()=>{
            const points=collection.events.asArray()
            if(points.length!==positions.length||points.some((x,i)=>x.position!==positions[i]||
                Math.abs(x.value-values[i])>1e-5))throw Error('自动化已提交，节点回读不一致，请检查曲线。')
            return points.slice(offset).map(point=>param.valueMapping.y(point.value))
        }
    }
}

// Host-side discovery for ONE actual device. Do not serialize local references to a provider.
// Pass device-specific dynamic children explicitly, e.g. trusted Werkstatt parameters.
export function controlCandidates(project: Project, box: Box,
    children: ReadonlyArray<{path:string, field:Field}> = []) {
    if (!box.isAttached() || box.graph!==project.boxGraph) throw Error('WRONG_PROJECT')
    const seen=new Set<string>()
    const list:Array<{path:string, param:AutomatableParameterFieldAdapter | undefined}>=[]
    const visit=(field:Field, path:string) => {
        if (field.deprecated || field.graph!==project.boxGraph || !field.isAttached()) return
        if (field instanceof PrimitiveField) {
            if (!field.pointerRules.accepts.includes(Pointers.Automation)) return
            const key=field.address.toString()
            if (seen.has(key)) return
            seen.add(key)
            list.push({path, param:project.parameterFieldAdapters.opt(field.address).unwrapOrUndefined()})
        } else for (const sub of field.fields()) visit(sub,path+'.'+sub.fieldName)
    }
    for (const f of box.fields()) visit(f,f.fieldName)
    for (const child of children) visit(child.field,child.path)
    return list
}

// Low-level normalized write for a host-approved control only. Host owns selection,
// unit conversion, plugin flags, freeze/recording checks and revision gate.
// This operation never accepts a model-supplied object path, field id or executable.
export function prepareControlWrite(project:Project, param:AutomatableParameterFieldAdapter,
    unitValue:number, grant:(parameter:AutomatableParameterFieldAdapter)=>boolean) {
    if (!Number.isFinite(unitValue) || unitValue<0 || unitValue>1) throw Error('INVALID_VALUE')
    const base=param.getValue()
    const mapping=param.valueMapping
    const next=mapping.y(unitValue)
    if (typeof next!=='boolean' && !Number.isFinite(next)) throw Error('UNSUPPORTED_VALUE')
    const check=()=>{
        if (!grant(param)) throw Error('NOT_GRANTED')
        if (!param.field.isAttached() || project.parameterFieldAdapters.opt(param.address).unwrapOrUndefined()!==param ||
            param.valueMapping!==mapping || param.getValue()!==base || mapping.y(unitValue)!==next) throw Error('STALE')
        if (param.track.nonEmpty() || externallyDriven(param)) throw Error('EXTERNAL_CONTROL')
    }
    check()
    return {
        applyInsideEdit(){
            if (!project.boxGraph.inTransaction()) throw Error('EDIT_REQUIRED')
            check()
            param.setValue(next)
            const actual=param.getValue()
            if (actual!==next && !(typeof actual==='number' && Number.isFinite(actual) && typeof next==='number'
                && Math.abs(actual-next)<=1e-6*Math.max(1,Math.abs(next)))) throw Error('WRITE_MISMATCH')
            return {before:base, actual, readBack:()=>param.getValue()}
        }
    }
}
