import {studioFetch, readStudioJson, StudioSessionError} from './studio-api.ts'
import {platformVersion, quoteInput, referenceForm, resourceId, type MusicDraft, type Provider, type QuoteInput} from './studio-quote-input.ts'
import {askMusicPermission, musicAction, type Price} from './studio-quote-dialog.ts'

const me='/api/e/me/', quotes=me+'studio/quotes'
const orderPath=(id:string)=>quotes+'/'+resourceId(id)
const historyKey='flowtu.studio.music-orders.v1'
const terminalErrors=['failed','rejected','expired','cancelled','canceled']
const processing=['pending','queued','accepted','submitted','running','processing','generating']
const messages:Record<string,string>={
    studio_lyrics_failed:'自动写词失败，歌曲未提交。请按原报价核对暂扣积分的释放状态。',
    price_changed:'价格已变动，请重新报价。',insufficient_credits:'可用积分不足。',
    settlement_unknown:'积分结算待核对，请勿重复提交。',lyria_version_missing:'当前账号无法读取此 Lyria 原版。',
    lyria_content_policy:'Lyria 未通过内容检查，请核对素材。',lyria_similarity:'Lyria 未通过相似性检查，请核对素材授权。',
    mureka_stem_missing:'未检测到所选声部。',mureka_separation_failed:'Mureka 分轨失败，请核对素材。'
}
type Step={step:number,kind:string,status:string,songKey?:string,lyrics?:string,errorCode?:string}
type Order={executionId:string,quoteId:string,kind:string,provider:Provider}
type Quote=Order & Omit<Price,'steps'> & {status:string,steps:Step[],expiresAt?:string,errorCode?:string}
type Catalog={studioV1?:{providers?:{provider:string,enabled:boolean,kinds?:string[],compositeKinds?:string[],hifi?:boolean}[]}}
export type QuoteOptions={progress?:(message:string)=>void,check?:()=>void,onLyrics?:(lyrics:string)=>void}
type Failure=Error & {status?:number,code?:string,terminal?:boolean}

function failure(message:string,status:number,code?:string):Failure{
    return Object.assign(Error(code&&Object.hasOwn(messages,code)?messages[code]:message),{status,code})
}
function timeout(signal:AbortSignal,ms=30000){
    return AbortSignal.any([signal,AbortSignal.timeout(ms)])
}
// Platform operations use an {ok,data} envelope. The compatibility routes
// in studio-api return their original top-level fields instead.
async function api<T>(path:string,signal:AbortSignal,body?:object,method?:string):Promise<T>{
    signal.throwIfAborted()
    const form=body instanceof FormData
    const response=await studioFetch(path,{
        signal:timeout(signal,form?120000:30000),method:method??(body===undefined?'GET':'POST'),
        ...(body===undefined?{}:form?{body}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    })
    if(response.status===204&&(method==='DELETE'||path.endsWith('/cancel')||path.endsWith('/confirm')))return undefined as T
    const value=await readStudioJson(response)
    if(!response.ok||value.ok===false){
        const code=value.errorCode??value.error?.code??(typeof value.error==='string'?value.error:value.code)
        const message=value.message??value.error?.message
        throw failure(typeof message==='string'?message.slice(0,300):'平台请求失败，请核对任务记录。',response.status,code)
    }
    if(path.endsWith('/confirm'))return (value.data??value) as T
    if(path.startsWith('/api/e/lyria-songs/')&&value.song)return value as T
    if(value.ok!==true)throw failure('音乐服务返回了无法识别的结果。',502)
    return value.data as T
}

function isExpired(quote:Quote){
    return quote.expiresAt!==undefined&&!(Date.parse(quote.expiresAt)>Date.now())
}
function matches(order:Order,q:Quote){
    return q?.quoteId===order.quoteId&&q.executionId===order.executionId&&q.provider===order.provider&&q.kind===order.kind
}
function validateQuote(quote:Quote,request:QuoteInput):Order{
    const order={quoteId:resourceId(quote?.quoteId),executionId:request.executionId,kind:request.kind,provider:request.provider}
    if(!matches(order,quote)||quote.status!=='quoted'||isExpired(quote)||
        !Number.isSafeInteger(quote.unitCredits)||quote.unitCredits<0||!Number.isSafeInteger(quote.maxCredits)||
        !Array.isArray(quote.steps)||!quote.steps.length||quote.steps.length*quote.unitCredits!==quote.maxCredits||
        request.provider==='mureka'&&request.kind==='song-gen'&&quote.steps.length!==1||
        !quote.steps.every((s,i)=>s?.step===i+1&&s.status==='pending'&&typeof s.kind==='string'&&s.kind.trim()))
        throw failure('报价已失效或与请求不符，未提交生成。',409)
    return order
}

export function recentOrders():Order[]{
    try{
        const rows=JSON.parse(sessionStorage.getItem(historyKey)??'[]')
        if(Array.isArray(rows))return rows.filter(r=>r&&['lyria','mureka'].includes(r.provider)&&typeof r.kind==='string'&&
            typeof r.quoteId==='string'&&typeof r.executionId==='string').slice(0,10)
    }catch{/* Tab storage is optional. */}
    return []
}
function remember(order:Order){
    // No prompts, prices, references, credentials or audio in browser storage.
    try{sessionStorage.setItem(historyKey,JSON.stringify([order,...recentOrders().filter(r=>r.quoteId!==order.quoteId)].slice(0,10)))}catch{}
}
async function query(order:Order,signal:AbortSignal){
    const q=await api<Quote>(orderPath(order.quoteId),signal)
    if(!matches(order,q)||!Array.isArray(q.steps)||!q.steps.length||!q.steps.every((s,i)=>s?.step===i+1))throw failure('查单结果与原报价不符，请勿重复提交。',409)
    return q
}
async function cancel(order:Order){
    await api(orderPath(order.quoteId)+'/cancel',AbortSignal.timeout(8000),{})
}
function pause(signal:AbortSignal){
    signal.throwIfAborted()
    return new Promise<void>((resolve,reject)=>{
        const abort=()=>{clearTimeout(timer);reject(signal.reason)}
        const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},2000)
        signal.addEventListener('abort',abort,{once:true})
    })
}

