import type {Project} from '@opendaw/studio-core'
import type {AudioUnitBoxAdapter,AutomatableParameterFieldAdapter} from '@opendaw/studio-adapters'
import {controlCandidates,externallyDriven,prepareControlWrite,prepareRamp} from './ProjectControl'
import type {ControlRange} from './ControlRange'

type Parameter=AutomatableParameterFieldAdapter
type Spec={
    ref:string;path:string;min:number;max:number;value:number|null
    kind:'float'|'discrete'|'switch';unit?:string;choices?:{value:number;label:string}[]
}
type Device={track:number;device:string;instance:number;instances:number;params:Spec[]}
type Binding={
    unit:AudioUnitBoxAdapter;param:Parameter;mapping:Parameter['valueMapping'];base:unknown
    spec:Spec;device:Device;index:number
}
const invalid='数值不在该参数的有效范围内，请检查单位和选项。'
const stale='设备、轨道或参数已变更，请重新提交。'
const close=(a:number,b:number)=>a===b||Math.abs(a-b)<1e-6*Math.max(1,Math.abs(b))

function describe(param:Parameter,path:string,ref:string):Spec|undefined {
    const map=param.valueMapping
    const kind=typeof param.getValue()==='boolean'?'switch':map.floating()?'float':'discrete'
    const number=(v:unknown)=>typeof v==='boolean'?Number(v):typeof v==='number'?v:NaN
    const current=number(param.getValue())
    const low=number(map.y(0)),high=number(map.y(1))
    // openDAW's decibel mapping reserves exactly zero for minus infinity.
    // Use the lowest finite thousandth of a decibel that round-trips.
    const min=low===-Infinity?Math.ceil(map.y(1e-10)*1000)/1000:Math.min(low,high)
    const max=Math.max(low,high)
    if(!Number.isFinite(min)||!Number.isFinite(max)||!(min<max)||
        (!Number.isFinite(current)&&current!==-Infinity))return
    const spec:Spec={ref,path,min,max,kind,value:current===-Infinity?null:current}
    if(kind==='discrete'&&Number.isInteger(min)&&Number.isInteger(max)&&max-min<=32){
        const choices=[]
        for(let value=min;value<=max;value++){
            try{
                if(map.y(map.x(value))===value)choices.push({value,label:String(param.stringMapping.x(value).value).slice(0,48)})
            }catch{/* sparse native value set */}
        }
        if(choices.length&&(choices.some(c=>c.label!==String(c.value))||choices.length!==max-min+1))spec.choices=choices
    }
    // Read the base unit at one, avoiding UI prefix changes such as kHz.
    if(kind==='float'){
        const unit=param.stringMapping.x(1).unit
        if(unit)spec.unit=unit==='%'?'fraction':unit.slice(0,24)
    }
    return spec
}

function chain(unit:AudioUnitBoxAdapter){
    const input=unit.inputAdapter.unwrapOrUndefined()
    return [...(unit.audioEffects.unwrapOrUndefined()?.adapters()??[]),
        ...(input?.type==='instrument'?[input]:[]),...(unit.midiEffects.unwrapOrUndefined()?.adapters()??[])]
}

export function controlCatalog(p:Project,targets:{track:number;unit:AudioUnitBoxAdapter}[]){
    const bindings=new Map<string,Binding>(),controls:Device[]=[]
    let remaining=26000
    for(const {track,unit} of targets){
        if(p.audioUnitFreeze.isFrozen(unit))continue
        const devices=chain(unit)
        for(const [index,{box}] of devices.entries()){
            if(/Wclap|Werkstatt|Script/i.test(box.name))continue
            const same=devices.filter(d=>d.box.name===box.name)
            const device:Device={track,device:box.name.replace(/DeviceBox$/,''),instance:same.findIndex(d=>d.box===box)+1,
                instances:same.length,params:[]}
            remaining-=JSON.stringify(device).length
            for(const {path,param} of controlCandidates(p,box)){
                if(!param||externallyDriven(param)||param.optTracks().unwrapOrUndefined()!==unit.tracks)continue
                const spec=describe(param,path,'p'+(bindings.size+1))
                if(!spec)continue
                remaining-=JSON.stringify(spec).length+1
                if(remaining<0)break
                device.params.push(spec)
                bindings.set(spec.ref,{unit,param,mapping:param.valueMapping,base:param.getValue(),spec,device,index})
            }
            if(device.params.length)controls.push(device)
            if(remaining<0)return {bindings,controls}
        }
    }
    return {bindings,controls}
}

