import {isPortalOrigin} from './studio-transport.mjs'
import {analysisStatus} from './analysis/analysis-jobs.ts'

export type HarmonyEngine='platform'|'local-audio'|'local-midi'
type Unavailable=(reason:string,retry:boolean)=>Promise<'local'|'retry'>

// Each upload has its own total budget. Only NDJSON starts the inactivity
// clock, since a JSON response can legitimately be silent during inference.
const deadlines={status:15_000,analysis:600_000,idle:90_000}
export async function withHarmonyDeadline<T>(parent:AbortSignal,kind:'status'|'analysis',
    run:(signal:AbortSignal,onData:()=>void)=>Promise<T>):Promise<T>{
    parent.throwIfAborted()
    const controller=new AbortController(),{signal}=controller
    const cancel=()=>controller.abort(parent.reason)
    const timeout=(message:string)=>controller.abort(new DOMException(message,'TimeoutError'))
    const total=setTimeout(()=>timeout(kind==='status'?'平台和声服务检查超时。':'平台和声分析超时。'),kind==='analysis'&&isPortalOrigin()?45*60_000:deadlines[kind])
    let idle:ReturnType<typeof setTimeout>|undefined
    const onData=()=>{
        if(signal.aborted)return
        clearTimeout(idle)
        idle=setTimeout(()=>timeout('平台和声分析长时间未返回数据。'),deadlines.idle)
    }
    parent.addEventListener('abort',cancel,{once:true})
    let rejectAbort:()=>void
    const aborted=new Promise<never>((_,reject)=>{
        rejectAbort=()=>reject(signal.reason)
        signal.addEventListener('abort',rejectAbort,{once:true})
    })
    try{
        return await Promise.race([run(signal,onData),aborted])
    }finally{
        clearTimeout(total)
        clearTimeout(idle)
        signal.removeEventListener('abort',rejectAbort!)
        parent.removeEventListener('abort',cancel)
    }
}

export function retryDeadline(header:string|null){
    if(!header)return 0
    const time=/^\d+$/.test(header)?Date.now()+Number(header)*1000:Date.parse(header)
    return Number.isFinite(time)?time:0
}

export function rateLimitMessage(until:number){
    const seconds=Math.ceil((until-Date.now())/1000)
    return seconds>0?'请求过于频繁，请在 '+seconds+' 秒后再试。':'请求过于频繁，请稍后再试。'
}

// Authentication, permission and rate limits stop the whole run, including
// a secondary mix. A user can retry only a failed capability check.
export function checkHarmonyAccess(error:unknown,limit:(until:number)=>void){
    const {status,retryAfter}=(error??{}) as {status?:number,retryAfter?:string}
    if(status===401)throw Error('登录已失效，请重新登录后分析和声。')
    if(status===403)throw Error('当前账号无权使用平台和声分析。')
    if(status===429){
        const until=retryDeadline(retryAfter??null)
        limit(until)
        throw Error(rateLimitMessage(until))
    }
}

async function probe(signal:AbortSignal,limit:(until:number)=>void){
    let response:Response
    try{
        response=await analysisStatus(signal)
    }catch(error){
        checkHarmonyAccess(error,limit)
        signal.throwIfAborted()
        return '无法连接平台和声服务，请检查网络。'
    }
    signal.throwIfAborted()
    const invalid='平台和声服务状态响应异常。'
    if(!response.ok||response.headers.get('content-type')?.includes('text/html')){
        void response.body?.cancel().catch(()=>{})
        checkHarmonyAccess({status:response.status,retryAfter:response.headers.get('Retry-After')},limit)
        return response.ok?invalid:'平台和声服务异常（HTTP '+response.status+'）。'
    }
    let status
    try{status=await response.json()}catch{
        signal.throwIfAborted()
        return invalid
    }
    const ready=status?.['chord-analysis']
    if(ready===true)return
    return ready===false?'平台和声服务尚未就绪。':invalid
}

export async function chooseHarmonyEngine(options:{
    audio:boolean,host:boolean,signal:AbortSignal,check:()=>void,checking:()=>void,
    limit:(until:number)=>void,unavailable:Unavailable
}):Promise<HarmonyEngine>{
    const {audio,host,signal,check,checking,limit,unavailable}=options
    check()
    if(!audio)return 'local-midi'
    if(!host){
        await unavailable('当前站点未启用平台和声分析。',false)
        check()
        return 'local-audio'
    }
    for(;;){
        checking()
        const reason=await withHarmonyDeadline(signal,'status',s=>probe(s,limit)).catch(e=>{
            signal.throwIfAborted()
            if(e?.name==='TimeoutError')return e.message as string
            throw e
        })
        check()
        if(!reason)return 'platform'
        const decision=await unavailable(reason,true)
        check()
        if(decision==='local')return 'local-audio'
    }
}
