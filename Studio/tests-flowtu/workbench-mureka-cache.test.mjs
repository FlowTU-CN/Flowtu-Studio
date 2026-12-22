import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import JSZip from 'jszip'
import {createMurekaSeparator} from '../server/mureka.mjs'

// Use the bundled 20-second MP3, synthetic PCM and a stubbed transport only.
const mp3=readFileSync(new URL('../public/flowtu-simple/drums.mp3',import.meta.url))
const ticket='https://cdn.mureka.cn/example.zip?private-download'
const token='fake-account-secret'
function request(...instruments){
    return {kind:'separate',instruments,reference:{mimeType:'audio/mpeg',data:mp3.toString('base64')}}
}
function pcm(seconds=20){
    const bytes=Buffer.alloc(44+seconds*16000)
    bytes.write('RIFF')
    bytes.writeUInt32LE(bytes.length-8,4)
    bytes.write('WAVEfmt ',8)
    bytes.write('data',36)
    for(const [index,value] of [[16,16],[24,8000],[28,16000],[40,bytes.length-44]])bytes.writeUInt32LE(value,index)
    for(const [index,value] of [[20,1],[22,1],[32,2],[34,16]])bytes.writeUInt16LE(value,index)
    bytes.writeInt16LE(8192,400)
    return bytes
}
const archive=await new JSZip().file('vocals.wav',pcm()).file('bass.wav',pcm()).generateAsync({type:'nodebuffer'})
function stub({submit=()=>Response.json({zip_url:ticket}),get=()=>new Response(archive)}={}){
    const calls=[]
    let account=token
    const service=createMurekaSeparator(()=>account,async(url,init)=>{
        calls.push(init.method??'GET')
        if(init.method==='POST')return submit()
        assert.equal(String(url),ticket)
        assert.equal(init.headers,undefined)
        assert.equal(init.redirect,'error')
        return get()
    })
    return {service,calls,switchAccount:key=>account=key}
}
function safe(error){
    assert.doesNotMatch(error.message+' '+JSON.stringify(error),/private-download|fake-account-secret|cdn\.mureka/)
    return true
}
test('A missing requested instrument preserves the verified result and exposes only detected labels',async()=>{
    const {service,calls}=stub()
    const missing=expected=>err=>{
        assert.equal(err.status,422)
        assert.match(err.message,/改选/)
        assert.equal(err.cached,expected)
        assert.deepEqual(err.available,['Vocals','Bass'])
        return safe(err)
    }
    await assert.rejects(service.generate(request('Guitar')),missing(false))
    await assert.rejects(service.generate(request('Strings')),missing(true))
    const {stems,cached,available}=await service.generate(request('Bass','Guitar'))
    assert.equal(cached,true)
    assert.deepEqual(available,['Vocals','Bass'])
    assert.deepEqual([...stems.keys()],['Bass'])
    assert.deepEqual(Buffer.from(await stems.get('Bass').arrayBuffer()),pcm())
    assert.deepEqual(calls,['POST','GET'])
})
test('Cache keys include exact source bytes, MIME and account, and reads never extend expiry',async t=>{
    t.mock.timers.enable({apis:['Date','setTimeout'],now:1000})
    const {service,calls,switchAccount}=stub()
    const source=request('Vocals')
    assert.equal((await service.generate(source)).cached,false)
    switchAccount('second-stub')
    assert.equal((await service.generate(source)).cached,false)
    switchAccount(token)
    const alternate=request('Bass')
    const changed=Buffer.from(mp3)
    changed[changed.length-100]^=1
    alternate.reference.data=changed.toString('base64')
    assert.equal((await service.generate(alternate)).cached,false)
    // A WAV label on MP3 bytes must not hit the prior MP3 entry.
    await assert.rejects(service.generate({...source,reference:{...source.reference,mimeType:'audio/wav'}}),{status:400})
    t.mock.timers.tick(599999)
    assert.equal((await service.generate(request('Bass'))).cached,true)
    t.mock.timers.tick(1)
    assert.equal((await service.generate(source)).cached,false)
    assert.deepEqual(calls,Array(4).fill(['POST','GET']).flat())
})
test('Another tab cannot duplicate a pending paid submission',async()=>{
    const {service,calls}=stub()
    const first=service.generate(request('Bass'))
    await assert.rejects(service.generate(request('Vocals')),{status:409})
    await first
    assert.equal((await service.generate(request('Vocals'))).cached,true)
    assert.deepEqual(calls,['POST','GET'])
})
test('Only a transient CDN failure retries, and later attempts can reuse a paid download ticket',async()=>{
    let attempt=0
    const {service,calls}=stub({get:()=>++attempt<3?
        new Response('temporary',{status:503,headers:{'Retry-After':'0'}}):new Response(archive)})
    await assert.rejects(service.generate(request('Bass')),err=>err.status===502&&/下载/.test(err.message)&&safe(err))
    assert.deepEqual(calls,['POST','GET','GET'])
    const result=await service.generate(request('Bass'))
    assert.equal(result.cached,true)
    assert.deepEqual(calls,['POST','GET','GET','GET'])
    await service.generate(request('Vocals'))
    assert.equal(calls.length,4)
})
test('A submitted job is never retried on timeout, transport or JSON errors',async()=>{
    for(const [status,message,submit] of [
        [504,/超时/,()=>{throw Object.assign(new Error(token),{cause:{code:'UND_ERR_HEADERS_TIMEOUT'}})}],
        [502,/连接/,()=>{throw Object.assign(new Error(ticket),{code:'ECONNRESET'})}],
        [502,/解析/,()=>new Response(token)],
        [502,/过大/,()=>new Response('x'.repeat(65537))]
    ]){
        const {service,calls}=stub({submit})
        await assert.rejects(service.generate(request('Bass')),err=>err.status===status&&message.test(err.message)&&safe(err))
        assert.deepEqual(calls,['POST'])
    }
})
test('CDN refusals, size violations and corrupt archives never trigger an automatic retry',async()=>{
    for(const [message,get] of [
        [/下载/,()=>new Response(ticket,{status:403})],
        [/大小限制/,()=>new Response(archive,{headers:{'Content-Length':'999999999'}})],
        [/格式/,()=>new Response(token)],
        [/格式/,async()=>new Response(await new JSZip().file('vocals.wav',token).generateAsync({type:'nodebuffer'}))],
        [/时长/,async()=>new Response(await new JSZip().file('bass.wav',pcm(16)).generateAsync({type:'nodebuffer'}))]
    ]){
        const {service,calls}=stub({get})
        await assert.rejects(service.generate(request('Bass')),err=>err.status===502&&message.test(err.message)&&safe(err))
        assert.deepEqual(calls,['POST','GET'])
    }
})
