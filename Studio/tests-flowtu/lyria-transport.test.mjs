import test from 'node:test'
import assert from 'node:assert/strict'
import {lyriaRequest,loopbackProxy} from '../server/lyria-transport.mjs'

const url='https://generativelanguage.googleapis.com/v1beta/interactions'
test('only use the enabled local macOS HTTPS proxy for Lyria',()=>{
    const cfg='  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n  HTTPSPort : 17890\n'
    assert.equal(loopbackProxy(cfg),'http://127.0.0.1:17890')
    for(const value of ['',cfg.replace('Enable : 1','Enable : 0'),cfg.replace('127.0.0.1','other.test'),cfg.replace('17890','100000'),cfg.replace('17890','0')])
        assert.equal(loopbackProxy(value),undefined)
})
test('fail closed for untrusted destinations and never repeat an ambiguous paid request',async()=>{
    let n=0
    const reset=async()=>{n++;throw Object.assign(Error('reset'),{code:'ECONNRESET'})}
    await assert.rejects(lyriaRequest(reset,url.replace('.com/','.com.invalid/'),{method:'POST'}),/destination/)
    assert.equal(n,0)
    await assert.rejects(lyriaRequest(reset,url,{method:'POST'}),/reset/)
    assert.equal(n,1)
    const denied=await lyriaRequest(async()=>{n++;return new Response(null,{status:403})},url,{method:'POST'})
    assert.equal(denied.status,403)
    assert.equal(n,2)
})
test('retry only pre-connect failure or interrupted read, and respect cancellation',async()=>{
    for(const [method,code] of [['POST','UND_ERR_CONNECT_TIMEOUT'],['GET','ECONNRESET']]){
        let n=0
        const send=async()=>{
            if(++n===1)throw new Error('network',{cause:{code}})
            return Response.json({ok:true})
        }
        assert.equal((await lyriaRequest(send,url,{method})).status,200)
        assert.equal(n,2)
    }
    const c=new AbortController()
    let calls=0
    await assert.rejects(lyriaRequest(async()=>{
        calls++; c.abort()
        throw new Error('failed',{cause:{code:'EAI_AGAIN'}})
    },url,{method:'POST',signal:c.signal}),{name:'AbortError'})
    assert.equal(calls,1)
})
test('a sequence of pre-TLS resets can recover without duplicating a submission',async()=>{
    let count=0
    const send=async()=>{
        if(++count<=3)throw Object.assign(Error('disconnected before secure TLS connection was established'),{code:'ECONNRESET'})
        return Response.json({status:'completed'})
    }
    assert.equal((await lyriaRequest(send,url,{method:'POST'})).status,200)
    assert.equal(count,4)
})
