import {analysisEndpoint, isPortalOrigin, platformFetch, portalSession} from '../studio-transport.mjs'

const root='/api/e/me/studio/'
const jobs=root+'audio-analyses'
const kinds={'chord-analysis':'chords','beat-calibration':'tempo',dettato:'midi'} as const
type Analysis=keyof typeof kinds
type Trace={step:(name:string,detail?:string,progress?:{completed:number,total:number})=>void}
type Caps={kinds:{kind:string,mode:string,creditCost:number,enabled:boolean,maxDurationSeconds:number}[],
    upload:{maxBytes:number,maxDurationSeconds?:number},limits:{maxRunSeconds:number,pollIntervalMs:number}}
type Asset={audioKey:string,expiresAt:string,sha256:string,durationSeconds:number}
type Task={analysisKey:string,kind:string,status:string,stage?:string,queuePosition?:number,completed:number,total:number,
    result?:unknown,message?:string,errorCode?:string}
type Pending={audioKey:string,clientRequestId:string,analysisKey?:string,created:number}
const assetKey=/^au-[0-9a-f]{16}$/,jobKey=/^aa-[0-9a-f]{16}$/
const active=new Set<string>()
// Only tempo uses the opt-in dev bridge. The UUID is local, short-lived,
// and scoped to the server's current account. It is never a platform token.
const devTempo=()=>import.meta.env?.DEV===true && import.meta.env?.FLOWTU_DEV_TEMPO===true &&
    ['127.0.0.1','localhost','[::1]'].includes(globalThis.location?.hostname)
export const usePlatformTempo=()=>isPortalOrigin()||devTempo()
let devSession:string|undefined
async function beginDevSession(signal:AbortSignal){
    const response=await fetch('/api/flowtu/analysis/tempo-session',{
        headers:{'X-FlowTU-Tempo':'start'},cache:'no-store',mode:'same-origin',redirect:'error',signal
    })
    const data=await response.json().catch(()=>null)
    if(!response.ok||!/^[-a-f0-9]{36}$/.test(data?.id))throw Error(data?.message||'本机未连接 FlowTU 测速接口。')
    devSession=String(data.id)
    return devSession
}

function checkLogin(session:string|null):asserts session is string{
    if(!session||(devTempo()?devSession:portalSession())!==session)throw Object.assign(Error('登录状态已变化，请重新登录后分析。'),{status:401})
}
async function request<T>(session:string|null,url:string,init:RequestInit,ms=15000):Promise<T>{
    checkLogin(session)
    const timeout=AbortSignal.timeout(ms)
    const signal=init.signal?AbortSignal.any([init.signal,timeout]):timeout
    signal.throwIfAborted()
    const headers=new Headers(init.headers)
    if(devTempo())headers.set('X-FlowTU-Tempo',session)
    const response=await platformFetch(url,{...init,headers,signal})
    checkLogin(session)
    const status=response.status,retryAfter=response.headers.get('Retry-After')
    if(status===401||status===403||status===429){
        void response.body?.cancel().catch(()=>{})
        throw Object.assign(Error(status===401?'登录已过期。':status===403?'此账号无权分析。':'分析繁忙，请稍后重试。'),{status,retryAfter})
    }
    const body=await response.json().catch((e:unknown)=>{
        if(e instanceof TypeError)throw e
        return null
    })
    signal.throwIfAborted()
    checkLogin(session)
    if(!response.ok||body?.ok!==true||!body.data)
        throw Object.assign(Error(body?.message||'平台分析响应异常（HTTP '+status+'）。'),{status,code:body?.error,retryAfter})
    return body.data
}
function available(caps:Caps,kind:string){
    return caps.kinds.find(c=>c.kind===kind&&c.mode==='direct'&&c.enabled===true&&c.creditCost===0)
}
// 已通过入口预检的同一会话短暂复用能力快照，用户点击“重新检查”时总是重新请求。
let preflight:{owner:string,until:number,caps:Caps}|undefined
export async function analysisStatus(signal:AbortSignal):Promise<Response>{
    if(!isPortalOrigin())return platformFetch(analysisEndpoint+'status',{signal,cache:'no-store'})
    const session=portalSession()
    checkLogin(session)
    preflight=undefined
    const caps=await request<Caps>(session,root+'analysis-capabilities',{signal})
    preflight={owner:await digest(new TextEncoder().encode(session).buffer),until:Date.now()+10000,caps}
    signal.throwIfAborted()
    checkLogin(session)
    return Response.json(Object.fromEntries(Object.entries(kinds).map(([name,kind])=>[name,!!available(caps,kind)])))
}
function wait(ms:number,signal:AbortSignal){
    signal.throwIfAborted()
    return new Promise<void>((resolve,reject)=>{
        const abort=()=>{clearTimeout(timer);reject(signal.reason)}
        const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms)
        signal.addEventListener('abort',abort,{once:true})
    })
}
function transient(e:unknown){
    const error=e as {status?:number,name?:string}
    return e instanceof TypeError||error.name==='TimeoutError'||[408,500,502,503,504].includes(error.status??0)
}
async function digest(data:ArrayBuffer){
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('')
}

