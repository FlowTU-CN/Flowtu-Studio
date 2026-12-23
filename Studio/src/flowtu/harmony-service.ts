import {analysisEndpoint,platformFetch} from './studio-transport.mjs'

export type HarmonyEngine='platform'|'local-audio'|'local-midi'
type Unavailable=(reason:string,retry:boolean)=>Promise<'local'|'retry'>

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
        response=await platformFetch(analysisEndpoint+'status',{signal,cache:'no-store'})
    }catch{
        signal.throwIfAborted()
        return '无法连接平台和声服务，请检查网络。'
    }
    signal.throwIfAborted()
    checkHarmonyAccess({status:response.status,retryAfter:response.headers.get('Retry-After')},limit)
    if(!response.ok)return '平台和声服务异常（HTTP '+response.status+'）。'
    const invalid='平台和声服务状态响应异常。'
    if(response.headers.get('content-type')?.includes('text/html'))return invalid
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
        const reason=await probe(signal,limit)
        check()
        if(!reason)return 'platform'
        const decision=await unavailable(reason,true)
        check()
        if(decision==='local')return 'local-audio'
    }
}
