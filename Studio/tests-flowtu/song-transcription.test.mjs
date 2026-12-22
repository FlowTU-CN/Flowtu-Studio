import assert from 'node:assert/strict'
import test from 'node:test'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'
import {registerHooks} from 'node:module'
import {studioAgentMiddleware} from '../server/studio-agent.mjs'
import {wavBytes} from '../src/flowtu/producer-audio.mjs'

// Exercise the real middleware without opening a socket or reading personal keys.
const url='/api/flowtu/agent/song-transcription',host='127.0.0.1:4189'
const headers={'content-type':'audio/wav','x-flowtu-action':'transcribe-song'}
const token='fixture-gpt-secret',env={FLOWTU_GPT_KEY:token}
const wave=Buffer.from(wavBytes([Float32Array.from({length:24000},(_,i)=>.12*Math.sin(i/7))],24000))
const song={lyrics:'一条小船\n又一条小船',prompt:'钢琴伴奏，轻柔女声'}
const completion=(body=song,finish_reason='stop')=>Response.json({choices:[{finish_reason,
    message:{content:typeof body==='string'?body:JSON.stringify(body)}}]})

function fixture(handle=()=>completion(),config=env){
    const calls=[]
    const middleware=studioAgentMiddleware(config,async(endpoint,options)=>{
        const call={endpoint,options,body:JSON.parse(options.body)}
        calls.push(call)
        return handle(call)
    })
    async function send(data=wave,overrides={},client={},res=new EventEmitter()){
        const req=Object.assign(Readable.from([data.subarray(0,27),data.subarray(27)]),{
            url,method:'POST',complete:true,socket:{remoteAddress:'127.0.0.1'},
            headers:{host,origin:'http://'+host,...headers,...overrides},...client
        })
        const responseHeaders={}
        Object.assign(res,{
            setHeader(name,value){responseHeaders[name.toLowerCase()]=value},
            writeHead(status){this.status=status},
            end(text){this.writableEnded=true;this.data=JSON.parse(text)}
        })
        await middleware(req,res,()=>assert.fail('missing transcription route'))
        assert.equal(responseHeaders['cache-control'],'no-store')
        assert.ok(!JSON.stringify(res.data).includes(token))
        return {status:res.status,body:res.data}
    }
    return {send,calls}
}

test('only an explicit direct loopback POST may reach GPT, and a session key takes precedence',async()=>{
    const {send,calls}=fixture()
    for(const h of [{origin:''},{origin:'https://example.org'},{'sec-fetch-site':'cross-site'},
        {'x-forwarded-for':'127.0.0.1'},{'x-flowtu-action':''}]){
        assert.equal((await send(wave,h)).status,403)
    }
    assert.equal((await send(wave,{},{socket:{remoteAddress:'192.0.2.2'}})).status,403)
    assert.equal((await send(wave,{},{method:'GET'})).status,405)
    assert.equal((await fixture(undefined,{OPENAI_API_KEY:'not-enabled'}).send()).status,503)
    assert.equal(calls.length,0)
    const result=await send(wave,{},{flowtuKeys:{gpt:'fixture-session'}})
    assert.deepEqual(result,{status:200,body:{...song,origin:'analysis'}})
    assert.equal(calls.length,1)
    const [{endpoint,options,body}]=calls
    assert.equal(endpoint,'https://api.openai.com/v1/chat/completions')
    assert.equal(options.method,'POST')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers.authorization,'Bearer fixture-session')
    assert.equal(body.model,'gpt-audio-1.5')
    assert.equal(body.store,false)
    assert.deepEqual(body.modalities,['text'])
    assert.ok(!options.body.includes('fixture-session')&&!options.body.includes(token))
    const input=body.messages[1].content.find(p=>p.type==='input_audio')
    assert.deepEqual(input.input_audio,{format:'wav',data:wave.toString('base64')})
})

test('the route refuses metadata, invalid PCM and declared or streamed size overflow before dispatch',async()=>{
    const {send,calls}=fixture()
    const extra=Buffer.concat([wave,Buffer.from('private-path')])
    extra.writeUInt32LE(extra.length-8,4)
    for(const bytes of [extra,wave.subarray(0,50),Buffer.from(wave).fill(0,24,28),Buffer.from(wave).fill(2,22,23)])
        assert.equal((await send(bytes)).status,400)
    assert.equal((await send(wave,{'content-type':'application/json'})).status,415)
    assert.equal((await send(wave,{'content-length':3000000})).status,413)
    assert.equal((await send(Buffer.alloc(3000000))).status,413)
    assert.equal(calls.length,0)
})

test('instrumental music has no invented lyric and malformed, incomplete or secret-bearing answers stay private',async()=>{
    const result=await fixture(()=>completion('```json\n{"lyrics":"","prompt":"原声吉他"}\n```')).send()
    assert.deepEqual(result.body,{origin:'analysis',prompt:'原声吉他'})
    const claim=await fixture(()=>completion({...song,prompt:'原始提示词是轻声弹唱'})).send()
    assert.deepEqual(claim.body,{origin:'analysis',lyrics:song.lyrics})
    for(const bad of [
        ()=>completion({...song,origin:'original'}),()=>completion({...song,lyrics:token}),
        ()=>completion({...song,prompt:token}),()=>completion('broken'),()=>completion(song,'length'),
        ()=>completion({...song,prompt:'x'.repeat(601)}),()=>new Response(token,{status:401}),
        ()=>new Response(token,{status:429}),()=>new Response('x'.repeat(132000)),()=>{throw Error(token)}
    ]){
        const f=fixture(bad)
        assert.ok((await f.send()).status>=400)
        assert.equal(f.calls.length,1)
    }
})

