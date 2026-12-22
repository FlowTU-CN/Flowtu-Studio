import {setTimeout as sleep} from 'node:timers/promises'
import {api,checkResponse,clipId,downloadAudio,ensure,invalid,jsonBody,limited,opaque,providerError,send,SunoError} from './studio-suno-common.mjs'
import {createSunoOAuth} from './studio-suno-oauth.mjs'
import {openMcp} from './studio-suno-mcp.mjs'

const prefix='/api/flowtu/suno/'
const generic='无法连接 Suno，请先检查任务状态，避免重复提交。'
const safeMessage=e=>e instanceof SunoError?e.message:generic
const hostPattern=/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/
const validToken=value=>typeof value==='string'&&/^[\x21-\x7e]{1,4096}$/.test(value)
const clean=(value,n)=>typeof value==='string'?value.trim().slice(0,n):''
const pause=(ms,signal)=>sleep(ms,undefined,{signal})
class GenerationFailed extends SunoError{}
const success=new Set(['complete','completed'])
const failure=new Set(['failed','error','canceled','cancelled','rejected'])
const song=id=>'https://suno.com/song/'+encodeURIComponent(id)
const platform='https://platform.suno.com/'

function musicalRequest(body){
    ensure(typeof body.prompt==='string'&&body.prompt.trim()&&body.prompt.length<=3000,400,'请输入 1 至 3000 字的 Suno 音乐描述。')
    ensure(!['reference','audio','audio_url','file','upload','clip_id','lyrics','source'].some(k=>Object.hasOwn(body,k)),400,
        'Suno 目前只接受文字与选区音乐参数。请使用 Lyria 处理参考音频。')
    ensure(!body.kind||['stem','sample','generate','song'].includes(body.kind),400,'该编辑功能不能通过 Suno 文字生成执行。')
    ensure(body.instrumental===undefined||typeof body.instrumental==='boolean',400,'Suno 纯器乐选项无效。')
    const bpm=body.bpm,duration=body.duration
    ensure(duration===undefined||Number.isFinite(duration)&&duration>0&&duration<=360,400,'Suno 目标时长应在 0 到 360 秒之间。')
    const instrumental=body.instrumental??true
    const guide=[
        instrumental?'Instrumental only.':'',
        clean(body.instrument,64),clean(body.style,120),
        Number.isFinite(bpm)&&bpm>=20&&bpm<=999?bpm+' BPM':'',
        clean(body.key,16),duration?'Target '+duration+' s':''
    ].filter(Boolean).join(' · ')
    const prompt=body.prompt.trim()
    const description=guide&&prompt.length+guide.length<3000?guide+'\n'+prompt:prompt
    return {description,instrumental,duration,requestId:opaque()}
}

function openRest({token,fetcher,signal}){
    async function request(path,payload){
        signal.throwIfAborted()
        const res=await send(fetcher,api+'/v0/'+path,{
            signal,method:payload?'POST':'GET',
            headers:{accept:'application/json',authorization:'Bearer '+token,...(payload?{'content-type':'application/json'}:{})},
            ...(payload?{body:JSON.stringify(payload)}:{})
        })
        await checkResponse(res)
        return jsonBody(res,signal)
    }
    return {
        verify:()=>request('account/usage'),
        generate:({description,instrumental})=>request('audio',{description,instrumental}),
        wait:ids=>request('audio/'+encodeURIComponent(ids[0]))
    }
}

async function waitForClip(client,initial,ids,delay,signal){
    let state=initial
    for(let round=0;round<110;round++){
        signal.throwIfAborted()
        const clips=[state,...(Array.isArray(state?.clips)?state.clips:[])]
        const complete=clips.find(c=>ids.includes(c?.id)&&success.has(c.status))
        if(complete)return complete
        const failed=clips.filter(c=>ids.includes(c?.id)&&failure.has(c.status)).map(c=>c.id)
        ids=ids.filter(id=>!failed.includes(id))
        if(!ids.length)throw new GenerationFailed(502,'Suno 已返回生成失败，未写入音轨。请到 Suno 检查任务状态。')
        if(round||!client.canGenerate)await delay(2400,signal)
        state=await client.wait(ids)
    }
    throw new SunoError(504,'Suno 音频仍在处理。')
}

async function downloadClip(ctx,client,id,confirm){
    const {session,signal,delay,fetcher}=ctx
    for(let round=0;round<32;round++){
        signal.throwIfAborted()
        const file=await client.download(id,confirm&&round===0)
        if(file.status==='requires_credit'){
            // Only the current OAuth principal can spend this one-use ticket.
            if(confirm)break
            if(session.tickets.size>=16)session.tickets.delete(session.tickets.keys().next().value)
            const ticket=opaque()
            session.tickets.set(ticket,{id,expires:Date.now()+10*60*1000})
            return {url:song(id),ticket,message:'Suno 已生成，导入首个结果需要 1 次下载额度。确认只下载这首，不会重新生成。'}
        }
        if(file.status==='processing'){await delay(1500,signal);continue}
        if(file.url&&!file.error&&!failure.has(file.status))return downloadAudio(fetcher,file.url,signal)
        break
    }
    return {url:song(id),message:'Suno 尚未提供可下载音频。请在曲库查看后导入，勿重复生成。'}
}

