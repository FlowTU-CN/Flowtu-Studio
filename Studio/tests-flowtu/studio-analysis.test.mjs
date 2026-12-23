import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {chooseHarmonyEngine,checkHarmonyAccess,retryDeadline,withHarmonyDeadline} from '../src/flowtu/harmony-service.ts'
import {requestAnalysis} from '../src/flowtu/analysis/analysis-trace.js'

test('timeline harmony probes only for audio, never falls back implicitly or retries an upload',async t=>{
    const queue=[],choices=[],calls=[]
    const {signal}=new AbortController()
    const config={audio:true,host:true,signal,check:()=>signal.throwIfAborted(),checking(){},limit(){},
        unavailable:async(reason,retry)=>{choices.push({reason,retry});return 'local'}}
    t.mock.method(globalThis,'fetch',async(path,options)=>{
        calls.push(path)
        assert.equal(options.signal.aborted,false)
        assert.equal(options.cache,'no-store')
        if(!queue.length)throw Error('unexpected request')
        const next=queue.shift()
        if(next instanceof Error)throw next
        return next
    })
    assert.equal(await chooseHarmonyEngine({...config,audio:false}),'local-midi')
    assert.equal(choices.length,0)
    assert.equal(await chooseHarmonyEngine({...config,host:false}),'local-audio')
    assert.equal(choices.pop().retry,false)
    assert.equal(calls.length,0)
    for(const [response,message] of [
        [Response.json({'chord-analysis':false}),/尚未就绪/],[new TypeError('offline'),/无法连接/],
        [new Response('',{status:503}),/503/],[new Response('<html>'),/响应异常/],
        [Response.json({'chord-analysis':'true'}),/响应异常/],[Response.json({}),/响应异常/]
    ]){
        queue.push(response)
        assert.equal(await chooseHarmonyEngine(config),'local-audio')
        const choice=choices.pop()
        assert.equal(choice.retry,true)
        assert.match(choice.reason,message)
    }
    for(const [status,message] of [[401,/登录/],[403,/无权/],[429,/30 秒/]]){
        queue.push(new Response(null,{status,headers:{'Retry-After':'30'}}))
        await assert.rejects(chooseHarmonyEngine(config),message)
        assert.equal(choices.length,0)
    }
    assert.equal(retryDeadline('Wed, 21 Oct 2037 07:28:00 GMT'),Date.parse('2037-10-21T07:28:00Z'))
    const before=calls.length
    queue.push(Response.json({'chord-analysis':false}),Response.json({'chord-analysis':true}))
    assert.equal(await chooseHarmonyEngine({...config,unavailable:async()=>'retry'}),'platform')
    assert.equal(calls.length,before+2)
    assert.ok(calls.every(path=>path==='/api/e/me/studio/analysis/status'))
    const endpoint='/api/e/me/studio/analysis/chord-analysis'
    queue.push(new Response('not JSON',{status:429,headers:{'Retry-After':'30'}}))
    await assert.rejects(requestAnalysis(endpoint,new ArrayBuffer(8),signal,{step(){}}),error=>{
        assert.equal(error.status,429)
        assert.throws(()=>checkHarmonyAccess(error,config.limit),/30 秒/)
        return true
    })
    assert.equal(calls.filter(path=>path===endpoint).length,1)
})

