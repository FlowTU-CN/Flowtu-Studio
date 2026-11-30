import {studioAuthHeaders} from './studio-auth.ts'

export type VideoAnalysisSegment = {start:number; end:number; shotDesc:string; scene:string; mood:string; hasSpeech:boolean; title:string; musicPrompt:string}
export type VideoAnalysisResult = {model:string; duration:number; segments:VideoAnalysisSegment[]}
type AnalysisState = {analysisKey:string; status:'running'|'succeeded'|'failed'; result?:VideoAnalysisResult; errorCode?:string}
export type VideoAnalysisReceipt = {accountId:string; videoSongKey:string; analysisKey:string; clientRequestId:string; replayed:boolean}
type Journal = {accountId:string; scope:string; file:string; videoSongKey:string; clientRequestId:string; analysisKey?:string; replayed?:boolean}
export type VideoAnalysisStage = 'upload'|'cloud'|'local'
const route='/api/e/me/studio/video-analysis', journalKey='flowtu.video-analysis.v1'
const memory=new Map<string,Journal>()

export class VideoAnalysisError extends Error {
    readonly code:string
    readonly status?:number
    constructor(code:string, message:string, status?:number) {super(message);this.code=code;this.status=status}
}
const messages:Record<string,string>={
    unauthorized:'Sign in on flowtu.cn to continue.', analysis_busy:'Video analysis is busy. Using local picture features.',
    analysis_unavailable:'Cloud video analysis is unavailable. Using local picture features.',
    analyze_failed:'Cloud video analysis failed. Using local picture features.',
    not_found:'The video analysis task was not found.', video_not_found:'The uploaded video was not found.',
    account_changed:'The signed-in account changed. Analyze the picture again.',
    invalid_response:'The video analysis service returned an invalid result.',
    timeout:'Cloud video analysis timed out. Using local picture features.'
}
const failure=(code:string,status?:number,message?:string)=>new VideoAnalysisError(code,messages[code]??message??'Video analysis request failed.',status)
const analysisKey=(key:unknown):key is string=>typeof key==='string' && /^va-[a-f\d]{16}$/.test(key)
function wait(ms:number,signal:AbortSignal) {
    signal.throwIfAborted()
    return new Promise<void>((resolve,reject)=>{
        const abort=()=>{clearTimeout(timer);reject(signal.reason)}
        const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms)
        signal.addEventListener('abort',abort,{once:true})
    })
}
async function request(path:string,init:RequestInit,signal:AbortSignal,task=false):Promise<any> {
    signal.throwIfAborted()
    const response=await fetch(path,{...init,credentials:'same-origin',cache:'no-store',
        headers:studioAuthHeaders(init.headers as Record<string,string>),signal:AbortSignal.any([signal,AbortSignal.timeout(init.body instanceof FormData ? 300000 : 20000)])})
    if (response.status===401) throw failure('unauthorized',401)
    const body=await response.json().catch(()=>undefined)
    // §4.4 contradicts §3.3: accept either envelope only for a valid failed task.
    if (response.ok && (body?.ok===true || task && body?.data?.status==='failed' && analysisKey(body.data.analysisKey))) return body.data
    throw failure(body?.error??'request_failed',response.status,body?.message)
}
const retryable=(e:unknown)=>!(e instanceof VideoAnalysisError) || e.status===429 || (e.status??0)>=500
async function retry<T>(action:()=>Promise<T>,signal:AbortSignal,interval:number):Promise<T> {
    for(let attempt=0;;attempt++) {
        try{return await action()}catch(e){signal.throwIfAborted();if(!retryable(e)||attempt>=2)throw e;await wait(interval*2**attempt,signal)}
    }
}