function normalize(param:Parameter,value:number,spec?:Spec){
    if(!Number.isFinite(value)||spec&&(value<spec.min||value>spec.max||
        spec.choices&&!spec.choices.some(c=>c.value===value)))throw Error(invalid)
    if(spec?.kind==='switch'&&value!==0&&value!==1||
        spec?.kind==='discrete'&&!spec.choices&&!Number.isInteger(value))throw Error(invalid)
    const target=typeof param.getValue()==='boolean'?!!value:value
    const map=param.valueMapping
    let x:number
    try{x=map.x(target)}catch{throw Error(invalid)}
    if(!Number.isFinite(x)||x<0||x>1||!close(Number(map.y(x)),value))throw Error(invalid)
    return x
}

export type Prepared=()=>()=>string
function printed(param:Parameter,value:number|boolean){
    const shown=param.stringMapping.x(value)
    return [shown.value,shown.unit].filter(Boolean).join(' ')
}
export function draw(p:Project,unit:AudioUnitBoxAdapter,param:Parameter,range:ControlRange,
    from:number,to:number,label:string,spec?:Spec):Prepared{
    if(!spec&&[from,to].some(value=>param===unit.namedParameter.volume?value< -96||value>6:Math.abs(value)>1))
        throw Error(invalid)
    const convert=(value:number)=>param===unit.namedParameter.volume&&value===-96?0:normalize(param,value,spec)
    const a=convert(from),b=convert(to)
    if(!param.valueMapping.floating()&&a!==b)throw Error('离散选项只能设定固定值。')
    let apply:ReturnType<typeof prepareRamp>
    try{apply=prepareRamp(p,unit,param,range.start,range.end,a,b)}catch{
        throw Error('无法安全写入该范围，请检查已有自动化、调制、冻结状态与选区长度。')
    }
    return ()=>{
        const read=apply()
        return ()=>{
            const [start,end,base]=read()
            return label+' '+printed(param,start)+' → '+printed(param,end)+' · 恢复 '+printed(param,base)
        }
    }
}

export function controlEdit(p:Project,unit:AudioUnitBoxAdapter,binding:Binding,range:ControlRange|undefined,
    from:number,to:number):Prepared{
    const {param,mapping,base,spec,device,index}=binding
    const valid=()=>{
        const devices=chain(unit)
        return unit===binding.unit&&unit.box.isAttached()&&!p.audioUnitFreeze.isFrozen(unit)&&
            devices[index]?.box===param.field.box&&devices.filter(d=>d.box.name===param.field.box.name).length===device.instances&&
            param.field.isAttached()&&param.getValue()===base&&param.valueMapping===mapping
    }
    if(!valid())throw Error(stale)
    const label=device.device+' #'+device.instance+' · '+spec.path
    if(range)return draw(p,unit,param,range,from,to,label,spec)
    if(param.track.nonEmpty()||externallyDriven(param))throw Error('该参数已有自动化或外部控制，请先检查。')
    const edit=prepareControlWrite(p,param,normalize(param,to,spec),q=>q===param&&valid())
    return ()=>{
        const {readBack,actual}=edit.applyInsideEdit()
        return ()=>{
            const value=readBack()
            if(value!==actual)throw Error('参数已提交，回读值有变化，请核对该设备。')
            return label+' '+printed(param,value)
        }
    }
}
