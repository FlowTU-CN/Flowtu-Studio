import type {ChordPoint} from './StudioChordTrack'
import {keyName} from './StudioConductor'

export type HarmonyScope='选区'|'全曲'|'同段合奏'
export type HarmonyOrigin={
    engine:'platform'|'local-audio'|'local-midi'
    scope:HarmonyScope
    detector?:string
}
export type HarmonyResult={
    detected:ChordPoint[]
    key:string
    chordOrigin?:HarmonyOrigin
    keyOrigin?:HarmonyOrigin
}

type Range={start:number,end:number,area:{start:number,end:number}}
const record=(value:unknown):value is Record<string,unknown>=>
    typeof value==='object'&&value!==null&&!Array.isArray(value)
const name=(value:unknown)=>typeof value==='string'?value.replace(/\s+/g,' ').trim()||undefined:undefined

// Resolve collisions *after* rounding to musical ticks. At an identical onset
// prefer the longest span, then the first response. Never bridge silent gaps.
export function normalizeHarmony(points:ChordPoint[],start:number,end:number){
    const sorted=points.map(p=>({name:p.name,at:Math.max(start,p.at),end:Math.min(end,p.end??end)}))
        .filter(p=>p.end>p.at).sort((a,b)=>a.at-b.at||b.end-a.end)
    const result:typeof sorted=[]
    for(const [i,point] of sorted.entries()){
        if(i&&point.at===sorted[i-1].at)continue
        const last=result.at(-1)
        if(last&&last.end>=point.at){
            if(last.name===point.name){
                last.end=Math.max(last.end,point.end)
                continue
            }
            last.end=point.at
        }
        result.push(point)
    }
    return result
}

export function platformHarmony(value:unknown,range:Range,secondsToTick:(s:number)=>number,scope:HarmonyScope):HarmonyResult{
    if(!record(value)||!Array.isArray(value.chords))throw Error('平台返回的和弦数据格式异常。')
    const {start,end,area}=range
    // Backend times are relative to the rendered clip. Convert each boundary
    // independently so tempo changes inside a chord preserve its duration.
    const at=(seconds:number)=>Math.max(start,Math.min(end,Math.round(secondsToTick(area.start+seconds))))
    const segments:ChordPoint[]=[]
    for(const segment of value.chords){
        if(!record(segment)||typeof segment.label!=='string'||typeof segment.start!=='number'||typeof segment.end!=='number')
            throw Error('平台返回的和弦片段格式异常。')
        const label=segment.label.trim()
        if(!label||label==='N'||label==='X'||!Number.isFinite(segment.start)||!Number.isFinite(segment.end))continue
        const from=Math.max(0,segment.start),until=Math.min(area.end-area.start,segment.end)
        if(until<=from)continue
        const left=at(from),right=at(until)
        if(right>left)segments.push({name:label,at:left,end:right})
    }
    const detected=normalizeHarmony(segments,start,end)
    const t=value.tonality
    const key=record(t)&&typeof t.root==='string'&&/^[A-G][#♯b♭]?$/.test(t.root)&&
        (t.mode==='minor'||t.mode==='major'||t.mode===undefined)?keyName(t.root+(t.mode==='minor'?'m':'')):''
    const origin=(detector:unknown):HarmonyOrigin=>({engine:'platform',scope,detector:name(detector)})
    return {detected,key,chordOrigin:detected.length?origin(value.detector):undefined,keyOrigin:key?origin(value.keyDetector):undefined}
}

export function originLabel(origin:HarmonyOrigin){
    const engine=origin.engine==='platform'?origin.detector??'平台分析':
        origin.engine==='local-midi'?'StudioHarmony · 本地 MIDI 分析':'StudioHarmony · 本地基础分析'
    return origin.scope+' · '+engine
}

export function harmonySources({chordOrigin,keyOrigin,key}:HarmonyResult){
    return [chordOrigin&&'和弦来自'+originLabel(chordOrigin),
        keyOrigin&&'调号 '+key+' 来自'+originLabel(keyOrigin)].filter(Boolean).join('\n')
}

export function harmonyOutcome(result:HarmonyResult,previous:ChordPoint[],next:ChordPoint[]|undefined,
                               count:number,protectedCount:number,previousKey:string,replace=false){
    const writeChords=!!next&&(next.length!==previous.length||next.some((point,i)=>{
        const old=previous[i]
        return old.at!==point.at||old.name!==point.name||old.end!==point.end||old.analysis!==point.analysis
    }))
    const writeKey=!!result.key&&result.key!==previousKey
    const summary=[
        writeChords?(replace?'已替换 ':'已写入 ')+count+' 段和弦':next?'和弦未变化':'原和弦轨已保留',
        protectedCount&&'保留 '+protectedCount+' 段手改和弦',
        writeKey?'已更新调号 '+result.key:result.key?'调号未变化':'原调号已保留',
        (writeChords||writeKey)&&'可撤销'
    ].filter(Boolean).join(' · ')
    return {writeChords,writeKey,message:summary+'\n'+harmonySources(next?result:{...result,chordOrigin:undefined})}
}

// An empty primary result has no evidence to retain. Do not replace the
// selected performance with unrelated chords from a wider mix.
export function missingHarmony(result:HarmonyResult){
    if(result.detected.length)return result.key?undefined:'调号'
    return result.key?'和弦':undefined
}

export function fillMissing(primary:HarmonyResult,extra:HarmonyResult):HarmonyResult{
    return {
        detected:primary.detected.length?primary.detected:extra.detected,
        chordOrigin:primary.detected.length?primary.chordOrigin:extra.chordOrigin,
        key:primary.key||extra.key,
        keyOrigin:primary.key?primary.keyOrigin:extra.keyOrigin
    }
}