export async function videoAnalysisAccount(signal:AbortSignal):Promise<string> {
    const response=await fetch('/api/e/studio/projects',{credentials:'same-origin',cache:'no-store',headers:studioAuthHeaders(),signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])})
    if(response.status===401)throw failure('unauthorized',401)
    const body=await response.json().catch(()=>undefined)
    if(!response.ok||typeof body?.accountId!=='string'||!body.accountId)throw failure('analysis_unavailable',response.status)
    return body.accountId
}

export function parseVideoAnalysisResult(value:unknown):VideoAnalysisResult {
    const r=value as VideoAnalysisResult | undefined
    if(!r||r.model!=='omni-video-v1'||!Number.isFinite(r.duration)||r.duration<=0||!Array.isArray(r.segments)||!r.segments.length||r.segments.length>1000)throw failure('invalid_response')
    const text=(s:unknown,max:number)=>typeof s==='string'?s.trim().slice(0,max):''
    let previous=0,previousStart=-1
    const segments=r.segments.map(s=>{
        // Live omni results contain whole-second gaps (0–8, 9–20, …),
        // despite the documented adjacency guarantee. Keep raw times; the local
        // refinement layer uses ordered starts and the decoded video's duration.
        if(!s||!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.start<0||s.start<=previousStart||s.end<=s.start||s.end>r.duration+.1||Math.abs(s.start-previous)>3)throw failure('invalid_response')
        previousStart=s.start;previous=s.end
        return {start:s.start,end:s.end,shotDesc:text(s.shotDesc,1500),scene:text(s.scene,1500),mood:text(s.mood,100),hasSpeech:s.hasSpeech===true,
            title:text(s.title,64),musicPrompt:text(s.musicPrompt,500)}
    })
    if(Math.abs(previous-r.duration)>3)throw failure('invalid_response')
    return {model:r.model,duration:r.duration,segments}
}

export async function pollVideoAnalysis(key:string,options:{signal:AbortSignal; intervalMs?:number; timeoutMs?:number}):Promise<VideoAnalysisResult> {
    if(!analysisKey(key))throw failure('invalid_response')
    const timeout=AbortSignal.timeout(options.timeoutMs??300000),signal=AbortSignal.any([options.signal,timeout]),interval=options.intervalMs??3000
    try {
        for(let polls=0;;polls++) {
            const state:AnalysisState=await retry(()=>request(route+'/'+encodeURIComponent(key),{},signal,true),signal,interval)
            if(state?.analysisKey!==key)throw failure('invalid_response')
            if(state.status==='succeeded')return parseVideoAnalysisResult(state.result)
            if(state.status==='failed')throw failure('analyze_failed')
            if(state.status!=='running')throw failure('invalid_response')
            await wait(polls<4?interval:Math.max(interval,5000),signal)
        }
    } catch(e) {if(timeout.aborted&&!options.signal.aborted)throw failure('timeout');throw e}
}

function readJournal():Journal[] {
    try {const entries=JSON.parse(globalThis.localStorage?.getItem(journalKey)??'[]');return Array.isArray(entries)?entries.filter(e=>e&&typeof e.accountId==='string'&&typeof e.scope==='string'&&typeof e.file==='string'&&typeof e.videoSongKey==='string'&&typeof e.clientRequestId==='string'):[]}catch{return []}
}
function save(entry:Journal) {
    memory.set(entry.accountId+'\0'+entry.scope,entry)
    try {globalThis.localStorage?.setItem(journalKey,JSON.stringify([...readJournal().filter(e=>e.accountId!==entry.accountId||e.scope!==entry.scope),entry].slice(-100)))}catch{/* The in-memory receipt still avoids repeat uploads in this session. */}
}
function remove(entry:Journal) {
    memory.delete(entry.accountId+'\0'+entry.scope)
    try{globalThis.localStorage?.setItem(journalKey,JSON.stringify(readJournal().filter(e=>e.accountId!==entry.accountId||e.scope!==entry.scope)))}catch{/* Optional browser storage. */}
}

