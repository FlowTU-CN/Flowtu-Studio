export type CloudProvider = 'lyria' | 'mureka'
export type CloudAction = 'layer' | 'separate' | 'extend' | 'replace' | 'inspire' | 'song' | 'remix' | 'melody' | 'sample' | 'isolate' | 'swap' | 'remove' | 'add-part' | 'edit'
export type CloudTool = {
    provider:CloudProvider
    action:CloudAction
    instrument?:string
    instruments?:readonly string[]
    prompt?:string
    lyrics?:string
    instrumental?:boolean
}
/** Local, caller-owned context. Do not populate this by spreading model output. */
export type CloudContext = {
    duration:number
    bpm:number
    key?:string
    guide?:string
    tracks?:readonly string[]
    reference?:Blob
    referenceDuration?:number
    instrumentalReference?:boolean
    /** A verified selection from StudioSource. Never populated by the planner. */
    branch?:{version:string,history:'signed'|'cloud',cutAt:number,duration:number}
    /** Seconds into the reference window, not an absolute DAW position. */
    editStart?:number
    allowAutoLyrics?:boolean
    hifi?:boolean
    signal?:AbortSignal
    submit:(provider:CloudProvider,input:import('./studio-quote-input').MusicDraft,signal:AbortSignal)=>Promise<Response>
}
export type CloudResult = {
    file:Blob
    /** Seconds to skip in the returned audio, before placing at the chosen anchor. */
    offset:number
    stems?:Map<string,Blob>
    version?:string
}
export const cloudCapabilities:Readonly<Record<CloudProvider,readonly CloudAction[]>>
export function requestsVocalLayer(request:string):boolean
export function runCloudTool(tool:CloudTool,context:CloudContext):Promise<CloudResult>
