import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {createSunoMiddleware} from '../server/studio-suno.mjs'
import {downloadAudio} from '../server/studio-suno-common.mjs'

const api='https://api.suno.com'
const issuer='https://studio-api-prod.suno.com/api/v2/external/oauth'
const scopes=['api:v0','credits:spend','library:read','library:write','download']
const token='fixture-access-token',key='fixture-platform-key',code='fixture-code'
const music=https=>https+'/made.mp3'
const cdn=music('https://cdn1.suno.ai')
const author='fixture-client'
const audio=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(96)])
const json=x=>Response.json(x)
const props=fields=>({type:'object',properties:Object.fromEntries(fields.map(k=>[k,{type:'string'}]))})
const tools=[
    {name:'audio-create',inputSchema:props(['description','instrumental','idempotency_key','duration'])},
    {name:'audio-download',inputSchema:props(['id','confirm','format'])},
    {name:'audio-wait',inputSchema:props(['ids','until'])},
    {name:'not-an-authorized-tool',inputSchema:props([])}
]
const musicRequest={prompt:'warm jazz instrumental',duration:7.5,bpm:98,style:'late night',key:'Am',instrumental:true}

async function setup(t,options={}){
    const requests=[],calls=[],grants=new Map(),events=[]
    const fetcher=async(url,init)=>{
        const body=init.body&&new Headers(init.headers).get('content-type')!=='application/x-www-form-urlencoded'?JSON.parse(init.body):
            init.body?Object.fromEntries(new URLSearchParams(init.body)):undefined
        requests.push({url,init,body})
        if(init.signal?.aborted)throw init.signal.reason
        if(url===api+'/.well-known/oauth-protected-resource/mcp')
            return json({authorization_servers:[options.redirectIssuer??issuer],resource:api+'/mcp',scopes_supported:scopes})
        if(url==='https://studio-api-prod.suno.com/.well-known/oauth-authorization-server/api/v2/external/oauth')
            return json({issuer,token_endpoint:issuer+'/token/',registration_endpoint:issuer+'/register/',
                authorization_endpoint:issuer+'/authorize/',revocation_endpoint:issuer+'/revoke_token/',
                code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']})
        if(url===issuer+'/register/')return json({client_id:author,redirect_uris:body.redirect_uris,token_endpoint_auth_method:'none'})
        if(url===issuer+'/token/')return options.deny?new Response('failed '+token,{status:400}):
            json({access_token:token,token_type:'Bearer',refresh_token:'not-for-storage',expires_in:3600})
        if(url===issuer+'/revoke_token/')return json({})
        if(url===api+'/mcp'){
            const {id,method,params}=body
            if(method==='notifications/initialized')return new Response(null,{status:202})
            let result
            if(method==='initialize')result={protocolVersion:'2025-06-18',serverInfo:{name:'Suno'},capabilities:{tools:{}}}
            else if(method==='tools/list')result={tools:options.tools??tools}
            else if(method==='tools/call'){
                calls.push(params)
                if(options.call)result=await options.call(params,calls)
                else if(params.name==='audio-create')result={content:[{type:'text',text:'two clips\n{"id":"clip-1","clip_ids":["clip-1","clip-2"],"status":"submitted"}'}]}
                else if(params.name==='audio-wait')result={structuredContent:{clips:[{id:'clip-1',status:'error'},
                    {id:'clip-2',status:'complete',audio_url:'https://cdn1.suno.ai/preview.mp3'}]}}
                else if(params.name==='audio-download'){
                    const confirmed=params.arguments.confirm
                    result={structuredContent:!confirmed&&!options.free?{status:'requires_credit',credits_remaining:1}:{status:'ready',url:cdn}}
                }
            }
            const output={jsonrpc:'2.0',id,result}
            events.push(method)
            if(method==='initialize')return Response.json(output,{headers:{'mcp-session-id':'fixture-session-id'}})
            if(method==='tools/list')return json(output)
            return new Response(': heartbeat\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\nevent: message\r\ndata: '+JSON.stringify(output)+'\r\n\r\n',{headers:{'Content-Type':'text/event-stream; charset=utf-8'}})
        }
        if(url===cdn)return new Response(audio,{headers:{'content-type':'audio/mpeg'}})
        if(url===api+'/v0/account/usage')return json({privateData:'not sent to browser'})
        if(url===api+'/v0/audio')return options.post?options.post():json({id:'rest-1',status:'submitted'})
        if(url===api+'/v0/audio/rest-1')return json({id:'rest-1',status:'complete',audio_url:options.audioUrl||cdn})
        throw Error('unexpected fetch '+url)
    }
    const handler=createSunoMiddleware({fetcher,getSession:req=>grants.get(req.headers.cookie),delay:async()=>{}})
    const server=createServer((req,res)=>handler(req,res,()=>res.writeHead(404).end()))
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{handler.close();server.close()})
    const origin='http://127.0.0.1:'+server.address().port
    const root=origin+'/api/flowtu/suno/'
    const a={id:'alice',keys:{}},b={id:'bob',keys:{}}
    grants.set('sid=a',a);grants.set('sid=b',b)
    const send=(path,body,who='a',headers={})=>fetch(root+path,{
        headers:{cookie:'sid='+who,...(body?{'content-type':'application/json',origin}:{}),...headers},
        method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{}),redirect:'manual'
    })
    const status=async who=>(await send('status',undefined,who)).json()
    const login=async(who='a')=>{
        const res=await send('login',{},who)
        const {url}=await res.json()
        return new URL(url)
    }
    const callback=(auth,who='a',extra={code})=>send('callback?'+new URLSearchParams({state:auth.searchParams.get('state'),...extra}),undefined,who)
    const connect=async()=>{
        const auth=await login()
        assert.equal((await callback(auth)).status,303)
        assert.equal((await status()).connected,true)
    }
    return {root,a,b,calls,events,requests,login,connect,callback,send,status,handler}
}

