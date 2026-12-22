import type {Control} from './producer-session.mjs'
export function checkConsoleRequest(request:string,channels:{role:string,id:number}[],steps:Control[]):void
import type {mixSnapshot} from './StudioMixPlan'
type Rows=ReturnType<typeof mixSnapshot>
export type MixReceipt={id:string,control:string,value:number,after?:number|boolean}[]
export type Recalled={id:string,track:number,gainDb?:number}
export function rememberConsole(settings:Control[],rows:Rows):MixReceipt
export function recallConsole(text:string,last:MixReceipt,rows:Rows):Recalled|undefined
export function checkReference(binding:Recalled|undefined,steps:Control[]):void
export function requestsWhole(text:string):boolean
export function localOnly(text:string):boolean
