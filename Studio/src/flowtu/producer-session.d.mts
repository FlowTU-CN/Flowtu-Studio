import type {ProducerMetrics,ProducerStereo,ProducerTrack} from './producer-engine.mjs'
import type {Note,Tone} from './commands'
export type Control={track:number,control:string,value:number}
export type Decision={
    action:'answer'|'hold'|'apply'|'accept'|'revise'
    message:string,heard:string,listener:string,planner:string,steps:Control[]
    cloud?:{tool:string,instrument:string,prompt:string,gainDb:number}|null
    midi?:{tone:Tone,notes:Note[],gainDb:number}|null
}
type Layer={id:string,role:string,channels:ProducerStereo,gainDb:number}
type Report={before:ProducerMetrics,after:ProducerMetrics,limitingDb:number,trimDb:number,problems:string[]}
type Input={goal:string,request:string,history:string,beats:number,context:string,available:string[],channels:unknown[]}
export function producerSession(opts:{
    input:Input,tracks:ProducerTrack[],bpm:number,focus?:ProducerStereo,overview?:ProducerStereo,
    borders?:[ProducerStereo,ProducerStereo],mix?:ProducerStereo,previewGlobal?:(steps:Control[])=>Promise<ProducerStereo>,
    decide:(payload:object)=>Promise<Decision>,makeLayers:(plan:Decision)=>Promise<Layer[]>,check:()=>void,progress:(s:string)=>void
}):Promise<{
    log:Decision[],history?:Report[],settings?:Control[],problems?:string[],
    candidate?:ProducerStereo,render?:{channels:ProducerStereo,accompaniment:ProducerStereo,original:ProducerStereo,metrics:ProducerMetrics}
}>