/** The multipart upload is not idempotent. Never automatically retry it. Later analysis retries reuse its receipt. */
export async function analyzeStudioVideo(file:File,options:{duration:number; scope:string; signal:AbortSignal; language:string; maxSceneSeconds:number;
    receipt?:VideoAnalysisReceipt; onStage?:(stage:VideoAnalysisStage)=>void; intervalMs?:number}):Promise<{result:VideoAnalysisResult; receipt:VideoAnalysisReceipt}> {
    const {signal}=options
    signal.throwIfAborted()
    if(file.size>500*1024*1024||options.duration>180||!Number.isFinite(options.duration)||options.duration<=0)
        throw failure('local_only',undefined,'Cloud analysis supports videos up to 500 MB and 180 seconds. Using local picture features.')
    if(!/\.(mp4|mov)$/i.test(file.name))throw failure('local_only',undefined,'Cloud analysis supports MP4 and MOV. Using local picture features.')
    const auth=studioAuthHeaders().Authorization
    const accountId=await videoAnalysisAccount(signal)
    const sameAccount=async()=>{
        if(studioAuthHeaders().Authorization!==auth||await videoAnalysisAccount(signal)!==accountId)throw failure('account_changed')
        signal.throwIfAborted()
    }
    const fingerprint=JSON.stringify([file.name,file.size,file.lastModified])
    const stored=memory.get(accountId+'\0'+options.scope)??readJournal().find(e=>e.accountId===accountId&&e.scope===options.scope)
    const receipt=options.receipt
    // Project archives carry this receipt across devices; it is never reused by another account.
    const cached=stored?.file===fingerprint ? stored : receipt?.accountId===accountId && analysisKey(receipt.analysisKey) && receipt.videoSongKey && receipt.clientRequestId
        ? {scope:options.scope,file:fingerprint,...receipt} : undefined
    let entry:Journal
    if(cached?.file===fingerprint)entry={...cached}
    else {
        options.onStage?.('upload')
        const body=new FormData();body.append('file',file)
        const data=await request('/api/e/me/upload-video',{method:'POST',body},signal)
        if(typeof data?.video?.songKey!=='string'||!data.video.songKey)throw failure('invalid_response')
        entry={accountId,scope:options.scope,file:fingerprint,videoSongKey:data.video.songKey,clientRequestId:crypto.randomUUID()}
        // Retain a known upload even if the account changed while it was in flight.
        save(entry)
    }
    await sameAccount()
    options.onStage?.('cloud')
    if(!entry.analysisKey) {
        let submitted
        try {submitted=await retry(()=>request(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
                clientRequestId:entry.clientRequestId,videoSongKey:entry.videoSongKey,language:options.language,maxSceneSeconds:Math.max(1,Math.floor(options.maxSceneSeconds))
            })},signal),signal,options.intervalMs??3000)
        } catch(e) {if(e instanceof VideoAnalysisError && e.code==='video_not_found')remove(entry);throw e}
        if(!analysisKey(submitted?.analysisKey))throw failure('invalid_response')
        entry.analysisKey=submitted.analysisKey;entry.replayed=submitted.replayed===true;save(entry)
    }
    let result:VideoAnalysisResult
    try {result=await pollVideoAnalysis(entry.analysisKey!,options)}catch(e){
        if(e instanceof VideoAnalysisError && ['analyze_failed','not_found','video_not_found'].includes(e.code)) {
            // A failed task's clientRequestId would replay the same failure forever.
            entry.clientRequestId=crypto.randomUUID();delete entry.analysisKey;save(entry)
        }
        throw e
    }
    if(Math.abs(result.duration-options.duration)>Math.max(3,options.duration*.02))throw failure('invalid_response')
    await sameAccount()
    return {result,receipt:{accountId,videoSongKey:entry.videoSongKey,analysisKey:entry.analysisKey!,clientRequestId:entry.clientRequestId,replayed:entry.replayed===true}}
}
