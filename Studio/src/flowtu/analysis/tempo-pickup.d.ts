import type {SignatureTrackAdapter} from '@opendaw/studio-adapters'
export function pickupPlan(track:SignatureTrackAdapter,anchor:number,onset:number,pickup:number,bpm:number,n:number,d:number):{
    start:number;firstBeat:number;downbeat:number;meters:{tick:number;n:number;d:number}[];from:number
}
export function withFirstDownbeat<T extends {beats:number[],downbeats:number[],meters:{time:number}[],tempos:{time:number}[]}>(analysis:T,target:number,duration:number):T