test('Suno OAuth pins official metadata and exchanges a one-use code with session-bound S256 PKCE',async t=>{
    const {root,send,status,requests,callback,login}=await setup(t)
    assert.equal((await status()).configured,false)
    assert.equal((await send('login',{},'a',{origin:'https://untrusted.example'})).status,403)
    assert.equal((await send('login',{},'unknown')).status,401)
    assert.equal((await send('login',{},'a',{'x-forwarded-host':'example.org'})).status,403)
    assert.equal(requests.length,0)
    const url=await login(),profile=url.searchParams
    assert.equal(url.origin+url.pathname,issuer+'/authorize/')
    assert.equal(profile.get('client_id'),author)
    assert.equal(profile.get('redirect_uri'),root+'callback')
    assert.equal(profile.get('resource'),api+'/mcp')
    assert.equal(profile.get('code_challenge_method'),'S256')
    assert(!profile.has('code_verifier'))
    assert(!profile.get('scope').includes('offline_access'))
    assert.equal((await status()).pending,true)
    assert.equal((await callback(url,'b')).headers.get('location'),'/api/flowtu/suno/result?ok=0')
    assert.equal((await status('b')).connected,false)
    await send('callback?state=wrong&code='+code)
    assert(!requests.some(r=>r.url===issuer+'/token/'))
    const reply=await callback(url)
    assert.equal(reply.status,303)
    assert.equal(reply.headers.get('location'),'/api/flowtu/suno/result?ok=1')
    assert.equal(reply.headers.get('referrer-policy'),'no-referrer')
    const exchange=requests.at(-1)
    assert.equal(exchange.url,issuer+'/token/')
    assert.equal(exchange.init.redirect,'error')
    assert.equal(exchange.body.code,code)
    assert.equal(exchange.body.redirect_uri,root+'callback')
    assert.equal(profile.get('code_challenge'),createHash('sha256').update(exchange.body.code_verifier).digest('base64url'))
    const connected=await status()
    assert.equal(connected.mode,'oauth')
    assert.equal(connected.connected,true)
    assert(!JSON.stringify(connected).includes(token))
    await callback(url)
    assert.equal(requests.filter(r=>r.url===issuer+'/token/').length,1)
    assert.equal((await send('logout',{})).status,200)
    assert.equal((await status()).connected,false)
    assert.equal(requests.at(-1).url,issuer+'/revoke_token/')
    assert.equal(requests.at(-1).body.token,token)
})

test('Suno OAuth refuses replaced issuer, sanitizes denied grants and expires browser association',async t=>{
    const poisoned=await setup(t,{redirectIssuer:'https://example.org'})
    assert.equal((await poisoned.send('login',{})).status,502)
    assert.equal(poisoned.requests.length,1)
    const denied=await setup(t,{deny:true})
    await denied.callback(await denied.login())
    const report=await denied.status()
    assert(!report.connected&&report.error&&!report.error.includes(token))
    const fresh=await setup(t)
    await fresh.connect()
    fresh.handler.forget(fresh.a.id)
    assert.equal((await fresh.status()).mode,'none')
})