test('harmony deadlines handle a hung probe, silent uploads, stream activity, user cancellation and cleanup',async t=>{
    t.mock.timers.enable({apis:['setTimeout']})
    const timers=t.mock.timers
    const parent=new AbortController()
    let child,stream,cancelled=0,requests=0
    t.mock.method(globalThis,'fetch',async(path,{signal})=>{
        requests++
        child=signal
        if(path.endsWith('/status'))return new Promise(()=>{})
        return new Response(new ReadableStream({start(c){stream=c},cancel(){cancelled++}}),
            {headers:{'Content-Type':'application/x-ndjson'}})
    })
    const config={audio:true,host:true,signal:parent.signal,check(){},checking(){},limit(){},
        unavailable:async(reason,retry)=>{
            assert.match(reason,/检查超时/)
            assert.equal(retry,true)
            return 'local'
        }}
    const probe=chooseHarmonyEngine(config)
    timers.tick(15_000)
    assert.equal(await probe,'local-audio')
    assert.ok(child.aborted)
    const run=fn=>withHarmonyDeadline(parent.signal,'analysis',fn)
    const hung=run(()=>new Promise(()=>{}))
    timers.tick(600_000)
    await assert.rejects(hung,/分析超时/)
    const listen=()=>run((signal,data)=>requestAnalysis('/api/e/me/studio/analysis/chord-analysis',
        new ArrayBuffer(2),signal,{step(){}},data))
    const flush=()=>new Promise(resolve=>setImmediate(resolve))
    const idle=listen()
    await flush()
    timers.tick(89_000)
    stream.enqueue(new TextEncoder().encode('{"type":"stage","stage":"chords"}\n'))
    await flush()
    timers.tick(89_000)
    assert.equal(child.aborted,false)
    timers.tick(1_000)
    await assert.rejects(idle,/未返回数据/)
    assert.equal(cancelled,1)
    assert.equal(parent.signal.aborted,false)
    const good=listen()
    stream.enqueue(new TextEncoder().encode('{"type":"result","result":42}\n'))
    assert.equal(await good,42)
    timers.tick(610_000)
    assert.equal(child.aborted,false)
    assert.equal(cancelled,2)
    const stop=listen()
    await flush()
    parent.abort()
    await assert.rejects(stop,{name:'AbortError'})
    assert.ok(child.aborted)
    assert.equal(cancelled,3)
    assert.equal(requests,4)
})

test('harmony access errors stop immediately even when the HTTP error body stalls',async t=>{
    const controller=new AbortController()
    let code,cancelled=0
    t.mock.method(globalThis,'fetch',async()=>new Response(new ReadableStream({cancel(){cancelled++}}),
        {status:code,headers:{'Retry-After':'60'}}))
    const path='/api/e/me/studio/analysis/chord-analysis'
    for(const [status,reason] of [[401,/登录/],[403,/无权/],[429,/请求过于频繁/]]){
        code=status
        const request=withHarmonyDeadline(controller.signal,'analysis',(signal,onData)=>
            requestAnalysis(path,new ArrayBuffer(8),signal,{step(){}},onData))
        await assert.rejects(request,error=>{
            let deadline=0
            assert.equal(error.status,status)
            assert.throws(()=>checkHarmonyAccess(error,until=>{deadline=until}),reason)
            assert.equal(deadline>Date.now(),status===429)
            return true
        })
    }
    assert.equal(cancelled,3)
})

test('analysis streams wait for the final result and preserve cancellation and errors',async t=>{
    const path='/api/e/me/studio/analysis/chord-analysis'
    const steps=[],windows=[],controller=new AbortController()
    let stream
    const result={chords:[{label:'G7',start:0,end:1}],detector:'平台'}
    t.mock.method(globalThis,'fetch',async(_,init)=>{
        assert.equal(init.headers['Content-Type'],'audio/wav')
        return new Response(new ReadableStream({start(c){stream=c}}),{headers:{'Content-Type':'application/x-ndjson'}})
    })
    const request=()=>requestAnalysis(path,new ArrayBuffer(8),controller.signal,{
        step(key,detail,counts){steps.push(key);if(counts)windows.push(counts)}
    })
    const send=text=>stream.enqueue(new TextEncoder().encode(text))
    const progress='{"type":"stage","stage":"starting"}\n'
    const pending=request()
    send(progress)
    await new Promise(resolve=>setImmediate(resolve))
    assert.deepEqual(steps,['request','starting'])
    for(const [completed,total] of [[0,4],[1,4],[4,4],[2,1],[-1,4],[0,0],[1.1,4],[2,'4']]){
        send(JSON.stringify({type:'stage',stage:'chords',completed,total})+'\n')
    }
    const bytes=new TextEncoder().encode(JSON.stringify({type:'result',result}))
    for(const byte of bytes)stream.enqueue(Uint8Array.of(byte))
    stream.close()
    assert.deepEqual(await pending,result)
    assert.deepEqual(windows,[{completed:0,total:4},{completed:1,total:4},{completed:4,total:4}])
    for(const [body,error] of [[progress,/连接中断/],['{',SyntaxError],['{"type":"error","error":{"message":"busy"}}',/busy/]]){
        const task=request()
        send(body)
        stream.close()
        await assert.rejects(task,error)
    }
    const late=request()
    controller.abort()
    send(JSON.stringify({type:'result',result}))
    await assert.rejects(late,{name:'AbortError'})
})

