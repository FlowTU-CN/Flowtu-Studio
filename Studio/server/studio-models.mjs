import {lyriaRequest} from './lyria-transport.mjs'
import {localGptKey} from './studio-local-gpt.mjs'
import {randomBytes} from 'node:crypto'
import {readLyriaKey} from './music-provider.mjs'
import {readMurekaKey} from './mureka.mjs'
import {createSunoMiddleware} from './studio-suno.mjs'

const base='/api/flowtu/models'
const providers=['gpt','deepseek','lyria','mureka','suno']
const local=/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/
const ips=['127.0.0.1','::1','::ffff:127.0.0.1']
const lifespan=8*3600*1000
const keyPattern=/^[\x21-\x7e]{1,4096}$/

// Read-only metadata. Mureka has no model-list probe and only the shape of its account response is checked. Never submit a prompt or upload a sample while verifying a credential.
async function verify(provider,keys,json,send,ownerKey,ownerMurekaKey){
    const gpt=process.env.FLOWTU_GPT_MODEL?.trim()||'gpt-5.4-mini'
    const deepseek=process.env.FLOWTU_DEEPSEEK_MODEL?.trim()||'deepseek-flash'
    let url,headers
    if(provider==='lyria'){
        const key=keys.lyria||readLyriaKey()
        if(key)headers={'x-goog-api-key':key}
        url='https://generativelanguage.googleapis.com/v1beta/models/lyria-4'
    }else if(provider==='mureka'){
        const key=keys.mureka||ownerMurekaKey?.()
        if(key)headers={authorization:'Bearer '+key}
        url='https://api.mureka.cn/v1/account/billing'
    }else if(provider==='gpt'||provider==='deepseek'){
        const token=keys[provider]||(provider==='gpt'?ownerKey?.()??process.env.FLOWTU_GPT_KEY:process.env.FLOWTU_DEEPSEEK_KEY)?.trim()
        if(token)headers={authorization:'Bearer '+token}
        url=provider==='gpt'?'https://api.openai.com/v1/models/'+encodeURIComponent(gpt):'https://api.deepseek.com/models'
    }else return json(400,{error:'不支持该验证方式。'})
    if(!headers)return json(400,{error:'请先保存密钥。'})
    try{
        const options={headers,method:'GET',redirect:'error',signal:AbortSignal.timeout(12000)}
        const res=await (provider==='lyria'?lyriaRequest(send,url,options):send(url,options))
        if(!res.ok){
            await res.body?.cancel()
            return json(422,{error:res.status===429?'验证受限，请稍后重试。':provider==='mureka'?'无法验证 Mureka，请检查密钥与账户权限。':'未能读取模型信息，请检查密钥、地区与模型读取权限。'})
        }
        const data=await res.json()
        const found=provider==='mureka'?Number.isFinite(data?.balance):provider==='lyria'?data.name==='models/lyria-4':provider==='gpt'?data.id===gpt:
            Array.isArray(data.data)&&data.data.some(m=>m.id===deepseek)
        return found?json(200,{ok:true}):json(422,{error:'已连接，未确认当前模型的访问权限。'})
    }catch{return json(502,{error:'无法连接供应商，请检查网络。'})}
}

