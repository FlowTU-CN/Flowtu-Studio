// Optional Vite dev bridge. Only the local server sees the existing test
// account configuration. No user-selected host or arbitrary proxy paths.
import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'

const upstream='https://test0629.flowtu.cn'
const root='/api/e/me/studio/'
const sessionPath='/api/flowtu/analysis/tempo-session'
const jobPath=/^audio-analyses\/(aa-[0-9a-f]{16})$/
const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1'])

export function tempoPortalMiddleware(file){
    let user
    async function account(){
        const config=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''))
        const auth=Object.fromEntries(Object.entries(config).filter(([name,value])=>
            /^(authorization|cookie)$/i.test(name)&&typeof value==='string'&&value))
        const key=JSON.stringify(auth)
        if(!Object.keys(auth).length)throw Error('login')
        if(user?.key!==key)user={key,auth,id:randomUUID(),assets:new Set(),jobs:new Set(),limit:0}
        return user
    }
    return async (req,res,next)=>{
        const id=req.headers['x-flowtu-tempo']
        if(!id&&req.url!==sessionPath)return next()
        const reply=(code,data)=>{
            if(res.destroyed||res.writableEnded)return
            res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
                'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'})
            res.end(JSON.stringify(data))
        }
        const fail=(code,message)=>reply(code,{ok:false,message})
        const {host,origin}=req.headers
        if(!loopback.has(req.socket.remoteAddress)||!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)||
            req.headers.forwarded||req.headers['x-forwarded-host']||req.headers['sec-fetch-site']!=='same-origin'||
            ((req.method!=='GET'||origin)&&origin!=='http://'+host&&origin!=='https://'+host))
            return fail(403,'请从本机 Studio 发起请求。')
        const session=await account().catch(()=>null)
        if(!session)return fail(401,'本机未配置测试环境登录。')
        if(req.url===sessionPath&&req.method==='GET'&&id==='start')return reply(200,{id:session.id})
        if(id!==session.id)return fail(401,'登录配置已变化，请重新检测。')
        const path=req.url.startsWith(root)?req.url.slice(root.length):''
        const job=jobPath.exec(path)?.[1]
        const method=req.method, size=Number(req.headers['content-length'])
        const headers={...session.auth,Origin:upstream,Referer:upstream+'/studio-next/create',Accept:'application/json'}
        let body
        const abort=new AbortController()
        res.once('close',()=>abort.abort())
        try{
            if(path==='analysis-capabilities'&&method==='GET'){
                session.limit=0
            }else if(path==='analysis-audios'&&method==='POST'){
                if(!session.limit||req.headers['content-type']!=='audio/wav'||!Number.isSafeInteger(size)||size<44||size>session.limit)
                    return fail(400,'请先确认测速能力及 WAV 文件大小。')
                headers['Content-Type']='audio/wav'
                headers['Content-Length']=String(size)
                body=req
            }else if(path==='audio-analyses'&&method==='POST'){
                if(!Number.isSafeInteger(size)||size<1||size>1024)return fail(400,'任务参数无效。')
                let text=''
                for await(const part of req)text+=part
                const task=JSON.parse(text)
                if(!session.limit||!session.assets.has(task.audioKey)||task.kind!=='tempo'||task.mode!=='direct'||
                    !/^[a-f0-9-]{36}$/.test(task.clientRequestId))return fail(403,'只允许创建本次上传的直接测速任务。')
                headers['Content-Type']='application/json'
                body=JSON.stringify({audioKey:task.audioKey,clientRequestId:task.clientRequestId,kind:'tempo',mode:'direct'})
            }else if(!job||!session.jobs.has(job)||!['GET','DELETE'].includes(method)){
                return fail(403,'请求不属于本机测速任务。')
            }
            const response=await fetch(upstream+root+path,{method,headers,body,duplex:'half',
                redirect:'error',signal:abort.signal})
            const payload=await response.json().catch(()=>null)
            if(!payload)return fail(response.ok?502:response.status,'平台返回格式错误。')
            if(response.ok&&payload.ok===true){
                const data=payload.data
                if(path==='analysis-capabilities'){
                    const enabled=data.kinds.some(k=>k.kind==='tempo'&&k.mode==='direct'&&k.enabled===true&&k.creditCost===0)
                    if(enabled)session.limit=Math.min(268435456,data.upload.maxBytes)
                }
                if(path==='analysis-audios'&&/^au-[0-9a-f]{16}$/.test(data.audioKey))session.assets.add(data.audioKey)
                if(path==='audio-analyses'&&data.kind==='tempo')session.jobs.add(data.analysisKey)
            }
            if(response.headers.has('retry-after'))res.setHeader('Retry-After',response.headers.get('retry-after'))
            reply(response.status,payload)
        }catch{
            fail(502,'连接 FlowTU 测速平台失败，请检查网络。')
        }
    }
}

export function tempoPortalPlugin(file){
    if(!file)return false
    return {name:'flowtu-dev-tempo-portal',apply:'serve',
        config:()=>({define:{'import.meta.env.FLOWTU_DEV_TEMPO':'true'}}),
        configureServer(server){server.middlewares.use(tempoPortalMiddleware(file))}}
}
