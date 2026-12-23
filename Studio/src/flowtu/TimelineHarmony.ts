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
const name=(value:unknown)=>typeof value==='string'?value.trim()||undefined:undefined

export function platformHarmony(value:unknown,range:Range,secondsToTick:(s:number)=>number,scope:HarmonyScope):HarmonyResult{
    if(!record(value)||!Array.isArray(value.chords))throw Error('平台返回的和弦数据格式异常。')
    const {start,end,area}=range
    // Backend times are relative to the rendered clip. Convert each boundary
    // independently so tempo changes inside a chord preserve its duration.
    const at=(seconds:number)=>Math.max(start,Math.min(end,Math.round(secondsToTick(area.start+seconds))))
    const detected:ChordPoint[]=[]
    for(const segment of value.chords){
        if(!record(segment)||typeof segment.label!=='string'||typeof segment.start!=='number'||typeof segment.end!=='number')
            throw Error('平台返回的和弦片段格式异常。')
        const label=segment.label.trim()
        if(!label||label==='N'||label==='X'||!Number.isFinite(segment.start)||!Number.isFinite(segment.end))continue
        const from=Math.max(0,segment.start),until=Math.min(area.end-area.start,segment.end)
        if(until<=from)continue
        const left=at(from),right=at(until)
        if(right>left)detected.push({name:label,at:left,end:right})
    }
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
