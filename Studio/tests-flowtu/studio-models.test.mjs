import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createModelSessions} from '../server/studio-models.mjs'

const providers=['gpt','deepseek','suno','lyria','mureka']
const key=(profile,name)=>'private-test-only-'+profile+'-'+name
const cleared=Object.fromEntries(providers.map(id=>[id,false]))
const complete=Object.fromEntries(providers.map(id=>[id,true]))
async function laboratory(t,send,config={}){
    let now=5000
    const forwarded=[],forgotten=[]
    const route=createModelSessions({...config,now:()=>now,send,sunoFactory:()=>{
        const stub=(_,res)=>res.writeHead(204).end()
        stub.forget=id=>forgotten.push(id)
        return stub
    }})
    const server=createServer((req,res)=>route(req,res,()=>{
        if(req.url.startsWith('/api/flowtu/'))forwarded.push({route:req.url,id:req.flowtuSessionId,keys:req.flowtuKeys})
        res.writeHead(204).end()
    }))
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{route.dispose();server.close()})
    const origin='http://127.0.0.1:'+server.address().port
    const request=async({cookie,path='models',body,method,headers}={})=>{
        const payload=body!==undefined
        const reply=await fetch(origin+'/api/flowtu/'+path,{
            method:method??(payload?'POST':'GET'),
            headers:{...(cookie?{cookie}:{}),...(payload?{'content-type':'application/json',origin}:{}),...headers},
            ...(payload?{body:typeof body==='string'?body:JSON.stringify(body)}:{})
        })
        const raw=await reply.text()
        assert(!raw.includes('private-test-only'))
        assert(!JSON.stringify(Object.fromEntries(reply.headers)).includes('private-test-only'))
        return {status:reply.status,headers:reply.headers,cookie:reply.headers.get('set-cookie')?.split(';')[0],
            data:raw?JSON.parse(raw):undefined}
    }
    const write=(cookie,provider,key)=>request({cookie,body:{provider,key}})
    return {request,write,forwarded,forgotten,advance:ms=>{now+=ms}}
}

