import test from 'node:test'
import assert from 'node:assert/strict'
import {studioDevSession} from '../server/studio-dev-session.mjs'

const loginOrigin = 'http://localhost:5199', target = 'https://test.example'
function response() {
    return {headers:{},status:200,body:'',setHeader(key,value){this.headers[key]=value},writeHead(status){this.status=status;return this},end(body=''){this.body=body}}
}
test('dev session validates the local login, exposes only an opaque cookie and scopes auth to Studio APIs', async () => {
    let clock = 100, validations = 0
    const session = studioDevSession({target,loginOrigin,now:()=>clock,fetcher:async (url,options)=>{
        validations++
        assert.equal(String(url),target+'/api/e/studio/projects')
        assert.equal(options.headers.Authorization,'Bearer fixture-private')
        assert.equal(options.redirect,'error')
        return Response.json({accountId:'fixture'})
    }})
    const connect = async origin => {
        const res=response()
        await session.middleware({url:'/__flowtu_studio_dev_session',method:'POST',headers:{origin,authorization:'Bearer fixture-private'}},res,()=>assert.fail('session must be handled'))
        return res
    }
    assert.equal((await connect('https://external.example')).status,403)
    assert.equal(validations,0)
    const res=await connect(loginOrigin), cookie=res.headers['Set-Cookie'].split(';')[0]
    assert.equal(res.status,200)
    assert.match(res.headers['Set-Cookie'],/HttpOnly; SameSite=Strict; Path=\/api\/e/)
    assert.ok(!JSON.stringify(res).includes('fixture-private'))
    assert.deepEqual(JSON.parse(res.body),{accountId:'fixture',target})
    const request = async (path,authorization) => {
        const req={url:path,headers:{cookie,authorization}}
        let next=false
        await session.middleware(req,response(),()=>next=true)
        assert.ok(next)
        return req
    }
    const api=await request('/api/e/studio/projects')
    assert.equal(api.headers.authorization,'Bearer fixture-private')
    assert.equal(api.headers.cookie,undefined)
    assert.equal((await request('/api/e/studio/projects','Bearer explicit')).headers.authorization,'Bearer explicit')
    assert.equal((await request('/studio/main.js')).headers.authorization,undefined)
    assert.equal((await request('/api/elsewhere')).headers.authorization,undefined)
    clock+=3600001
    assert.equal((await request('/api/e/studio/projects')).headers.authorization,undefined)
    const second=await connect(loginOrigin)
    session.clear()
    const req={url:'/api/e/studio/projects',headers:{cookie:second.headers['Set-Cookie'].split(';')[0]}}
    await session.middleware(req,response(),()=>{})
    assert.equal(req.headers.authorization,undefined)
})
test('dev login rejects unavailable or unsigned accounts and non-loopback login origins',async()=>{
    assert.throws(()=>studioDevSession({target,loginOrigin:'https://remote.example'}),/loopback/)
    const session=studioDevSession({target,loginOrigin,fetcher:async()=>new Response('',{status:401})})
    const res=response()
    await session.middleware({url:'/__flowtu_studio_dev_session',method:'POST',headers:{origin:loginOrigin,authorization:'Bearer fixture-invalid'}},res,()=>{})
    assert.equal(res.status,401)
    assert.equal(res.headers['Set-Cookie'],undefined)
})
