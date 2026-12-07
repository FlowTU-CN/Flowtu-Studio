import {studioAuthHeaders} from './studio-auth'
import {analysisSampleRate, analysisWavDuration} from './analysis-wav'

// Keep the product-ext wire contract at this boundary.
export type AudioAnalysisSpec = {kind:'chords'|'tempo'|'bpm_detection'} |
    {kind:'midi';mode:'direct'|'stems'} | {kind:'stem_separation';model:'htdemucs'|'htdemucs-jx'}
export type AnalysisStatus = 'queued'|'running'|'succeeded'|'failed'|'cancelled'
export type AnalysisTask<T = unknown> = {
    analysisKey:string;status:AnalysisStatus;kind?:AudioAnalysisSpec['kind'];mode?:string;model?:string
    queuePosition?:number;stage?:string;completed?:number;total?:number;result?:T;errorCode?:string;message?:string
}
export type AnalysisCapability = {
    kind:AudioAnalysisSpec['kind'];enabled:boolean;mode?:string;model?:string;models?:string[]
    maxDurationSeconds?:number;minSampleRate?:number
}
// Normalized capability data shared by the menus and upload flow.
export type AnalysisCapabilities = {capabilities:AnalysisCapability[];limits?:{
    maxAudioBytes?:number;maxDurationSeconds?:number;pollIntervalMs?:number;maxWaitSeconds?:number
}}
export class AudioAnalysisError extends Error {
    constructor(message:string, readonly status?:number, readonly code?:string) {super(message)}
}
const root='/api/e/me/studio'
const abortError=()=>new DOMException('Audio analysis cancelled.','AbortError')
const aborted=(signal?:AbortSignal)=>{if(signal?.aborted)throw signal.reason??abortError()}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0
const bounded=(value:number|undefined,fallback:number,min:number,max:number)=>positive(value)?Math.max(min,Math.min(max,value)):fallback
async function call<T>(path:string,init:RequestInit={}):Promise<T> {
    const response=await fetch(root+path,{...init,credentials:'same-origin',
        headers:studioAuthHeaders(init.headers as Record<string,string>),signal:init.signal??AbortSignal.timeout(20000)})
    const body:unknown=await response.json().catch(()=>undefined)
    if(response.ok&&object(body)&&body.ok===true&&body.data!==undefined)return body.data as T
    const detail=object(body)?body:undefined
    throw new AudioAnalysisError(typeof detail?.message==='string'?detail.message:'Audio analysis request failed (HTTP '+response.status+').',
        response.status,typeof detail?.error==='string'?detail.error:undefined)
}
export async function fetchAnalysisCapabilities(signal?:AbortSignal):Promise<AnalysisCapabilities> {
    const data=await call<unknown>('/analysis-capabilities',{signal})
    const unsupported=()=>new AudioAnalysisError('The analysis capability response is not supported.',undefined,'invalid_capabilities')
    if(!object(data))throw unsupported()
    // product-ext publishes kinds and upload limits. Older mocks used capabilities.
    const capabilities=data.kinds??data.capabilities
    if(!Array.isArray(capabilities)||capabilities.some(c=>!object(c)||typeof c.kind!=='string'||typeof c.enabled!=='boolean'||
        c.models!==undefined&&(!Array.isArray(c.models)||c.models.some(model=>typeof model!=='string'))))throw unsupported()
    const upload=object(data.upload)?data.upload:{}
    if(upload.contentType!==undefined&&upload.contentType!=='audio/wav')throw unsupported()
    const limits=object(data.limits)?data.limits:{}
    const firstPositive=(...values:unknown[])=>values.find(positive)
    return {capabilities:capabilities as AnalysisCapability[],limits:{
        maxAudioBytes:firstPositive(upload.maxBytes,limits.maxAudioBytes),
        maxDurationSeconds:firstPositive(upload.maxDurationSeconds,limits.maxDurationSeconds),
        pollIntervalMs:firstPositive(limits.pollIntervalMs),
        maxWaitSeconds:firstPositive(limits.maxRunSeconds,limits.maxWaitSeconds)
    }}
}
const analysisMode=(spec:AudioAnalysisSpec)=>spec.kind==='midi'?spec.mode:'direct'
const enabledCapability=(caps:AnalysisCapabilities,spec:AudioAnalysisSpec)=>caps.capabilities.find(c=>
    c.enabled&&c.kind===spec.kind&&
    (!positive(c.minSampleRate)||c.minSampleRate<=analysisSampleRate)&&
    (c.mode??(c.kind==='midi'?undefined:'direct'))===analysisMode(spec)&&
    (spec.kind!=='stem_separation'||c.kind==='stem_separation'&&(c.model===spec.model||c.models?.includes(spec.model))))