async function checkAccess(input:QuoteInput,signal:AbortSignal){
    const catalog=await api<Catalog>(me+'studio-models',signal)
    const model=catalog?.studioV1?.providers?.find(m=>m.provider===input.provider&&m.enabled===true)
    if(!model||!(model.kinds?.includes(input.kind)||model.compositeKinds?.includes(input.kind)))
        throw failure('当前账号未开通 '+input.provider+' 的「'+musicAction(input.kind)+'」操作。',403)
    if(input.hifi&&!model.hifi)throw failure('当前账号未开通 WAV 输出。',403)
    if(input.source?.type==='version'){
        const version=await versionInfo(input.source.id,signal)
        if(!version)throw failure('当前账号无法读取 Lyria 原版，请重新选择素材。',410)
        input.history=version.history
    }
}
async function versionInfo(id:string,signal:AbortSignal){
    const data=await api<{studio?:{versionKey:string,history:'signed'|'cloud'}}>('/api/e/lyria-songs/'+resourceId(id),signal)
        .catch(e=>{if(e.status===404)return undefined;throw e})
    const version=data?.studio
    return version?.versionKey===id&&['signed','cloud'].includes(version.history)?version:undefined
}

// A lost confirmation response can mean the job is already running. Only
// poll the original order. Never retry a confirmation or issue another quote.
async function runStep(order:Order,quote:Quote,step:Step,signal:AbortSignal):Promise<Step>{
    let uncertain:Failure|undefined
    try{
        await api(orderPath(order.quoteId)+'/confirm',signal,{accepted:true,maxCredits:quote.maxCredits,step:step.step})
    }catch(error){
        signal.throwIfAborted()
        if(error instanceof StudioSessionError)throw error
        const cause=error as Failure
        if(cause.status&&cause.status<500)throw cause
        uncertain=cause
    }
    for(let attempt=0;;attempt++){
        const q=await query(order,signal).catch(error=>{
            if(uncertain?.code==='studio_lyrics_failed'&&!(error instanceof StudioSessionError))throw uncertain
            throw error
        })
        const state=q.steps[step.step-1]
        if(q.maxCredits!==quote.maxCredits||q.unitCredits!==quote.unitCredits||q.steps.length!==quote.steps.length||
            q.steps.some((s,i)=>s.kind!==quote.steps[i].kind))
            throw failure('报价步骤或费用发生变化，已停止提交。请先查询原单。',409)
        if(terminalErrors.includes(q.status)||terminalErrors.includes(state.status)){
            const code=state.errorCode||q.errorCode||uncertain?.code
            throw Object.assign(failure('任务已停止，请检查原报价。',code==='lyria_version_missing'?410:422,code),{terminal:true})
        }
        if(q.status==='unknown'||q.steps.some(s=>s.step<step.step?s.status!=='succeeded':s.step>step.step&&s.status!=='pending'))
            throw failure('任务步骤与报价不符，请查询原报价，勿重复提交。',409)
        if(state.status==='succeeded')return state
        if(!processing.includes(state.status)||uncertain&&state.status==='pending'&&attempt>=2)
            throw failure('任务状态尚未确认，请查询原报价，勿重复提交。',409,uncertain?.code)
        await pause(signal)
    }
}

