import type {Project} from '@opendaw/studio-core'
import {liteTracks} from './lite-track-edit'

export type MixStep={track:number;field:'volume'|'panning'|'solo'|'mute';value:number}
export type MixPlan={kind:'mix';message:string;steps:MixStep[]}
export const isMixRequest=(text:string)=>/静音|独奏(?!曲|轨)|混音|声像|左移|右移|音量|推子|分贝|压低|调低|调高|响一点|平衡.{0,4}(音轨|乐器|声部)|\b(?:pan|mute|unmute|solo|volume|balance)\b|\d\s*db/i.test(text)&&
    !/生成|创作|写一段|重绘|重新演奏|重弹|改写|编曲|配一段|音符|分析|打开|效果器/i.test(text)
const fixed=(n:number)=>Math.round(n*100)/100
function category(label:string){
    const rules:[RegExp,string][]=[[/贝[斯司]|bass/i,'Bass'],[/吉他|guitar/i,'Guitar'],[/鼓|打击|drum|kick|snare/i,'Drums'],
        [/人声|主唱|vocal/i,'Vocal'],[/键盘|钢琴|piano|keys/i,'Piano'],[/弦乐|strings/i,'Strings'],[/合成|synth/i,'Synth']]
    return rules.find(([re])=>re.test(label))?.[1]??'Other'
}
// Keep the mapping to local channel IDs off the wire, including for multi-lane instruments.
export function mixSnapshot(p:Project,selection?:string){
    return liteTracks(p).slice(0,128).map(({id,unit,label},i)=>{
        const {mute,solo,volume,panning}=unit.box
        return {id,unit:unit.box,label,wire:{track:i+1,category:category(label),selected:selection===id,
            mute:mute.getValue(),solo:solo.getValue(),volume:fixed(Math.max(-96,volume.getValue())),panning:fixed(panning.getValue())}}
    })
}
export function prepareMix(p:Project,snapshot:ReturnType<typeof mixSnapshot>,steps:MixStep[]){
    const rows=steps.map(({track,field,value})=>{
        const target=snapshot[track-1]
        if(!target||!Number.isInteger(track)||!Number.isFinite(value))throw Error('混音方案中的轨号或参数无效。')
        const {unit,label}=target
        const prefix=String(track).padStart(2,'0')+' '+label+' · '
        if(field==='volume'&&value>=-96&&value<=6)
            return {unit,field,line:prefix+'音量 '+fixed(value)+' dB',apply:()=>unit.volume.setValue(fixed(value))}
        if(field==='panning'&&Math.abs(value)<=1)
            return {unit,field,line:prefix+'声像 '+(!value?'居中':(value>0?'右 ':'左 ')+Math.round(Math.abs(value)*100)+'%'),apply:()=>unit.panning.setValue(fixed(value))}
        if((field==='mute'||field==='solo')&&(value===0||value===1))
            return {unit,field,line:prefix+(value?'':'取消')+(field==='solo'?'独奏':'静音'),apply:()=>unit[field].setValue(!!value)}
        throw Error('混音参数超出了轨道范围。')
    })
    if(!rows.length||rows.length>128||rows.some((r,i)=>rows.slice(0,i).some(o=>o.unit===r.unit&&o.field===r.field)))
        throw Error('混音方案为空或包含重复通道设置。')
    return {preview:rows.map(r=>r.line).join('\n'),apply(){
        const now=mixSnapshot(p,snapshot.find(s=>s.wire.selected)?.id)
        if(snapshot.length!==now.length||now.some((n,i)=>n.id!==snapshot[i].id||n.unit!==snapshot[i].unit||
            n.label!==snapshot[i].label||JSON.stringify(n.wire)!==JSON.stringify(snapshot[i].wire)))throw Error('轨道或混音已变化，请重新生成方案。')
        p.editing.modify(()=>{for(const r of rows)r.apply()},true)
    }}
}