async function generate(ctx,options){
    const client=ctx.mode==='oauth'?await openMcp(ctx):openRest(ctx)
    const initial=await client.generate(options)
    if(initial?.error&&!initial?.id)throw providerError(initial?.http_status,initial.code)
    const ids=Array.isArray(initial?.clip_ids)&&initial.clip_ids.length?initial.clip_ids:[initial?.id]
    ensure(ids.length<=8&&ids.every(clipId)&&!ids.some(id=>id.includes(ctx.token)),502,invalid)
    let chosenId=ids[0]
    try{
        const done=await waitForClip(client,initial,ids,ctx.delay,ctx.signal)
        chosenId=done.id
        if(ctx.mode==='key')return await downloadAudio(ctx.fetcher,done.audio_url,ctx.signal)
        // For an OAuth user a playable clip or a preview stream is not a downloadable file.
        if(client.canDownload)return await downloadClip(ctx,client,chosenId,false)
    }catch(e){
        if(e instanceof GenerationFailed)throw e
        // The creation request already succeeded. Never send it again or switch providers.
    }
    return ctx.mode==='key'
        ?{url:platform,message:'Suno 平台已经接收任务，未取得完整音频。请检查任务 '+chosenId+'，勿重复生成。'}
        :{url:song(chosenId),message:'已提交至 Suno，未取得授权下载文件。请在曲库检查结果并导入合法下载版，勿重复生成。'}
}

async function readInput(req){
    ensure(req.headers['content-type']?.split(';')[0]?.trim().toLowerCase()==='application/json',415,'请用 JSON 提交。')
    ensure(Number(req.headers['content-length']||0)<=64*1024,413,'请求过长。')
    const bytes=await limited(req,64*1024)
    let data
    try{data=JSON.parse(bytes.toString('utf8'))}catch{throw new SunoError(400,'无效的 JSON。')}
    ensure(data&&typeof data==='object'&&!Array.isArray(data),400,'请检查参数。')
    return data
}
function resultPage(res,ok){
    const nonce=opaque()
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'")
    res.writeHead(200,{'content-type':'text/html; charset=utf-8'})
    res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
        '<title>FlowTU Studio · Suno</title><style nonce="'+nonce+'">body{margin:12vh auto;padding:20px;max-width:440px;background:#171717;color:#eee;font:15px/1.7 system-ui}small{color:#ffac64}h1{font-size:22px}</style>'+
        '<small>FlowTU Studio　/　Suno</small><h1>'+(ok?'Suno 已连接':'Suno 授权未完成')+'</h1>'+
        '<p>'+(ok?'请回到之前的 Studio 页面继续创作。':'请回到原浏览器中的 Studio 检查授权状态，再重新连接。')+'</p>'+
        (ok?'<script nonce="'+nonce+'">window.close()</script>':'')+'</html>')
}