test('Standalone analysis preserves manual edits, applies tempo maps and imports multi-part MIDI with GM instruments and undo',()=>{
    const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    const {buildSync}=require('esbuild'),dir=mkdtempSync(join(tmpdir(),'studio-analysis-'))
    try {
        const outfile=join(dir,'lanes.mjs')
        buildSync({entryPoints:[fileURLToPath(new URL('./studio-analysis.fixture.ts',import.meta.url))],
            define:{'import.meta.env.BASE_URL':'"/"'},outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
        assert.match(execFileSync(process.execPath,[outfile],{encoding:'utf8'}),/STUDIO_ANALYSIS_OK/)
    } finally {rmSync(dir,{recursive:true,force:true})}
})

import {createServer} from 'node:http'
import {studioAnalysisMiddleware} from '../analysis-local/studio-analysis.mjs'

test('local analysis restricts origin, input type, file size, HTTP method and paths',async()=>{
    const middleware=studioAnalysisMiddleware()
    const server=createServer((req,res)=>middleware(req,res,()=>{res.writeHead(404).end()}))
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const origin='http://127.0.0.1:'+server.address().port
    const url=origin+'/api/chord-analysis'
    const post=(headers,body='not a wav')=>fetch(url,{method:'POST',headers,body})
    try{
        const status=await (await fetch(origin+'/api/flowtu/analysis/status')).json()
        assert.deepEqual(Object.keys(status),['chord-analysis','beat-calibration','dettato'])
        assert.equal((await fetch(url)).status,405)
        assert.equal((await fetch(url+'/analyze.py')).status,404)
        assert.equal((await post({origin:'https://example.org'})).status,403)
        assert.equal((await post({})).status,403)
        assert.equal((await post({origin,'x-forwarded-host':'example.org'})).status,403)
        assert.equal((await post({origin})).status,415)
        if(status['chord-analysis'])assert.equal((await post({origin,'Content-Type':'audio/wav'})).status,400)
        const req={url:'/api/dettato',method:'POST',headers:{host:origin.slice(7),origin,'content-length':String(200*1024*1024),'content-type':'audio/wav'},socket:{remoteAddress:'127.0.0.1'}}
        let statusCode
        const res={setHeader(){},writeHead(status){statusCode=status},end(){}}
        await middleware(req,res,()=>{})
        assert.equal(statusCode,413)
        req.socket.remoteAddress='192.168.1.1'
        await middleware(req,res,()=>{})
        assert.equal(statusCode,403)
    }finally{server.close()}
})

import {detectTempo} from '../src/flowtu/analysis/tempo-detection.js'

test('browser-side tempo detection measures anti-phase stereo, distinguishes waltz accents and refuses silence',()=>{
    const rate=8000,raw=new ArrayBuffer(44+rate*12*4)
    const header=new DataView(raw)
    header.setUint16(22,2,true)
    header.setUint32(24,rate,true)
    assert.throws(()=>detectTempo(raw,120),/稳定拍点/)
    const data=new Int16Array(raw,44)
    for(let i=0;i<20;i++){
        const amplitude=i%3===0?22000:7600
        for(let j=0;j<80;j++){
            const at=2*(i*4800+j)
            data[at]=Math.sin(j*.27)*amplitude
            data[at+1]=-data[at]
        }
    }
    const detected=detectTempo(raw,120)
    assert.equal(detected.bpm,100)
    assert.equal(detected.meters[0].numerator,3)
    assert.equal(detected.meters[0].denominator,4)
    assert.deepEqual(detected.beats.slice(0,4),[0,.6,1.2,1.8])
})
