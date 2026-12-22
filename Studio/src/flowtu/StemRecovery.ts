import {platformFetch} from './studio-transport.mjs'
import type {MusicReference,MusicStatus} from './generation-audio'
import {requestMurekaStems} from './music-separation.ts'

// A per-output refusal has a definite outcome. A time-out or quota error does
// not authorize another request, nor does a validation failure with HTTP 422.
export function rejectedStem(error:unknown){
    return error instanceof Error&&'status' in error&&error.status===422&&
        /^Lyria (未通过相似性检查|拒绝了该内容|未通过内容检查)/.test(error.message)
}
export type Separation=MusicStatus['separation']
export const canRecoverStems=(service:Separation)=>service?.provider==='Mureka'&&service.configured
export const recoveryFee='Lyria 拒绝的声部将用 Mureka 补齐，按首计费。'
export const recovering='正在用 Mureka 补齐缺少的声部…'
export const recovered='Mureka 已补齐'
export const incomplete='未能补齐'
export function recoveryParts(service:Separation,rejected:readonly string[],completed:readonly string[]){
    if(!service||!canRecoverStems(service))return []
    return [...new Set(rejected)].filter(part=>!completed.includes(part)&&
        (service.instruments.includes(part)||part==='Vocals'&&!service.instrumentalOnly))
}
// Build the reference lazily. Never serialize a Lyria parent, MIDI plan,
// parameters or signature into the separate Mureka request.
export async function recoverStems(service:Separation,rejected:readonly string[],completed:readonly string[],
    render:()=>Promise<MusicReference>,check:()=>void,signal:AbortSignal,progress:(text:string)=>void,send=platformFetch,after=check){
    const parts=recoveryParts(service,rejected,completed)
    if(!parts.length)return new Map<string,Blob>()
    const guard=()=>{signal.throwIfAborted();check()}
    guard()
    progress(recovering)
    const audio=await render()
    guard()
    const result=await requestMurekaStems({mimeType:audio.mimeType,data:audio.data},parts,
        AbortSignal.any([signal,AbortSignal.timeout(1800000)]),send,undefined,progress)
    signal.throwIfAborted()
    after()
    return result
}