// 只在当前标签页保存会话摘要、音频摘要与短期任务标识，不保存音频、令牌和分析结果。
function load<T>(key:string):T|undefined{
    try{return JSON.parse(sessionStorage.getItem(key)??'null')??undefined}catch{return}
}
function save(key:string,value?:object){
    try{
        if(value)sessionStorage.setItem(key,JSON.stringify(value))
        else sessionStorage.removeItem(key)
    }catch{/* 禁用存储时仍可完成当前分析。 */}
}

async function poll(session:string|null,key:string,kind:string,caps:Caps,signal:AbortSignal,trace?:Trace){
    const interval=Math.max(1000,caps.limits.pollIntervalMs||1000)
    const limit=AbortSignal.timeout(((caps.limits.maxRunSeconds||2100)+60)*1000)
    const child=AbortSignal.any([signal,limit])
    let failures=0
    for(;;){
        let state:Task
        try{
            state=await request<Task>(session,jobs+'/'+key,{signal:child})
            failures=0
        }catch(e){
            child.throwIfAborted()
            const {status,retryAfter}=e as {status?:number,retryAfter?:string}
            if(!transient(e)&&status!==429)throw e
            const retry=Number(retryAfter)*1000||Date.parse(retryAfter||'')-Date.now()||0
            const delay=Math.max(retry,Math.min(15000,interval*2**Math.min(failures++,4)))
            trace?.step('正在重新连接分析任务',Math.ceil(delay/1000)+' 秒后查询')
            await wait(delay,child)
            continue
        }
        if(state.kind!==kind||state.analysisKey!==key)throw Error('分析任务与当前请求不匹配。')
        if(state.status==='succeeded'||state.status==='failed'||state.status==='cancelled')return state
        if(state.status==='queued'){
            trace?.step('分析排队中',state.queuePosition?'队列位置 '+state.queuePosition:undefined)
        }else if(state.status==='running'){
            const {completed,total}=state
            const progress=Number.isInteger(total)&&total>0&&Number.isInteger(completed)&&completed>=0&&completed<=total
            trace?.step(state.stage==='saving'?'正在保存结果':kind==='score_pdf'?'正在生成功能谱':state.stage||'正在分析',
                progress?completed+' / '+total:undefined,progress?{completed,total}:undefined)
        }else throw Error('未知分析任务状态。')
        await wait(interval,child)
    }
}

export async function analyzeWave<T>(name:Analysis,wav:ArrayBuffer|Blob,signal:AbortSignal,trace?:Trace,tempoEditor=false):Promise<T>{
    signal.throwIfAborted()
    const headers={'Content-Type':'audio/wav'}
    const local=tempoEditor&&name==='beat-calibration'&&devTempo()
    if(!isPortalOrigin()&&!local){
        const response=await platformFetch(analysisEndpoint+name,{method:'POST',headers,body:wav,signal})
        if(!response.ok)throw Error('分析服务暂不可用。')
        return response.json()
    }
    const session=local?await beginDevSession(signal):portalSession(),kind=kinds[name]
    if(!kind)throw Error('不支持的音频分析类型。')
    return (await platformTask(session,kind,wav,signal,trace)).result as T
}