test('Model sessions isolate five personal keys per browser, expose only presence flags, and delete independently',async t=>{
    const {request,write,forwarded}=await laboratory(t)
    const [a,b]=await Promise.all([request(),request()])
    assert.equal(a.status,200)
    assert.deepEqual(a.data,{personal:cleared})
    assert.notEqual(a.cookie,b.cookie)
    assert.match(a.headers.get('set-cookie'),/^ftstudio_\d+=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/api\/flowtu\//)
    assert.equal(a.headers.get('cache-control'),'no-store')
    const expected={...cleared}
    for(const name of providers){
        expected[name]=true
        const changed=await write(a.cookie,name,key('alice',name))
        assert.equal(changed.status,200)
        assert.deepEqual(changed.data,{personal:expected})
        assert.equal(changed.cookie,undefined)
        assert.deepEqual((await request({cookie:b.cookie})).data,{personal:cleared})
    }
    for(const name of providers)await write(b.cookie,name,key('bob',name))
    for(const [profile,who] of [['alice',a],['bob',b]]){
        for(const path of ['agent/status','music/status','agent','music/generate']){
            assert.equal((await request({cookie:who.cookie,path,...(path.endsWith('status')?{}:{body:{}})})).status,204)
            assert.deepEqual(forwarded.at(-1).keys,Object.fromEntries(providers.map(name=>[name,key(profile,name)])))
            assert.equal(forwarded.at(-1).id,who.cookie.split('=')[1])
        }
    }
    assert.equal((await write(a.cookie,'gpt',key('alice2','gpt'))).status,200)
    await request({cookie:a.cookie,path:'agent/status'})
    assert.equal(forwarded.at(-1).keys.gpt,key('alice2','gpt'))
    for(const name of providers){
        expected[name]=false
        const cleared=await write(a.cookie,name,'')
        assert.deepEqual(cleared.data,{personal:expected})
        assert.deepEqual((await request({cookie:b.cookie})).data,{personal:complete})
        await request({cookie:a.cookie,path:'agent/status'})
        assert(!Object.hasOwn(forwarded.at(-1).keys,name))
    }
    assert.deepEqual((await request({cookie:a.cookie})).data,{personal:cleared})
})

test('Model session status cannot overwrite a login cookie during parallel discovery, and expired sessions block generation',async t=>{
    const {request,write,advance,forwarded,forgotten}=await laboratory(t)
    for(const path of ['music/status','agent/status'])assert.equal((await request({path})).cookie,undefined)
    const {cookie}=await request()
    await write(cookie,'lyria',key('alice','lyria'))
    advance(7*3600000)
    await request({path:'music/status',cookie})
    assert.equal(forwarded.at(-1).keys.lyria,key('alice','lyria'))
    advance(2*3600000)
    assert.equal((await request({cookie})).data.personal.lyria,true)
    advance(8*3600000)
    const n=forwarded.length
    for(const path of ['agent','music/generate','suno/generate']){
        const expired=await request({path,cookie,body:{}})
        assert.equal(expired.status,401)
        assert.equal(expired.cookie,undefined)
    }
    assert.equal(forwarded.length,n)
    assert.deepEqual(forgotten,[cookie.split('=')[1]])
    const replacement=await request({cookie})
    assert.notEqual(replacement.cookie,cookie)
    assert.deepEqual(replacement.data,{personal:cleared})
    await request({path:'music/status',cookie:replacement.cookie})
    assert.deepEqual(forwarded.at(-1).keys,{})
})

test('Model session routes reject cross-origin reads and writes before dispatch',async t=>{
    const {request,forwarded}=await laboratory(t)
    const {cookie}=await request()
    const body={provider:'suno',key:key('alice','suno')}
    for(const path of ['models','suno/login','music/generate','agent']){
        for(const headers of [{origin:'https://another.example'},{origin:''},{origin:'null'},
            {'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'}]){
            const reply=await request({path,cookie,body,headers})
            assert.equal(reply.status,403)
            assert.equal(reply.cookie,undefined)
        }
    }
    for(const path of ['models','suno/status','agent/status','music/status']){
        assert.equal((await request({path,cookie,headers:{origin:'https://another.example'}})).status,403)
        assert.equal((await request({path,cookie,headers:{'sec-fetch-site':'same-site'}})).status,403)
    }
    assert(!forwarded.length)
    assert.deepEqual((await request({cookie})).data,{personal:cleared})
})

test('Model configuration rejects malformed, unsafe or oversized keys without echoing or altering existing data',async t=>{
    const {request,write,forwarded}=await laboratory(t)
    const {cookie}=await request()
    const original=key('alice','deepseek')
    await write(cookie,'deepseek',original)
    for(const body of [
        '{"private-test-only":',
        {provider:'other',key:original},
        {provider:'__proto__',key:original},
        {provider:'constructor',key:original},
        {provider:'suno',key:{value:original}},
        {provider:'deepseek',key:original+' bad'},
        {provider:'deepseek',key:original+'\r\n'},
        {provider:'deepseek',key:original+'a'.repeat(4096)},
        {provider:'deepseek',secret:original},
        {key:original},null
    ])assert.equal((await request({cookie,body})).status,400)
    assert.equal((await request({cookie,body:{key:original},headers:{'content-type':'text/plain'}})).status,415)
    assert.equal((await request({cookie,method:'DELETE',body:{key:original}})).status,405)
    assert.equal((await write(cookie,'gpt',original+'x'.repeat(8192))).status,413)
    assert.deepEqual((await request({cookie})).data,{personal:{...cleared,deepseek:true}})
    await request({cookie,path:'agent/status'})
    assert.deepEqual(forwarded.at(-1).keys,{deepseek:original})
})

test('Credential verification reads only official metadata, rejects arbitrary routes, and never echoes provider errors',async t=>{
    const calls=[]
    const {request,write}=await laboratory(t,async(url,opts)=>{
        calls.push({url,opts})
        if(calls.length>3)return new Response('private-test-only',{status:403})
        const info=url.includes('openai.com')?{id:process.env.FLOWTU_GPT_MODEL||'gpt-5.4-mini'}:
            url.includes('deepseek.com')?{data:[{id:process.env.FLOWTU_DEEPSEEK_MODEL||'deepseek-flash'}]}:{name:'models/lyria-4'}
        return Response.json(info)
    })
    const {cookie}=await request()
    const verify=provider=>request({cookie,path:'models/verify',body:{provider,endpoint:'https://untrusted.example'}})
    assert.equal((await verify('other')).status,400)
    for(const id of ['gpt','deepseek','lyria']){
        const token=key('alice',id)
        await write(cookie,id,token)
        assert.equal((await verify(id)).data.ok,true)
        const {url,opts}=calls.at(-1)
        assert.ok(url.includes('/models'))
        assert.equal(opts.method,'GET')
        assert.equal(opts.redirect,'error')
        assert.equal(opts.body,undefined)
        assert.equal(id==='lyria'?opts.headers['x-goog-api-key']:opts.headers.authorization.split(' ')[1],token)
    }
    assert.deepEqual(calls.map(c=>new URL(c.url).hostname),['api.openai.com','api.deepseek.com','generativelanguage.googleapis.com'])
    assert.equal((await verify('gpt')).status,422)
})

test('Mureka verification reads the authenticated account without exporting balances or causing generation',async t=>{
    const calls=[]
    const send=async(url,opts)=>{
        calls.push({url,opts})
        return Response.json({balance:0,account_id:553,total_spending:8424})
    }
    const ownerMurekaKey=()=>key('owner','mureka')
    for(const personalOnly of [false,true]){
        const {request,write}=await laboratory(t,send,{personalOnly,ownerMurekaKey})
        const {cookie}=await request()
        const verify=headers=>request({cookie,path:'models/verify',headers,body:{provider:'mureka',endpoint:'https://untrusted.example'}})
        const before=calls.length
        // Proxied requests must never use the Mac owner's Mureka credentials.
        assert.equal((await verify()).status,400)
        assert.equal((await verify({'x-flowtu-local-stems':'1','x-forwarded-for':'127.0.0.1'})).status,400)
        assert.equal(calls.length,before)
        const reply=await verify({'x-flowtu-local-stems':'1'})
        if(personalOnly){
            assert.equal(reply.status,400)
            assert.equal(calls.length,before)
        }else{
            assert.deepEqual(reply.data,{ok:true})
            assert.equal(calls.at(-1).opts.headers.authorization,'Bearer '+ownerMurekaKey())
        }
        const person=key('alice','mureka')
        await write(cookie,'mureka',person)
        assert.deepEqual((await verify()).data,{ok:true})
        const {url,opts}=calls.at(-1)
        assert.equal(url,'https://api.mureka.cn/v1/account/billing')
        assert.equal(opts.method,'GET')
        assert.equal(opts.headers.authorization,'Bearer '+person)
        assert.equal(opts.redirect,'error')
        assert.equal(opts.body,undefined)
    }
})

test('Web preview denies legacy personal music channels and still permits Suno cleanup',async t=>{
    const {request,write}=await laboratory(t,()=>assert.fail('no supplier requests'),{platformWeb:true})
    const {cookie}=await request()
    for(const provider of ['suno','lyria','mureka']){
        assert.equal((await write(cookie,provider,key('test',provider))).status,400)
        assert.equal((await request({cookie,path:'models/verify',body:{provider}})).status,400)
    }
    for(const action of ['login','verify','download','generate'])
        assert.equal((await request({cookie,path:'suno/'+action,body:{}})).status,404)
    for(const action of ['callback','result'])
        assert.equal((await request({cookie,path:'suno/'+action})).status,404)
    assert.equal((await request({cookie,path:'suno/status'})).data.configured,false)
    assert.equal((await request({cookie,path:'suno/logout',body:{}})).status,204)
})