test('Suno OAuth handles JSON and SSE, inserts first complete candidate and separates download credit consent',async t=>{
    const {send,connect,calls,events,requests}=await setup(t)
    await connect()
    const verify=await send('verify',{})
    assert.equal(verify.status,200)
    assert.equal(calls.length,0)
    const res=await send('generate',{...musicRequest,allowDownloadCredit:true,confirm:true})
    assert.equal(res.status,202)
    const {url,ticket}=await res.json()
    assert.equal(url,'https://suno.com/song/clip-2')
    assert.match(ticket,/^[\w-]{43}$/)
    assert.deepEqual(calls.map(c=>c.name),['audio-create','audio-wait','audio-download'])
    assert.equal(calls[0].arguments.duration,15)
    assert.equal(calls[0].arguments.instrumental,true)
    assert(calls[0].arguments.description.includes('98 BPM'))
    assert.equal(calls[0].arguments.style,undefined)
    assert.deepEqual(calls[1].arguments,{ids:['clip-1','clip-2'],until:'complete'})
    assert.deepEqual(calls[2].arguments,{id:'clip-2',format:'mp3'})
    assert(!requests.some(r=>r.url===cdn||r.url.includes('/preview')))
    assert(events.includes('tools/list'))
    assert.equal((await send('download',{ticket,allowDownloadCredit:true},'b')).status,401)
    assert.equal((await send('download',{ticket})).status,400)
    const download=await send('download',{ticket,allowDownloadCredit:true})
    assert.equal(download.status,200)
    assert.equal(download.headers.get('content-type'),'audio/mpeg')
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),audio)
    assert.equal((await send('download',{ticket,allowDownloadCredit:true})).status,409)
    assert.equal(calls.filter(c=>c.name==='audio-create').length,1)
    assert.equal(calls.filter(c=>c.arguments.confirm===true).length,1)
    const asset=requests.find(r=>r.url===cdn)
    assert(!asset.init.headers.authorization)
    for(const r of requests.filter(r=>r.url===api+'/mcp')){
        assert.equal(r.init.headers.authorization,'Bearer '+token)
        if(r.body.method==='initialize')continue
        assert.equal(r.init.headers['Mcp-Session-Id'],'fixture-session-id')
        assert.equal(r.init.headers['MCP-Protocol-Version'],'2025-06-18')
    }
})

test('Suno schedules one direct eligible download, otherwise returns a song link without attempting the preview',async t=>{
    const yes=await setup(t,{free:true})
    await yes.connect()
    assert.equal((await yes.send('generate',musicRequest)).status,200)
    assert.equal(yes.calls.filter(c=>c.name==='audio-download').length,1)
    const no=await setup(t,{tools:tools.filter(t=>t.name!=='audio-download')})
    await no.connect()
    const fallback=await no.send('generate',musicRequest)
    assert.equal(fallback.status,202)
    const meta=await fallback.json()
    assert(!meta.ticket)
    assert.equal(meta.url,'https://suno.com/song/clip-2')
    assert(!no.requests.some(r=>r.url.includes('/preview')))
    const incompatible=await setup(t,{tools:tools.slice(1)})
    await incompatible.connect()
    assert.equal((await incompatible.send('generate',musicRequest)).status,502)
    assert.equal(incompatible.calls.length,0)
})

test('Suno Platform Key stays server-side and is not forwarded to a CDN, other session, or changed provider',async t=>{
    const {a,status,send,requests}=await setup(t)
    a.keys.suno=key
    assert.equal((await status()).mode,'key')
    assert.equal((await status('b')).mode,'none')
    assert(!requests.length)
    assert.equal((await send('generate',musicRequest,'b')).status,401)
    assert.equal((await send('generate',{...musicRequest,mode:'oauth'})).status,409)
    assert.equal((await send('generate',{...musicRequest,reference:'excluded'})).status,400)
    assert.equal((await send('generate',{...musicRequest,kind:'separate'})).status,400)
    assert(!requests.length)
    assert.deepEqual(await (await send('verify',{})).json(),{ok:true,mode:'key'})
    const res=await send('generate',{...musicRequest,secret:'excluded',token:'excluded',tracks:['private filename']})
    assert.equal(res.status,200)
    assert.equal(res.headers.get('content-type'),'audio/mpeg')
    assert.equal(requests.filter(r=>r.url===api+'/v0/audio').length,1)
    const create=requests[1]
    assert.equal(create.init.headers.authorization,'Bearer '+key)
    assert.equal(create.init.redirect,'error')
    assert.deepEqual(Object.keys(create.body),['description','instrumental'])
    assert(!JSON.stringify(create.body).includes('excluded'))
    assert(!JSON.stringify(create.body).includes('private filename'))
    assert.deepEqual(requests.at(-1).init.headers,{accept:'audio/*, application/octet-stream'})
    const untrusted=await setup(t,{audioUrl:'http://localhost:3333/private'})
    untrusted.a.keys.suno=key
    assert.equal((await untrusted.send('generate',musicRequest)).status,202)
    assert(!untrusted.requests.some(r=>r.url.includes('localhost')))
})