export const analysisEnabled=(caps:AnalysisCapabilities,spec:AudioAnalysisSpec):boolean=>!!enabledCapability(caps,spec)
function validateSpec(spec:AudioAnalysisSpec) {
    if(!['chords','tempo','midi','stem_separation','bpm_detection'].includes(spec.kind)||
        spec.kind==='midi'&&!['direct','stems'].includes(spec.mode)||
        spec.kind==='stem_separation'&&!['htdemucs','htdemucs-jx'].includes(spec.model))
        throw new AudioAnalysisError('Unknown audio analysis type.',undefined,'invalid_spec')
}
function validateTask<T>(task:AnalysisTask<T>,key?:string):AnalysisTask<T> {
    if(!task||typeof task.analysisKey!=='string'||!/^aa-[a-zA-Z0-9_-]+$/.test(task.analysisKey)||
        key&&task.analysisKey!==key||!['queued','running','succeeded','failed','cancelled'].includes(task.status))
        throw new AudioAnalysisError('The analysis service returned an invalid task.',undefined,'invalid_task')
    return task
}
const delay=(ms:number,signal:AbortSignal)=>new Promise<void>((resolve,reject)=>{
    aborted(signal)
    const stop=()=>{clearTimeout(timer);signal.removeEventListener('abort',stop);reject(signal.reason??abortError())}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},ms)
    signal.addEventListener('abort',stop,{once:true})
})
const retryable=(error:unknown)=>!(error instanceof AudioAnalysisError)||error.status===429||!!error.status&&error.status>=500
async function retry<T>(action:()=>Promise<T>,signal:AbortSignal,wait:(ms:number,signal:AbortSignal)=>Promise<void>):Promise<T> {
    for(let i=0;;i++){
        aborted(signal)
        try{return await action()}catch(error){
            aborted(signal)
            if(i>=2||!retryable(error))throw error
            await wait(500*2**i,signal)
        }
    }
}
export async function cancelAudioAnalysis(key:string,headers?:Record<string,string>):Promise<void> {
    // A cancelled run's signal must not prevent the best-effort DELETE.
    await call('/audio-analyses/'+encodeURIComponent(key),{method:'DELETE',headers,keepalive:true,signal:AbortSignal.timeout(10000)})
}
export async function fetchAudioAnalysis<T>(key:string,signal?:AbortSignal):Promise<AnalysisTask<T>> {
    return validateTask(await call<AnalysisTask<T>>('/audio-analyses/'+encodeURIComponent(key),{signal}),key)
}
export type RunAnalysisOptions = {
    signal:AbortSignal;capabilities?:AnalysisCapabilities;clientRequestId?:string;durationSeconds?:number
    valid?:()=>boolean;onState?:(task:AnalysisTask)=>void;onPhase?:(phase:'uploading'|'submitting')=>void
    // Deterministic timing for tests; production uses abortable wall-clock waits.
    wait?:(ms:number,signal:AbortSignal)=>Promise<void>
}
export async function runAudioAnalysis<T>(spec:AudioAnalysisSpec,wav:Blob|ArrayBuffer,options:RunAnalysisOptions):Promise<T> {
    validateSpec(spec)
    const lifecycle=new AbortController(),signal=AbortSignal.any([options.signal,lifecycle.signal]),wait=options.wait??delay
    const headers=studioAuthHeaders()
    let key:string|undefined,terminal=false,cancelSent=false
    const cancel=()=>{if(key&&!terminal&&!cancelSent){cancelSent=true;void cancelAudioAnalysis(key,headers).catch(()=>{})}}
    const leave=()=>{lifecycle.abort();cancel()}
    const check=()=>{aborted(signal);if(options.valid&&!options.valid())throw new AudioAnalysisError('The analysis context changed.',undefined,'stale_context')}
    check()
    const caps=options.capabilities??await fetchAnalysisCapabilities(signal)
    check()
    const capability=enabledCapability(caps,spec)
    if(!capability)throw new AudioAnalysisError('This audio analysis is not available.',undefined,'unavailable')
    const bytes=wav instanceof Blob?wav.size:wav.byteLength
    if(!bytes||bytes>bounded(caps.limits?.maxAudioBytes,512*1024*1024,44,512*1024*1024))
        throw new AudioAnalysisError('The selected audio exceeds the upload limit.',undefined,'audio_too_large')
    const duration=await analysisWavDuration(wav)
    check()
    const maxDuration=Math.min(bounded(caps.limits?.maxDurationSeconds,3600,.001,3600),
        bounded(capability.maxDurationSeconds,3600,.001,3600))
    if(duration>maxDuration||options.durationSeconds!==undefined&&(!positive(options.durationSeconds)||options.durationSeconds>maxDuration))
        throw new AudioAnalysisError('The selected audio exceeds the duration limit.',undefined,'audio_too_long')
    signal.addEventListener('abort',cancel,{once:true})
    globalThis.addEventListener?.('pagehide',leave,{once:true})
    try {
        options.onPhase?.('uploading')
        // Upload has no idempotency contract. Do not retry it automatically.
        const audio=await call<{audioKey:string}>('/analysis-audios',{method:'POST',headers:{'Content-Type':'audio/wav'},body:wav,signal})
        check()
        if(!audio||typeof audio.audioKey!=='string'||!/^au-[a-zA-Z0-9_-]+$/.test(audio.audioKey))
            throw new AudioAnalysisError('The service did not return an audio key.',undefined,'invalid_audio')
        const request=JSON.stringify({...spec,mode:analysisMode(spec),audioKey:audio.audioKey,
            clientRequestId:options.clientRequestId??crypto.randomUUID()})
        options.onPhase?.('submitting')
        // Do not abort the small submission response: if cancellation races with
        // acceptance we still need its key to DELETE the created server task.
        let state=validateTask(await retry(()=>call<AnalysisTask<T>>('/audio-analyses',{
            method:'POST',headers:{'Content-Type':'application/json'},body:request,signal:AbortSignal.timeout(20000)
        }),signal,wait))
        key=state.analysisKey
        const timeout=bounded(caps.limits?.maxWaitSeconds,1200,1,3600)*1000,deadline=Date.now()+timeout
        const maxChecks=Math.ceil(timeout/
            bounded(caps.limits?.pollIntervalMs,3000,250,30000))+1
        for(let n=0;n<maxChecks;n++){
            terminal=['succeeded','failed','cancelled'].includes(state.status)
            check()
            options.onState?.(state)
            if(state.status==='succeeded'){
                if(state.result===undefined)throw new AudioAnalysisError('The task completed without a result.',undefined,'invalid_result')
                check();return state.result
            }
            if(state.status==='failed')throw new AudioAnalysisError(state.message??'Audio analysis failed.',undefined,state.errorCode??'analysis_failed')
            if(state.status==='cancelled')throw abortError()
            if(Date.now()>=deadline)break
            await wait(bounded(caps.limits?.pollIntervalMs,3000,250,30000),signal)
            check()
            state=await retry(()=>fetchAudioAnalysis<T>(key!,signal),signal,wait)
        }
        throw new AudioAnalysisError('Audio analysis timed out.',undefined,'analysis_timeout')
    } finally {
        signal.removeEventListener('abort',cancel)
        globalThis.removeEventListener?.('pagehide',leave)
        // Any exit before a terminal state retires the server work, including
        // stale project/selection and polling failures.
        cancel()
    }
}