async function result(order:Order,step:Step,signal:AbortSignal):Promise<Response>{
    const stems=order.provider==='mureka'&&order.kind==='separate'
    const key=stems?'':resourceId(step.songKey)
    const path=stems?orderPath(order.quoteId)+'/stems':me+'songs/'+key+'/audio'
    const response=await studioFetch(path,{signal:timeout(signal,180000)})
    const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if(stems&&(response.status===422||response.ok&&type==='multipart/form-data'))return response
    if(stems||!response.ok||!type||!(type.startsWith('audio/')||type==='application/octet-stream'))
        throw failure('任务已完成，但取回音频失败，请在生成记录中查询，勿重复生成。',502)
    const headers=new Headers()
    headers.set('Content-Type',type==='application/octet-stream'||type==='audio/mp3'?'audio/mpeg':type==='audio/x-wav'?'audio/wav':type)
    if(order.provider==='lyria'&&platformVersion(key)){
        const version=await versionInfo(key,signal).catch(()=>undefined)
        if(version)headers.set('X-Flowtu-Version',version.versionKey)
    }
    return new Response(response.body,{headers})
}

export async function executeMusicQuote(provider:Provider,draft:MusicDraft,signal:AbortSignal,options:QuoteOptions={}):Promise<Response>{
    const input=quoteInput(provider,draft)
    const check=()=>{signal.throwIfAborted();options.check?.()}
    check()
    await checkAccess(input,signal)
    let refId:string|undefined,order:Order|undefined
    let submitted=false,settled=false,inFlight=false
    try{
        if(draft.reference&&input.source?.type==='temporary'){
            const form=referenceForm(draft.reference,provider)
            check()
            if(!await askMusicPermission(input,signal))throw failure('已取消上传，未提交生成。',409)
            check()
            options.progress?.('正在上传临时参考音频…')
            const ref=await api<{refId:string,state:string}>(me+'references',signal,form)
            refId=resourceId(ref?.refId)
            if(ref.state!=='ready')throw Error('参考音频尚未就绪。')
            input.source.id=refId
        }
        check()
        options.progress?.('正在获取平台报价…')
        const quote=await api<Quote>(quotes,signal,input)
        order=validateQuote(quote,input)
        check()
        if(!await askMusicPermission(input,signal,quote))throw failure('已取消报价，未提交生成。',409)
        const deadline=timeout(signal,1800000)
        let last:Step|undefined
        for(const step of quote.steps){
            check()
            deadline.throwIfAborted()
            if(isExpired(quote))throw failure('报价已过期，未提交后续步骤。',409)
            options.progress?.('正在处理第 '+step.step+' / '+quote.steps.length+' 步 · '+musicAction(step.kind))
            remember(order)
            submitted=inFlight=true
            last=await runStep(order,quote,step,deadline)
            inFlight=false
        }
        settled=true
        if(!last)throw Error('报价缺少生成步骤。')
        options.progress?.('正在取回生成结果…')
        if(typeof last.lyrics==='string')options.onLyrics?.(last.lyrics.slice(0,24000))
        return await result(order,last,signal)
    }catch(error){
        if(error instanceof Error&&(error as Failure).terminal)settled=true
        if(order&&!settled&&(!inFlight||signal.aborted)&&!(error instanceof StudioSessionError)){
            // A cancellation is best effort. It cannot undo a submitted step.
            await cancel(order).catch(()=>{})
        }
        if(signal.aborted)throw signal.reason
        if(error instanceof StudioSessionError||error instanceof Error&&'status' in error)throw error
        if(submitted)throw failure('提交后的状态未确认，请在生成记录中查单，勿重新生成。',502)
        throw error
    }finally{
        if(refId&&(!inFlight||settled))
            await api(me+'references/'+refId,AbortSignal.timeout(6000),undefined,'DELETE').catch(()=>{})
    }
}

// Read-only recovery after refresh, a lost response or a failed download.
// Recheck the order under the current session before fetching any media.
export async function lookupMusicOrder(order:Order,signal:AbortSignal){
    const q=await query(order,signal)
    const complete=q.steps.filter(s=>s.status==='succeeded').length
    const failed=q.steps.find(s=>terminalErrors.includes(s.status))
    const code=failed?.errorCode??q.errorCode
    if(failed||terminalErrors.includes(q.status))
        return {message:code&&Object.hasOwn(messages,code)?messages[code]:'任务已停止（'+(failed?.status??q.status)+'），请核对积分记录。'}
    if(q.status==='unknown'||q.steps.some(s=>s.status==='unknown'))
        return {message:'状态待核对，请勿重复提交。'}
    if(complete!==q.steps.length)
        return {message:'已完成 '+complete+' / '+q.steps.length+' 步，请稍后查单。不会自动继续提交。'}
    return {message:'已完成，可取回结果。',download:()=>result(order,q.steps.at(-1)!,signal)}
}