test('Suno never retries creation on malformed, redirected, or failed upstream responses',async t=>{
    const {send,a,requests}=await setup(t,{post:()=>new Response('internal: '+key,{status:401})})
    a.keys.suno=key
    const response=await send('generate',musicRequest)
    assert.equal(response.status,401)
    assert(!(await response.text()).includes(key))
    assert.equal(requests.length,1)
    const badUrls=['https://cdn1.suno.ai.attacker.tld/test','http://cdn1.suno.ai/test','https://user:pass@cdn1.suno.ai/',
        'https://api.suno.com/v0/audio/abc/stream','https://cdn1.suno.ai/stream','https://cdn1.suno.ai:1234/']
    const signal=AbortSignal.timeout(3000)
    for(const url of badUrls)await assert.rejects(downloadAudio(()=>assert.fail(),url,signal),/可信下载地址/)
    let calls=0
    await assert.rejects(downloadAudio(()=>{calls++;return Response.redirect('http://localhost/private')},cdn,signal),/可信下载地址/)
    assert.equal(calls,1)
    await assert.rejects(downloadAudio(()=>new Response('invalid',{headers:{'Content-Type':'audio/mpeg'}}),cdn,signal),/无法识别|可导入/)
})


test('Studio host cookie binds Suno OAuth callback, isolates browser profiles, and expires grants',async t=>{
    const {createModelSessions}=await import('../server/studio-models.mjs')
    const routes=[]
    const fetcher=async(url,init)=>{
        routes.push(url)
        if(url===api+'/.well-known/oauth-protected-resource/mcp')
            return json({authorization_servers:[issuer],resource:api+'/mcp',scopes_supported:scopes})
        if(url==='https://studio-api-prod.suno.com/.well-known/oauth-authorization-server/api/v2/external/oauth')
            return json({issuer,token_endpoint:issuer+'/token/',registration_endpoint:issuer+'/register/',
                authorization_endpoint:issuer+'/authorize/',code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']})
        if(url===issuer+'/register/')return json({client_id:author,token_endpoint_auth_method:'none'})
        if(url===issuer+'/token/'){
            await handshake
            return json({access_token:token,token_type:'Bearer',expires_in:3200})
        }
        throw Error('unexpected external call')
    }
    let release,clock=1
    const handshake=new Promise(resolve=>{release=resolve})
    const router=createModelSessions({now:()=>clock,sunoFactory:config=>createSunoMiddleware({...config,fetcher})})
    const server=createServer((req,res)=>router(req,res,()=>res.writeHead(404).end()))
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{release();router.dispose();server.close()})
    const origin='http://127.0.0.1:'+server.address().port
    const base=origin+'/api/flowtu/'
    const cookie=async()=>{
        const cookie=(await fetch(base+'models')).headers.get('set-cookie')
        assert.match(cookie,/HttpOnly/i)
        assert.match(cookie,/SameSite=Lax/i)
        return cookie.split(';')[0]
    }
    const alice=await cookie(),bob=await cookie()
    const status=async cookie=>(await fetch(base+'suno/status',{headers:{cookie}})).json()
    const post=async(path,data,cookie)=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json',cookie,origin},body:JSON.stringify(data)})
    const result=await (await post('suno/login',{},alice)).json()
    const state=new URL(result.url).searchParams.get('state')
    const back=async cookie=>fetch(base+'suno/callback?state='+state+'&code=example',{
        headers:{'sec-fetch-site':'cross-site',cookie},redirect:'manual'})
    assert.equal((await back(bob)).headers.get('location'),'/api/flowtu/suno/result?ok=0')
    const pending=back(alice)
    for(let i=0;i<30&&routes.at(-1)!==issuer+'/token/';i++)await status(alice)
    assert.equal(routes.at(-1),issuer+'/token/')
    assert.equal((await status(alice)).pending,true)
    release()
    assert.equal((await pending).headers.get('location'),'/api/flowtu/suno/result?ok=1')
    assert.equal((await status(alice)).mode,'oauth')
    assert.equal((await status(bob)).mode,'none')
    assert.equal((await post('models',{provider:'suno',key},bob)).status,200)
    assert.equal((await status(bob)).mode,'key')
    assert.equal((await status(alice)).mode,'oauth')
    clock+=9*3600*1000
    assert.equal((await status(alice)).mode,'none')
    assert.equal((await status(bob)).mode,'none')
    assert.equal((await post('suno/generate',musicRequest,bob)).status,401)
})

test('Suno blocks concurrent paid requests from a single browser session',async t=>{
    let release
    const finish=new Promise(resolve=>{release=resolve})
    const {a,send,status,requests}=await setup(t,{post:async()=>{await finish;return json({id:'rest-1',status:'submitted'})}})
    t.after(()=>release())
    a.keys.suno=key
    const first=send('generate',musicRequest)
    for(let i=0;i<30&&!requests.length;i++)await status()
    assert.equal(requests.length,1)
    assert.equal((await send('generate',musicRequest)).status,409)
    release()
    assert.equal((await first).status,200)
    assert.equal(requests.filter(r=>r.url===api+'/v0/audio').length,1)
})
