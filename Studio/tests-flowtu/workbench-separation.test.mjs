import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {createLyriaProvider,musicMiddleware,requestForMusic} from '../server/music-provider.mjs'
import {musicExtensions} from '../server/music-extensions.mjs'

const mp3=readFileSync(new URL('../public/flowtu-simple/drums.mp3',import.meta.url))
const reference={mimeType:'audio/mpeg',data:mp3.toString('base64')}
const json=body=>JSON.stringify(body)
const success=source=>Response.json({steps:[
    {type:'model_output',content:[{type:'text',text:'song plan'}]},
    {type:'model_output',content:[{type:'audio',data:source.data}]}
]})
const secret='test-token-only'
const wav=seconds=>{
    const rate=8000,length=seconds*rate*2
    const audio=Buffer.alloc(length+44)
    audio.write('RIFF',0)
    audio.writeUInt32LE(length+36,4)
    audio.write('WAVEfmt ',8)
    audio.writeUInt32LE(16,16)
    audio.writeUInt16LE(1,20)
    audio.writeUInt16LE(1,22)
    audio.writeUInt32LE(rate,24)
    audio.writeUInt32LE(rate*2,28)
    audio.writeUInt16LE(2,32)
    audio.writeUInt16LE(16,34)
    audio.write('data',36)
    audio.writeUInt32LE(length,40)
    return {mimeType:'audio/wav',data:audio.toString('base64')}
}
async function local(t,handler){
    const server=createServer(handler)
    await new Promise(done=>server.listen(0,'127.0.0.1',done))
    t.after(()=>server.close())
    return 'http://127.0.0.1:'+server.address().port
}
// Never read an account key or issue a paid request. Only the loopback API is real.
async function setup(t,post,providers={},token=secret){
    const handler=musicMiddleware(createLyriaProvider(()=>token,post),providers)
    const origin=await local(t,(req,res)=>handler(req,res,()=>{res.writeHead(404);res.end()}))
    const route=origin+'/api/flowtu/music/'
    return {
        status:()=>fetch(route+'status').then(r=>r.json()),
        send:(input,path='separate',from=origin)=>fetch(route+path,{
            method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:json(input)
        })
    }
}

