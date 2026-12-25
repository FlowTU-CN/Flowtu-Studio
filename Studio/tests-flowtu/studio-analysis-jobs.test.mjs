import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {analyzeWave,analysisStatus} from '../src/flowtu/analysis/analysis-jobs.ts'
import {requestAnalysis} from '../src/flowtu/analysis/analysis-trace.js'

const root='/api/e/me/studio/',jobs='audio-analyses',uploads='analysis-audios'
const audioKey='au-1234567890abcdef',analysisKey='aa-abcdef1234567890'
const ok=data=>Response.json({ok:true,data})
const wave=Uint8Array.of(82,73,70,70,4,0,0,0).buffer
const hash=createHash('sha256').update(new Uint8Array(wave)).digest('hex')
function setup(t){
    const store=new Map(),calls=[],steps=[]
    let session='test-session-a'
    for(const [key,value] of Object.entries({
        location:{origin:'https://test0629.flowtu.cn'},
        localStorage:{getItem:k=>k==='flowtu_go_jwt'?session:null},
        sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
    })){
        const prev=Object.getOwnPropertyDescriptor(globalThis,key)
        Object.defineProperty(globalThis,key,{value,configurable:true})
        t.after(()=>prev?Object.defineProperty(globalThis,key,prev):delete globalThis[key])
    }
    const run={store,calls,steps,kinds:['chords','tempo','midi'].map(kind=>({kind,mode:'direct',enabled:true,creditCost:0,maxDurationSeconds:900})),
        switch(){session='test-session-b'},requests:path=>calls.filter(c=>c.path===path),
        upload:()=>ok({audioKey,sha256:hash,durationSeconds:5,expiresAt:new Date(Date.now()+60000).toISOString()}),
        submit:({kind})=>ok({analysisKey,kind,status:'queued'}),
        get:kind=>ok({analysisKey,kind,status:'succeeded',result:{kind}}),
        analyze:(name='chord-analysis',signal=new AbortController().signal)=>requestAnalysis(root+'analysis/'+name,wave,signal,{step:(...s)=>steps.push(s)})
    }
    let latest='chords'
    t.mock.method(globalThis,'fetch',async(url,init)=>{
        assert.equal(init.headers.get('Authorization'),'Bearer '+session)
        assert.equal(init.redirect,'error')
        const path=url.slice(root.length),req={path,...init}
        calls.push(req)
        if(path==='analysis-capabilities')return ok({kinds:run.kinds,upload:{maxBytes:1024},limits:{pollIntervalMs:1000,maxRunSeconds:2100}})
        if(path===uploads){
            assert.equal(init.method,'POST')
            assert.equal(init.headers.get('Content-Type'),'audio/wav')
            return run.upload()
        }
        if(path===jobs){
            const body=JSON.parse(init.body)
            assert.equal(init.method,'POST')
            assert.equal(body.mode,'direct')
            assert.equal(body.audioKey,audioKey)
            latest=body.kind
            return run.submit(body)
        }
        assert.equal(path,jobs+'/'+analysisKey)
        if(init.method==='DELETE')return ok({status:'cancelled'})
        return run.get(latest)
    })
    return run
}
test('platform entries reuse one verified asset, keep task kinds separate and isolate sessions',async t=>{
    const r=setup(t)
    assert.equal((await (await analysisStatus(new AbortController().signal)).json()).dettato,true)
    assert.deepEqual(await r.analyze(),{kind:'chords'})
    assert.equal(r.requests('analysis-capabilities').length,1)
    assert.deepEqual(await r.analyze('beat-calibration'),{kind:'tempo'})
    assert.deepEqual(await r.analyze('dettato'),{kind:'midi'})
    assert.equal(r.requests(uploads).length,1)
    assert.equal(r.requests(jobs).length,3)
    assert.ok(!JSON.stringify([...r.store]).includes('test-session'))
    r.switch()
    await analyzeWave('chord-analysis',new Blob([wave]),new AbortController().signal)
    assert.equal(r.requests(uploads).length,2)
})
test('paid, disabled or unavailable direct models block uploads',async t=>{
    const r=setup(t)
    r.kinds[0].creditCost=1
    r.kinds[1].enabled=false
    r.kinds[2].mode='stems'
    for(const id of ['chord-analysis','beat-calibration','dettato'])await assert.rejects(r.analyze(id),/免费/)
    assert.equal(r.requests(uploads).length,0)
})
test('lost acceptance reuses request id even on resumption; reconnect does not resubmit',async t=>{
    const r=setup(t),submit=r.submit
    r.submit=()=>{throw new TypeError('offline')}
    await assert.rejects(r.analyze(),/恢复已有任务/)
    r.submit=submit
    let count=0
    r.get=kind=>{
        if(!count++)throw new TypeError('offline')
        if(count===2)return ok({analysisKey,kind,status:'queued',queuePosition:2})
        if(count===3)return ok({analysisKey,kind,status:'running',stage:'chords',completed:1,total:3})
        return ok({analysisKey,kind,status:'succeeded',result:{chords:[]}})
    }
    assert.deepEqual(await r.analyze(),{chords:[]})
    assert.equal(new Set(r.requests(jobs).map(q=>q.body)).size,1)
    assert.equal(r.requests(uploads).length,1)
    assert.equal(count,4)
    assert.ok(r.steps.some(s=>s[2]?.completed===1))
})
test('reload resumes only the same task; terminal failure is not treated as HTTP success',async t=>{
    const r=setup(t)
    r.get=()=>new Response(null,{status:401})
    await assert.rejects(r.analyze(),{status:401})
    const reloaded=await import('../src/flowtu/analysis/analysis-jobs.ts?reload')
    r.get=kind=>ok({kind,status:'failed',analysisKey,message:'任务失败示例'})
    await assert.rejects(reloaded.analyzeWave('chord-analysis',wave,new AbortController().signal),/任务失败示例/)
    assert.equal(r.requests(jobs).length,1)
    assert.equal(r.requests(uploads).length,1)
    assert.equal(r.store.size,1)
})
test('cancel during admission or polling sends a fresh DELETE and drops pending identifiers',async t=>{
    const r=setup(t),submit=r.submit
    const first=new AbortController(),second=new AbortController()
    r.submit=input=>{first.abort();return submit(input)}
    await assert.rejects(r.analyze('dettato',first.signal),{name:'AbortError'})
    r.submit=submit
    r.get=kind=>{second.abort();return ok({kind,analysisKey,status:'queued'})}
    await assert.rejects(r.analyze('beat-calibration',second.signal),{name:'AbortError'})
    const cancels=r.calls.filter(c=>c.method==='DELETE')
    assert.equal(cancels.length,2)
    assert.ok(cancels.every(c=>!c.signal.aborted))
    assert.equal(r.store.size,1)
})
test('expired assets refresh once and uploads are never replayed after network errors',async t=>{
    const r=setup(t),submit=r.submit
    await r.analyze()
    r.submit=input=>{r.submit=submit;return Response.json({ok:false,error:'audio_expired'},{status:410})}
    await r.analyze('dettato')
    assert.equal(r.requests(uploads).length,2)
    r.switch()
    r.upload=()=>{throw new TypeError('upload failed')}
    await assert.rejects(r.analyze(),/upload failed/)
    assert.equal(r.requests(uploads).length,3)
})
test('account switch mid-poll cannot apply results or cancel under the new login',async t=>{
    const r=setup(t),get=r.get
    r.get=kind=>{r.switch();return get(kind)}
    await assert.rejects(r.analyze(),{status:401})
    assert.ok(!r.calls.some(c=>c.method==='DELETE'))
})
test('simultaneous identical analyses have one submit, timeouts preserve the pending job',async t=>{
    const r=setup(t),controller=new AbortController(),get=r.get
    const ready=Promise.withResolvers()
    r.get=kind=>{
        ready.resolve()
        return new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(controller.signal.reason)))
    }
    const first=r.analyze('chord-analysis',controller.signal)
    await ready.promise
    await assert.rejects(r.analyze(),/正在进行/)
    controller.abort(new DOMException('timeout','TimeoutError'))
    await assert.rejects(first,{name:'TimeoutError'})
    r.get=get
    assert.deepEqual(await r.analyze(),{kind:'chords'})
    assert.equal(r.requests(jobs).length,1)
    assert.equal(r.requests(uploads).length,1)
    assert.ok(!r.calls.some(c=>c.method==='DELETE'))
})