// Only the authenticated Studio service can issue a score. Keep this separate
// from the optional local analysis host and never pass an ACE token to the browser.
export async function prepareScore(seconds:number,signal:AbortSignal){
    const session=portalSession()
    if(!isPortalOrigin()||!session)throw Error('请从已登录的 FlowTU 工作台生成功能谱。')
    const caps=await request<Caps>(session,root+'analysis-capabilities',{signal})
    const capability=available(caps,'score_pdf')
    if(!capability){
        const item=caps.kinds.find(k=>k.kind==='score_pdf'&&k.mode==='direct')
        if(item?.enabled&&item.creditCost!==0)throw Error('五线谱需要计费，当前入口暂不支持付费制谱。未上传音频。')
        throw Error(item?'五线谱服务暂不可用，请稍后重试。未上传音频。':'当前环境尚未开通五线谱。未上传音频。')
    }
    const limit=Math.min(capability.maxDurationSeconds,caps.upload.maxDurationSeconds??capability.maxDurationSeconds)
    if(!(seconds>0&&seconds<=limit))throw Error('请选取不超过 '+limit+' 秒的音频生成功能谱。')
    return async (wav:ArrayBuffer,trace?:Trace)=>{
        const task=await platformTask(session,'score_pdf',wav,signal,trace,caps)
        const result=task.result as {downloadPath?:string,contentType?:string,sizeBytes?:number}
        const path=jobs+'/'+task.analysisKey+'/score.pdf'
        // Only send login credentials to the file belonging to the completed job.
        if(result.downloadPath!==path||result.contentType&&result.contentType!=='application/pdf')
            throw Error('制谱结果与当前任务不匹配，已停止下载。')
        return async ()=>{
            signal.throwIfAborted()
            checkLogin(session)
            const response=await platformFetch(path,{signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),headers:{Accept:'application/pdf'}})
            checkLogin(session)
            if(!response.ok||response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/pdf'){
                void response.body?.cancel().catch(()=>{})
                if(response.status===401||response.status===403)throw Error('请重新登录后下载五线谱。')
                if(response.status===404)throw Error('五线谱不存在或已过期。')
                throw Error('五线谱下载失败，请重试。')
            }
            const pdf=await response.blob()
            if((result.sizeBytes!==undefined&&pdf.size!==result.sizeBytes)||await pdf.slice(0,5).text()!=='%PDF-')
                throw Error('五线谱文件不完整，请重新下载。')
            signal.throwIfAborted()
            checkLogin(session)
            return pdf
        }
    }
}