/** Same-origin loopback server only. getSession is the Studio model session resolver. */
export function createSunoMiddleware({getSession,fetcher=fetch,delay=pause}){
    const auth=createSunoOAuth(fetcher), sessions=new Map()
    function forget(id){
        const session=sessions.get(id)
        if(!session)return
        sessions.delete(id)
        session.active?.abort()
        session.grant=session.pending=undefined
        session.tickets.clear()
    }
    function expire(session,now){
        if(session.pending?.expires<=now){session.pending=undefined;session.error='Suno 登录已超时，请重新授权。'}
        if(session.grant?.expires<=now){session.grant=undefined;session.tickets.clear();session.error='Suno 登录已过期，请重新授权。'}
        for(const [ticket,record] of session.tickets)if(record.expires<=now)session.tickets.delete(ticket)
    }
    const cleanup=setInterval(()=>{
        const now=Date.now()
        for(const [id,session] of sessions){
            expire(session,now)
            if(!session.active&&!session.grant&&!session.pending&&session.touched<now-10*60*1000)forget(id)
        }
    },60000)
    cleanup.unref()
    const handle=async(req,res,next)=>{
        const path=req.url.split('?')[0]
        if(!path.startsWith(prefix))return next()
        const action=path.slice(prefix.length)
        const callback=req.method==='GET'&&action==='callback'
        res.setHeader('Cache-Control','private, no-store')
        res.setHeader('X-Content-Type-Options','nosniff')
        res.setHeader('Cross-Origin-Resource-Policy','same-origin')
        res.setHeader('Referrer-Policy','no-referrer')
        const json=(status,body)=>{
            if(!res.destroyed){res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))}
        }
        const finish=ok=>{
            if(!res.destroyed){res.writeHead(303,{location:prefix+'result?ok='+(ok?'1':'0')});res.end()}
        }
        let active,session,mode
        try{
            const host=req.headers.host||''
            const origin=(req.socket.encrypted?'https://':'http://')+host
            ensure(hostPattern.test(host)&&!req.headers.forwarded&&!req.headers['x-forwarded-host']&&
                (callback||(!req.headers.origin||req.headers.origin===origin)&&
                (req.method==='GET'||req.headers.origin===origin)),403,'只允许本机同源访问。')
            if(action==='result'&&req.method==='GET')return resultPage(res,new URL(req.url,origin).searchParams.get('ok')==='1')
            const status=action==='status'&&req.method==='GET'
            ensure(callback||status||req.method==='POST'&&['login','logout','verify','generate','download'].includes(action),405,'未知 Suno 操作。')
            const local=getSession(req)
            ensure(status||local?.id,401,'请先打开 Studio 的模型管理，建立本机会话。')
            if(local?.id){
                session=sessions.get(local.id)
                if(!session&&!status){
                    ensure(sessions.size<128,429,'连接数已达上限，请稍后重试。')
                    session={origin,tickets:new Map()}
                    sessions.set(local.id,session)
                }
                if(session){
                    ensure(origin===session.origin,403,'Suno 会话来源不符。')
                    session.touched=Date.now()
                    expire(session,session.touched)
                }
            }
            const token=session?.grant?.token??local?.keys?.suno
            mode=session?.grant?'oauth':validToken(token)?'key':'none'
            if(status)return json(200,{connected:mode==='oauth',configured:mode!=='none',mode,keySupported:true,
                pending:!!(session?.pending||session?.redeeming),error:session?.error||undefined})
            const body=callback?undefined:await readInput(req)
            ensure(sessions.get(local.id)===session&&getSession(req)?.id===local.id&&
                (session.grant?.token??local.keys?.suno)===token,409,'Suno 会话已变化，请重新确认账号。')
            const redirect=origin+prefix+'callback'
            if(action==='logout'){
                const grant=session.grant
                forget(local.id)
                const revoked=await auth.revoke(grant)
                return json(200,{ok:true,revoked})
            }
            ensure(!session.active,409,'已有 Suno 请求正在执行。')
            active=session.active=new AbortController()
            res.on('close',()=>{if(!res.writableEnded)active.abort()})
            const signal=AbortSignal.any([active.signal,AbortSignal.timeout(['generate','download'].includes(action)?300000:30000)])
            if(action==='login')return json(200,await auth.authorize(session,redirect,signal))
            if(callback){
                session.redeeming=true
                try{await auth.redeem(session,redirect,new URL(req.url,origin).searchParams,signal)}
                finally{session.redeeming=false}
                return finish(true)
            }
            ensure(mode!=='none',401,'请先登录 Suno 或配置 Suno Platform Key。')
            if(body.mode)ensure(body.mode===mode,409,'Suno 账号来源已变化，请先确认当前账号。')
            const ctx={token,mode,session,signal,delay,fetcher}
            if(action==='verify'){
                if(mode==='oauth')ensure((await openMcp(ctx)).canGenerate,403,'此账号没有 Suno 音乐生成工具。')
                else await openRest(ctx).verify()
                return json(200,{ok:true,mode})
            }
            let result
            if(action==='download'){
                const ticket=session.tickets.get(body.ticket)
                ensure(mode==='oauth'&&ticket&&ticket.expires>Date.now(),409,'下载确认已过期或已使用。请前往 Suno 曲库。')
                ensure(body.allowDownloadCredit===true,400,'请先明确同意使用 1 次 Suno 下载额度。')
                session.tickets.delete(body.ticket)
                const client=await openMcp(ctx)
                result=await downloadClip(ctx,client,ticket.id,true).catch(()=>({
                    url:song(ticket.id),message:'未获取下载文件，请在 Suno 检查下载记录和额度。'}))
            }else result=await generate(ctx,musicalRequest(body))
            if(result.bytes){
                if(res.destroyed)return
                res.writeHead(200,{'content-type':result.mime,'content-length':result.bytes.length})
                res.end(result.bytes)
            }else json(202,result)
        }catch(e){
            if(callback)return finish(false)
            if(mode==='oauth'&&e instanceof SunoError&&e.status===401&&session){
                session.grant=undefined
                session.tickets.clear()
                session.error='Suno 登录无效或已过期，请重新连接。'
            }
            if(e?.name==='TimeoutError')return json(504,{error:'Suno 响应超时，请先核对曲库和额度。'})
            json(e instanceof SunoError?e.status:502,{error:safeMessage(e)})
        }finally{
            if(session&&active&&session.active===active)session.active=undefined
        }
    }
    handle.forget=forget
    handle.close=()=>{clearInterval(cleanup);for(const id of sessions.keys())forget(id)}
    return handle
}