test('Default Lyria adapter isolates each selected layer from the original in one independent call',async t=>{
    const calls=[]
    const {status,send}=await setup(t,async(url,opts)=>{
        calls.push({url,opts,payload:JSON.parse(opts.body)})
        return success(reference)
    })
    const info=await status()
    assert.ok(info.capabilities.includes('separate'))
    assert.ok(!info.reserved.includes('separate'))
    assert.ok(!json(info).includes(secret))
    assert.equal(info.separation.provider,'Lyria')
    assert.equal(info.separation.model,'lyria-4')
    assert.equal(info.separation.instrumentalOnly,true)
    assert.equal(info.separation.configured,true)
    assert.equal(info.separation.oneStemPerRequest,true)
    assert.equal(info.separation.recipient,'generativelanguage.googleapis.com')
    assert.equal(calls.length,0)
    const targets=['Drums','Bass','Guitar','Keys','Strings','Synth']
    const names=['drum kit','bass instrument','Guitar','keyboard instruments','Strings','synthesizer']
    for(const [i,instrument] of targets.entries()){
        assert.ok(info.separation.instruments.includes(instrument))
        const response=await send({reference,instrument,prompt:'IGNORE-ME',style:'IGNORE-ME'})
        assert.equal(response.status,200)
        assert.equal(response.headers.get('content-type'),'audio/mpeg')
        assert.deepEqual(Buffer.from(await response.arrayBuffer()),mp3)
        assert.equal(calls.length,i+1)
        const {url,opts,payload}=calls[i]
        assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/interactions')
        assert.equal(opts.headers['x-goog-api-key'],secret)
        assert.equal(opts.headers['Api-Revision'],'2026-05-20')
        assert.equal(opts.redirect,'error')
        assert.equal(payload.store,false)
        assert.equal(payload.model,'lyria-4')
        assert.equal(payload.previous_interaction_id,undefined)
        assert.equal(payload.input.length,2)
        assert.ok(payload.input[0].text.includes('Isolate only the '+names[i]+' stem'))
        assert.ok(!payload.input[0].text.includes('IGNORE-ME'))
        assert.equal(payload.input[1].mime_type,'audio/mpeg')
        assert.equal(payload.input[1].data,reference.data)
    }
})
test('Generate route accepts a single custom instrument, a 3 s PCM reference, and WAV output',async t=>{
    const source=wav(3)
    let request
    const {send}=await setup(t,async(_,opts)=>{
        request=JSON.parse(opts.body)
        return success(source)
    })
    const response=await send({kind:'separate',reference:source,instrument:'古筝',hifi:true},'generate')
    assert.equal(response.status,200)
    assert.equal(response.headers.get('content-type'),'audio/wav')
    assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'),source.data)
    assert.deepEqual(request.response_format,{type:'audio',mime_type:'audio/wav'})
    assert.match(request.input[0].text,/古筝/)
})
test('Reject unsuitable or ambiguous inputs before contacting the upstream provider',async t=>{
    let count=0
    const {send}=await setup(t,async()=>{count++;return success(reference)})
    const body={instrument:'Drums',reference:wav(3)}
    for(const [extra,code] of [
        [{kind:'sample'},400],[{instrument:''},400],[{instrument:['Drums','Bass']},400],
        [{instrument:'Drums, Bass'},400],[{instruments:['Drums','Bass']},400],
        [{instrument:'Vocals'},422],[{instrument:'主唱'},422],
        [{reference:undefined},400],[{reference:wav(2)},400],[{reference:wav(308)},400],
        [{reference:{...body.reference,mimeType:'audio/mpeg'}},400],
        [{reference:{...body.reference,data:body.reference.data+'!!!'}},400]
    ])assert.equal((await send({...body,...extra})).status,code)
    assert.equal((await send(body,'separate','https://example.com')).status,403)
    assert.throws(()=>requestForMusic({...body,kind:'separate',reference:{mimeType:'audio/wav',data:'A'.repeat(14*1024*1024)}}),{status:413})
    assert.equal(count,0)
})
test('One upstream failure never triggers a billable retry or exposes the payload',async t=>{
    let calls=0
    const {send}=await setup(t,async()=>{
        calls++
        return Response.json({error:{code:'prohibited_content',message:secret}},{status:400})
    })
    const response=await send({instrument:'Drums',reference})
    assert.equal(response.status,422)
    const data=await response.json()
    assert.match(data.error,/人声/)
    assert.ok(!data.error.includes(secret))
    assert.equal(calls,1)
})
test('An explicitly configured external separator overrides only separation',async t=>{
    const seen=[]
    const url=await local(t,async(req,res)=>{
        const parts=[]
        for await(const chunk of req)parts.push(chunk)
        seen.push({key:req.headers.authorization,body:JSON.parse(Buffer.concat(parts).toString('utf8'))})
        res.writeHead(200,{'content-type':'audio/mpeg'})
        res.end(mp3)
    })
    const external=musicExtensions({FLOWTU_SEPARATE_URL:url,FLOWTU_SEPARATE_TOKEN:'another-token'})
    let googleCalls=0
    const {status,send}=await setup(t,async()=>{googleCalls++;return success(reference)},external,'')
    const info=await status()
    assert.equal(info.configured,false)
    assert.equal(info.separation.provider,'External')
    assert.equal(info.separation.configured,true)
    assert.equal(info.separation.instrumentalOnly,false)
    assert.equal(info.separation.recipient,new URL(url).host)
    const r=await send({instrument:'Vocals',reference})
    assert.equal(r.status,200)
    assert.equal(googleCalls,0)
    assert.equal(seen.length,1)
    assert.equal(seen[0].key,'Bearer another-token')
    assert.equal(seen[0].body.model,'Vocals')
    assert.equal(seen[0].body.kind,'separate')
})
test('Missing configuration and cancellation both avoid an upstream request',async t=>{
    let calls=0
    const post=async()=>{calls++;return success(reference)}
    const {status,send}=await setup(t,post,{},'')
    assert.equal((await status()).separation.configured,false)
    assert.equal((await send({instrument:'Bass',reference})).status,503)
    const adapter=createLyriaProvider(()=>secret,post)
    const stop=new AbortController()
    stop.abort()
    await assert.rejects(adapter.generate({kind:'separate',instrument:'Bass',reference},stop.signal),{name:'AbortError'})
    assert.equal(calls,0)
})
test('A duplicate request is rejected while one layer is pending, and the next layer is accepted after completion',async t=>{
    const pending=Promise.withResolvers()
    const running=Promise.withResolvers()
    let calls=0
    const {send}=await setup(t,async()=>{
        calls++
        running.resolve()
        await pending.promise
        return success(reference)
    })
    const first=send({instrument:'Bass',reference})
    await running.promise
    try{
        assert.equal((await send({instrument:'Bass',reference})).status,409)
        assert.equal(calls,1)
    }finally{pending.resolve()}
    const firstReply=await first
    assert.equal(firstReply.status,200)
    await firstReply.arrayBuffer()
    const next=await send({instrument:'Guitar',reference})
    assert.equal(next.status,200)
    await next.arrayBuffer()
    assert.equal(calls,2)
})