test('client disconnect aborts the audio request and releases the busy guard',async()=>{
    const ready=Promise.withResolvers()
    const {send,calls}=fixture(({options})=>{
        if(calls.length>1)return completion()
        ready.resolve()
        return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}))
    })
    const response=new EventEmitter()
    const active=send(wave,{},{},response)
    await ready.promise
    assert.equal((await send()).status,409)
    response.emit('close')
    await active
    assert.ok(calls[0].options.signal.aborted)
    assert.equal((await send()).status,200)
})

// Only the renderer and browser decoder are replaced. Run the real chunking,
// downmix, WAV encoder, selection and upload code.
const hook=registerHooks({resolve(specifier,context,next){
    if(specifier==='./WorkbenchAudio'&&context.parentURL.endsWith('/SongTranscription.ts'))
        return {shortCircuit:true,url:'data:text/javascript,export const selectedReference=(...args)=>globalThis.renderSelected(...args)'}
    return next(specifier,context)
}})
const {transcribeSong}=await import('../src/flowtu/SongTranscription.ts')
hook.deregister()

const selection={trackId:'test-lane',clipId:'test-clip',start:2,end:2.5}
function browser(t,channels,replies){
    const saved={fetch:globalThis.fetch,OfflineAudioContext:globalThis.OfflineAudioContext,renderSelected:globalThis.renderSelected}
    t.after(()=>{for(const [k,v] of Object.entries(saved))if(v===undefined)delete globalThis[k];else globalThis[k]=v})
    const sent=[],rendered=[]
    globalThis.renderSelected=async(...args)=>{rendered.push(args);return new File(['selection'],'private.wav')}
    globalThis.OfflineAudioContext=class {
        constructor(_,length,rate){assert.equal(rate,24000);assert.equal(length,1)}
        async decodeAudioData(bytes){
            assert.ok(bytes.byteLength)
            return {numberOfChannels:channels.length,length:channels[0].length,getChannelData:c=>channels[c]}
        }
    }
    globalThis.fetch=async(path,opts)=>{
        assert.equal(path,'/api/e/me/studio/song-transcriptions')
        assert.equal(opts.credentials,'same-origin')
        assert.deepEqual(opts.headers,headers)
        assert.equal(opts.redirect,'error')
        assert.equal(opts.mode,'same-origin')
        assert.ok(opts.body.byteLength<=44+60*24000*2)
        sent.push(Buffer.from(opts.body))
        return replies(sent.length,opts.signal)
    }
    return {sent,rendered}
}

test('a standalone 124 s opposite-phase file is transmitted once in three bounded, gapless chunks, with repeated lyrics intact',async t=>{
    const pcm=Float32Array.from({length:124*24000},(_,i)=>.2*Math.sin(i/8))
    const result={lyrics:'反复唱',prompt:'轻声弹唱',origin:'analysis'}
    const {sent,rendered}=browser(t,[pcm,pcm.map(v=>-v)],()=>Response.json(result))
    const data=await transcribeSong({},selection,new File(['standalone'],'private-name.wav'),new AbortController().signal)
    assert.deepEqual(data,{...result,lyrics:'反复唱\n反复唱\n反复唱'})
    assert.equal(rendered.length,0)
    assert.equal(sent.length,3)
    const actual=Buffer.concat(sent.map(b=>b.subarray(44)))
    assert.ok(actual.equals(Buffer.from(wavBytes([pcm],24000)).subarray(44)))
})

test('selection mode forwards exactly the chosen lane and strips short-reference padding',async t=>{
    const signal=new AbortController().signal,service={}
    const pcm=new Float32Array(24000*4).fill(.25)
    const {sent,rendered}=browser(t,[pcm],()=>Response.json({origin:'analysis',prompt:'古典吉他'}))
    const result=await transcribeSong(service,selection,undefined,signal)
    assert.deepEqual(rendered,[[service,selection,true,signal]])
    assert.equal(sent.length,1)
    assert.equal(sent[0].length,44+24000)
    assert.deepEqual(result,{origin:'analysis',prompt:'古典吉他'})
})

test('local silence and cancellation cannot upload another part or publish partial lyrics',async t=>{
    const pcm=new Float32Array(24000*90)
    const control=new AbortController(),file=new Blob(['clip'])
    const {sent,rendered}=browser(t,[pcm],()=>{
        control.abort()
        return Response.json({origin:'analysis',lyrics:'partial'})
    })
    await assert.rejects(transcribeSong({},selection,file,control.signal),/静音/)
    assert.equal(sent.length,0)
    pcm.fill(.25)
    await assert.rejects(transcribeSong({},selection,file,control.signal),{name:'AbortError'})
    await assert.rejects(transcribeSong({},selection,undefined,control.signal),{name:'AbortError'})
    assert.equal(sent.length,1)
    assert.equal(rendered.length,0)
})

test('a remote HTTPS session can transcribe, but an expired login stops before the next part',async t=>{
    const saved=globalThis.location
    globalThis.location=new URL('https://studio.example.test/create')
    t.after(()=>{if(saved===undefined)delete globalThis.location;else globalThis.location=saved})
    const signal=new AbortController().signal
    const {sent}=browser(t,[new Float32Array(90*24000).fill(.12)],()=>new Response('login',{status:401}))
    await assert.rejects(transcribeSong({},selection,new Blob(['clip']),signal),/登录/)
    assert.equal(sent.length,1)
    globalThis.location=new URL('http://studio.example.test/create')
    await assert.rejects(transcribeSong({},selection,new Blob(['clip']),signal),/HTTPS/)
    assert.equal(sent.length,1)
})
