import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {musicMiddleware,requestForMusic,readAudio} from '../server/music-provider.mjs'

const bytes=readFileSync(new URL('../public/flowtu-simple/drums.mp3',import.meta.url))
const reference={mimeType:'audio/mpeg',data:bytes.toString('base64')}
const fixture={kind:'stem',instrument:'Drums',bpm:110,style:'Alternative',duration:12,tracks:['Bass'],key:'G'}
test('Text generation has no source audio and requests no remote storage',()=>{
    const p=requestForMusic(fixture)
    assert.equal(p.store,false)
    assert.equal(p.model,'lyria-4')
    assert.match(p.input,/110 BPM in G/)
    assert.match(p.input,/Drums/)
    assert.equal(p.response_format,undefined)
    assert.equal(requestForMusic({...fixture,hifi:true}).response_format.mime_type,'audio/wav')
})
test('All edits require a valid reference and use a single stereo output',()=>{
    for(const kind of ['arrange','isolate','remove','swap','extend','replace']){
        assert.throws(()=>requestForMusic({...fixture,kind}),/参考音频/)
        const p=requestForMusic({...fixture,kind,reference})
        assert.equal(p.input[1].data,reference.data)
    }
    assert.throws(()=>requestForMusic({...fixture,reference:{...reference,mimeType:'audio/wav'}}),/MP3/)
    assert.throws(()=>requestForMusic({...fixture,kind:'voice'}),/预留/)
    assert.throws(()=>readAudio({steps:[]}),/未返回/)
})
test('Authenticated local provider boundary, real MP3 round-trip and reserved API',async t=>{
    let calls=0
    const adapter={configured:()=>true,name:'Fixture',model:'local',capabilities:['stem'],async generate(input){
        calls++
        assert.equal(input.kind,'stem')
        return readAudio({steps:[{type:'model_output',content:[{type:'text',text:'plan'}]},{type:'model_output',content:[{type:'audio',data:reference.data}]}]})
    }}
    const route=musicMiddleware(adapter)
    const server=createServer((req,res)=>route(req,res,()=>res.end()))
    await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
    t.after(()=>server.close())
    const origin='http://127.0.0.1:'+server.address().port
    const path=origin+'/api/flowtu/music/'
    const post=(body,sender=origin)=>fetch(path+'generate',{method:'POST',headers:{'Content-Type':'application/json',Origin:sender},body:JSON.stringify(body)})
    assert.equal((await (await fetch(path+'status')).json()).model,'local')
    assert.equal((await post(fixture,'https://example.org')).status,403)
    assert.equal((await post({...fixture,kind:'voice'})).status,501)
    const r=await post(fixture)
    assert.equal(r.headers.get('content-type'),'audio/mpeg')
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes)
    assert.equal(calls,1)
})

import {musicExtensions} from '../server/music-extensions.mjs'
test('Per-operation provider returns audio or a job ID and uses a separate token',async t=>{
    assert.deepEqual(musicExtensions({}),{})
    assert.throws(()=>musicExtensions({FLOWTU_AMP_URL:'http://example.org'}),/HTTPS/)
    const headers=[]
    const receiver=createServer(async(req,res)=>{
        for await (const _ of req) { /* drain */ }
        headers.push(req.headers.authorization)
        if(req.url==='/amp'){
            res.writeHead(200,{'content-type':'audio/mpeg'})
            res.end(bytes)
        }else{
            res.writeHead(202,{'content-type':'application/json'})
            res.end(JSON.stringify({jobId:'1234',private:'not for the client'}))
        }
    })
    await new Promise(ok=>receiver.listen(0,'127.0.0.1',ok))
    t.after(()=>receiver.close())
    const url='http://127.0.0.1:'+receiver.address().port
    const routes=musicExtensions({FLOWTU_AMP_URL:url+'/amp',FLOWTU_AMP_TOKEN:'unit-test-only',FLOWTU_VOICE_TRAINING_URL:url+'/voice'})
    const signal=new AbortController().signal
    assert.deepEqual((await routes.amp.generate({reference},signal)).bytes,bytes)
    assert.deepEqual(await routes['voice-training'].generate({reference},signal),{jobId:'1234'})
    assert.deepEqual(headers,['Bearer unit-test-only',undefined])
})