async function platformTask(session:string|null,kind:string,wav:ArrayBuffer|Blob,signal:AbortSignal,trace?:Trace,snapshot?:Caps){
    signal.throwIfAborted()
    checkLogin(session)
    const headers={'Content-Type':'audio/wav'}
    const bytes=wav instanceof Blob?wav.size:wav.byteLength
    const owner=await digest(new TextEncoder().encode(session).buffer)
    const namespace='studio.analysis.'+owner+'.'
    const hash=await digest(wav instanceof Blob?await wav.arrayBuffer():wav)
    const assetSlot=namespace+hash,slot=assetSlot+'.'+kind
    signal.throwIfAborted()
    checkLogin(session)
    if(active.has(slot))throw Error('相同音频的分析正在进行中。')
    active.add(slot)
    let pending=load<Pending>(slot)
    if(pending&&(!assetKey.test(pending.audioKey)||!/^[-a-f0-9]{36}$/.test(pending.clientRequestId)||
        (pending.analysisKey&&!jobKey.test(pending.analysisKey))||!(Date.now()-pending.created<86400000)))pending=undefined
    try{
        const caps=snapshot??(preflight?.owner===owner&&preflight.until>Date.now()?preflight.caps:
            await request<Caps>(session,root+'analysis-capabilities',{signal}))
        preflight=undefined
        const capability=available(caps,kind)
        if(!pending?.analysisKey){
            if(!capability)throw Error('当前环境未提供此项免费分析。')
            if(bytes>caps.upload.maxBytes)throw Error('参考音频过大，请缩短选区。')
            let asset=load<Asset>(assetSlot)
            if(!asset||asset.sha256!==hash||!assetKey.test(asset.audioKey)||!(Date.parse(asset.expiresAt)>Date.now()+30000))asset=undefined
            for(let attempt=0;attempt<2;attempt++){
                if(!pending){
                    if(!asset){
                        trace?.step('正在上传参考音频',(bytes/1048576).toFixed(2)+' MiB')
                        asset=await request<Asset>(session,root+'analysis-audios',{method:'POST',headers,body:wav,signal},300000)
                        if(!assetKey.test(asset.audioKey)||asset.sha256!==hash)throw Error('分析音频校验失败，请重新选择。')
                        save(assetSlot,{audioKey:asset.audioKey,sha256:hash,expiresAt:asset.expiresAt,durationSeconds:asset.durationSeconds})
                    }else trace?.step('复用已上传的参考音频')
                    if(asset.durationSeconds>capability.maxDurationSeconds)throw Error('音频超过分析时长上限，请缩短选区。')
                    pending={audioKey:asset.audioKey,clientRequestId:crypto.randomUUID(),created:Date.now()}
                    save(slot,pending)
                }
                trace?.step('正在提交分析任务')
                const {audioKey,clientRequestId}=pending
                const init={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({audioKey,clientRequestId,kind,mode:'direct'})}
                try{
                    // 受理期间即使关闭弹窗也要取回任务号，以便独立取消。重试使用原请求号。
                    signal.throwIfAborted()
                    const submitted=await request<Task>(session,jobs,init)
                    if(submitted.kind!==kind||!jobKey.test(submitted.analysisKey))throw Error('分析任务标识无效。')
                    pending.analysisKey=submitted.analysisKey
                    save(slot,pending)
                    break
                }catch(e){
                    signal.throwIfAborted()
                    const {code}=e as {code?:string}
                    if(code==='conflict')save(slot)
                    if(code==='audio_not_found'||code==='audio_expired'){
                        save(slot);save(assetSlot);pending=undefined;asset=undefined
                        if(attempt===0)continue
                    }
                    if(attempt||!transient(e))throw e
                    await wait(1000,signal)
                }
            }
        }else trace?.step('正在恢复上次分析')
        if(!pending?.analysisKey)throw Error('未取得分析任务号。')
        signal.throwIfAborted()
        const state=await poll(session,pending.analysisKey,kind,caps,signal,trace)
        save(slot)
        signal.throwIfAborted()
        checkLogin(session)
        if(state.status!=='succeeded'||!state.result){
            const message=state.message||(state.status==='cancelled'?'分析任务已取消。':'未取得有效分析结果。')
            throw Error(kind==='score_pdf'&&state.errorCode?message+'（'+state.errorCode+'）':message)
        }
        return state
    }catch(e){
        if(signal.aborted&&signal.reason?.name!=='TimeoutError'&&pending?.analysisKey){
            const key=pending.analysisKey
            // 断线不等于取消。只有主动中止才发送独立请求，不跨登录会话操作。
            try{
                const state=await request<Task>(session,jobs+'/'+key,{method:'DELETE'},8000)
                if(['cancelled','succeeded','failed'].includes(state.status))save(slot)
            }catch{/* 取消响应丢失时保留任务号，下次先查询状态。 */}
        }else if((e as {code?:string}).code==='analysis_not_found')save(slot)
        if(!signal.aborted&&pending&&(transient(e)||(e as {status?:number}).status===200))
            throw Error('未确认分析结果。请在当前标签页使用相同音频重新分析，优先恢复已有任务。')
        throw e
    }finally{
        active.delete(slot)
    }
}