// Keys are session overrides, never injected into process.env, HTML, project state or disk.
export function createModelSessions({now=Date.now, send=fetch, sunoFactory=createSunoMiddleware, platformWeb=false, personalOnly=false,ownerKey,ownerMurekaKey}={}){
    const sessions=new Map()
    function drop(id){
        const s=sessions.get(id)
        if(!s)return
        s.keys=Object.create(null)
        sessions.delete(id)
        suno.forget?.(id)
    }
    const suno=sunoFactory({getSession:req=>sessions.get(req.flowtuSessionId)})
    function purge(){
        for(const [id,s] of sessions)if(now()-s.last>=lifespan)drop(id)
    }
    const timer=setInterval(purge,60_000)
    timer.unref()
    function route(req,res,next){
        const path=req.url.split('?')[0]
        if(!/^\/api\/flowtu\/(models|music|agent|suno)(?:\/|$)/.test(path))return next()
        res.setHeader('Cache-Control','no-store')
        res.setHeader('Cross-Origin-Resource-Policy','same-origin')
        res.setHeader('X-Content-Type-Options','nosniff')
        const json=(status,body)=>{
            if(res.destroyed||res.headersSent)return
            res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
            res.end(JSON.stringify(body))
        }
        // The Web client only uses platform music permissions. Do not accept
        // legacy OAuth callbacks or music keys in Vite dev/preview either.
        if(platformWeb&&path.startsWith('/api/flowtu/suno/')){
            if(path==='/api/flowtu/suno/status'&&req.method==='GET')
                return json(200,{configured:false,connected:false,mode:'none'})
            if(path!=='/api/flowtu/suno/logout'||req.method!=='POST')return json(404,{error:'Suno 暂不可用。'})
        }
        const {host,origin,cookie=''}=req.headers
        const callback=['/api/flowtu/suno/callback','/api/flowtu/suno/result'].includes(path) && req.method==='GET'
        const protocol=req.socket.encrypted?'https:':'http:'
        if(!ips.includes(req.socket.remoteAddress)||!local.test(host)||req.headers.forwarded||req.headers['x-forwarded-host']||
            (!callback&&((origin||req.method!=='GET')&&origin!==protocol+'//'+host ||
            ['cross-site','same-site'].includes(req.headers['sec-fetch-site']))))
            return json(403,{error:'模型服务仅限本机同源访问。'})
        purge()
        const name='ftstudio_'+req.socket.localPort
        const id=cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)
        let session=sessions.get(id)
        if(session?.host!==host)session=undefined
        // Parallel discovery by generation and the planner must never overwrite a login cookie.
        const boot=path===base&&req.method==='GET'
        if(!session&&id&&!boot&&!callback&&req.method==='POST'&&path!==base)
            return json(401,{error:'个人会话已失效，请打开模型与账号，重新确认计费来源。'})
        if(!session&&(boot||path===base||!id&&req.method==='POST')){
            if(sessions.size>=128)return json(429,{error:'本机会话已满。'})
            session={id:randomBytes(32).toString('base64url'),last:now(),host,keys:Object.create(null)}
            sessions.set(session.id,session)
            res.setHeader('Set-Cookie',name+'='+session.id+'; HttpOnly; SameSite=Lax; Path=/api/flowtu/'+(req.socket.encrypted?'; Secure':''))
        }
        if(session){
            session.last=now()
            req.flowtuSessionId=session.id
            req.flowtuKeys={...session.keys}
        }
        if(path.startsWith('/api/flowtu/suno/'))return suno(req,res,next)
        const checking=path===base+'/verify'
        if(path!==base&&!checking)return next()
        if(checking&&req.method!=='POST')return json(405,{error:'验证仅支持 POST。'})
        const status=()=>json(200,{personal:Object.fromEntries(providers.map(p=>[p,!!session.keys[p]]))})
        if(boot)return status()
        if(req.method!=='POST')return json(405,{error:'不支持此操作。'})
        if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return json(415,{error:'请选择 JSON 格式。'})
        const chunks=[]
        let size=0
        req.on('data',chunk=>{size+=chunk.length;if(size<=8192)chunks.push(chunk)})
        req.on('end',()=>{
            if(size>8192)return json(413,{error:'密钥过长。'})
            let data
            try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{}
            if(platformWeb&&!['gpt','deepseek'].includes(data?.provider))
                return json(400,{error:'音乐模型由平台账号授权。'})
            // Guest sessions must never verify with a server-side fallback credential.
            if(checking&&personalOnly&&!session.keys[data?.provider])return json(400,{error:'请先保存个人密钥。'})
            if(checking){
                // Only direct loopback clients may fall back to the owner's Mureka key.
                // The site gateway strips the local-client marker, even for forwarded loopback requests.
                const direct=!personalOnly&&req.headers['x-flowtu-local-stems']==='1'&&!req.headers['x-forwarded-for']
                return void verify(data?.provider,session.keys,json,send,ownerKey,direct?ownerMurekaKey:undefined)
            }
            if(!providers.includes(data?.provider)||typeof data.key!=='string'||(data.key!==''&&!keyPattern.test(data.key)))
                return json(400,{error:'请检查模型与密钥格式。'})
            if(data.key)session.keys[data.provider]=data.key
            else delete session.keys[data.provider]
            status()
        })
    }
    route.dispose=()=>{clearInterval(timer);for(const id of sessions.keys())drop(id);suno.close?.()}
    return route
}
export function studioModelsPlugin(){
    const install=server=>{
        const route=createModelSessions({platformWeb:true,ownerKey:localGptKey,ownerMurekaKey:readMurekaKey})
        server.middlewares.use(route)
        server.httpServer?.once('close',route.dispose)
    }
    return {name:'flowtu-studio-models',configureServer:install,configurePreviewServer:install}
}
