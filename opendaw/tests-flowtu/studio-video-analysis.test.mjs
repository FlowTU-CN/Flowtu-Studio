import test from 'node:test'
import assert from 'node:assert/strict'
import {analyzeStudioVideo,pollVideoAnalysis,parseVideoAnalysisResult} from '../src/flowtu/studio-video-analysis.ts'
import {refineVideoAnalysis} from '../src/flowtu/video-analysis-boundaries.ts'

const key='va-0123456789abcdef',key2='va-fedcba9876543210'
const segment=(start,end,title='重逢')=>({start,end,title,shotDesc:'中景，固定镜头',scene:'两人面对面',mood:'平静',hasSpeech:true,musicPrompt:'warm piano, slow tempo'})
const result={model:'omni-video-v1',duration:30,segments:[segment(0,10),segment(10,30,'离开')]}
const envelope=data=>Response.json({ok:true,data})
const options=()=>({duration:30,scope:crypto.randomUUID(),signal:new AbortController().signal,language:'zh-CN',maxSceneSeconds:12,intervalMs:0})
const movie=()=>new File(['video bytes'],'QA.mp4',{type:'video/mp4',lastModified:123})
async function fixture(run) {
    const previousFetch=globalThis.fetch,previousStorage=globalThis.localStorage,storage=new Map()
    globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}
    try{await run(storage)}finally{globalThis.fetch=previousFetch;if(previousStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=previousStorage}
}
function api(handler) {
    globalThis.fetch=async(path,init={})=>{
        assert.equal(init.credentials,'same-origin');assert.ok(init.signal)
        if(path==='/api/e/studio/projects')return Response.json({accountId:'qa-account',projects:[]})
        return handler(path,init)
    }
}

test('video upload, idempotent submit and nested polling result use the Studio auth channel; cached analysis avoids re-upload',()=>fixture(async storage=>{
    storage.set('flowtu_go_jwt','fixture-token')
    let uploads=0,submits=0,polls=0,body
    api(async(path,init)=>{
        assert.equal(init.headers.Authorization,'Bearer fixture-token')
        if(path.endsWith('upload-video')){uploads++;assert.ok(init.body instanceof FormData);assert.equal(init.body.get('file').name,'QA.mp4');assert.equal(init.headers['Content-Type'],undefined);return envelope({video:{songKey:'video-fixture'}})}
        if(init.method==='POST'){submits++;body=JSON.parse(init.body);assert.equal(body.videoSongKey,'video-fixture');assert.equal(body.language,'zh-CN');assert.equal(body.maxSceneSeconds,12);assert.equal(body.clientRequestId.length,36);return envelope({analysisKey:key,status:'running',replayed:false})}
        polls++;return envelope({analysisKey:key,status:polls===1?'running':'succeeded',result})
    })
    const opts=options(),file=movie(),first=await analyzeStudioVideo(file,opts),second=await analyzeStudioVideo(file,opts)
    assert.deepEqual(first.result,result);assert.equal(first.receipt.accountId,'qa-account');assert.equal(second.receipt.analysisKey,key)
    assert.deepEqual([uploads,submits,polls],[1,1,3]);assert.equal(JSON.parse(storage.get('flowtu.video-analysis.v1'))[0].clientRequestId,body.clientRequestId)
    assert.ok(!storage.get('flowtu.video-analysis.v1').includes('fixture-token'))
}))

test('temporary submit failures retry the exact clientRequestId and never retry multipart uploads',()=>fixture(async()=>{
    let uploads=0,submits=[]
    api((path,init)=>{
        if(path.endsWith('upload-video')){uploads++;return envelope({video:{songKey:'video-fixture'}})}
        if(init.method==='POST'){submits.push(init.body);return submits.length<3?Response.json({ok:false,error:'analysis_busy'},{status:429}):envelope({analysisKey:key,status:'succeeded',replayed:true})}
        return envelope({analysisKey:key,status:'succeeded',result})
    })
    const done=await analyzeStudioVideo(movie(),options())
    assert.equal(done.receipt.replayed,true);assert.equal(uploads,1);assert.equal(submits.length,3);assert.equal(new Set(submits).size,1)
}))

test('a receipt from a saved project reuses the cloud result on another device without uploading or submitting',()=>fixture(async()=>{
    let polls=0
    api((path,init)=>{assert.equal(init.method,undefined);assert.ok(path.endsWith('/'+key));polls++;return envelope({analysisKey:key,status:'succeeded',result})})
    const receipt={accountId:'qa-account',videoSongKey:'video-from-archive',analysisKey:key,clientRequestId:crypto.randomUUID(),replayed:true}
    const restored=await analyzeStudioVideo(movie(),{...options(),receipt})
    assert.equal(polls,1);assert.equal(restored.receipt.videoSongKey,receipt.videoSongKey)
}))

test('failed tasks in either documented envelope retire only the task; retry reuses video with a new clientRequestId',()=>fixture(async()=>{
    let uploads=0,submits=[],failed=true
    api((path,init)=>{
        if(path.endsWith('upload-video')){uploads++;return envelope({video:{songKey:'video-fixture'}})}
        if(init.method==='POST'){submits.push(JSON.parse(init.body));return envelope({analysisKey:failed?key:key2,status:'running'})}
        return Response.json({ok:!failed,data:failed?{analysisKey:key,status:'failed',errorCode:'analyze_failed'}:{analysisKey:key2,status:'succeeded',result}})
    })
    const file=movie(),opts=options()
    await assert.rejects(analyzeStudioVideo(file,opts),e=>e.code==='analyze_failed');failed=false
    await analyzeStudioVideo(file,opts)
    assert.equal(uploads,1);assert.equal(submits.length,2);assert.notEqual(submits[0].clientRequestId,submits[1].clientRequestId)
    globalThis.fetch=async()=>envelope({analysisKey:key,status:'failed',errorCode:'analyze_failed'})
    await assert.rejects(pollVideoAnalysis(key,opts),e=>e.code==='analyze_failed')
}))

test('plain-text 401 is a login error; persistent 429/503 terminate with semantic error codes',()=>fixture(async()=>{
    globalThis.fetch=async()=>new Response('unauthorized',{status:401})
    await assert.rejects(pollVideoAnalysis(key,options()),e=>e.status===401&&e.code==='unauthorized')
    for(const [status,error] of [[429,'analysis_busy'],[503,'analysis_unavailable']]) {
        let requests=0
        globalThis.fetch=async()=>{requests++;return Response.json({ok:false,error,message:'not used for branching'},{status})}
        await assert.rejects(pollVideoAnalysis(key,options()),e=>e.code===error)
        assert.equal(requests,3)
    }
}))

test('polling cancels and times out without leaving background requests',()=>fixture(async()=>{
    let polls=0;globalThis.fetch=async()=>{polls++;return envelope({analysisKey:key,status:'running'})}
    await assert.rejects(pollVideoAnalysis(key,{...options(),timeoutMs:15,intervalMs:1000}),e=>e.code==='timeout')
    assert.equal(polls,1)
    const c=new AbortController();c.abort()
    await assert.rejects(pollVideoAnalysis(key,{signal:c.signal}));assert.equal(polls,1)
}))

test('invalid or legacy flat payloads fail safely, while empty titles/prompts are allowed',()=>fixture(async()=>{
    for(const value of [{...result,segments:[]},{...result,segments:[segment(0,10),segment(4,30)]},{...result,segments:[segment(0,5)]}])assert.throws(()=>parseVideoAnalysisResult(value),e=>e.code==='invalid_response')
    const parsed=parseVideoAnalysisResult({...result,segments:[{...segment(0,30),title:null,musicPrompt:''}]})
    assert.equal(parsed.segments[0].title,'');assert.equal(parsed.segments[0].hasSpeech,true)
    globalThis.fetch=async()=>envelope({analysisKey:key,status:'succeeded',...result})
    await assert.rejects(pollVideoAnalysis(key,options()),e=>e.code==='invalid_response')
}))

test('upload constraints are checked before network calls and upload failures are never auto-retried',()=>fixture(async()=>{
    let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected')}
    await assert.rejects(analyzeStudioVideo(movie(),{...options(),duration:181}),e=>e.code==='local_only')
    await assert.rejects(analyzeStudioVideo(new File(['x'],'clip.webm'),options()),e=>e.code==='local_only')
    assert.equal(calls,0)
    api(()=>{calls++;return Response.json({ok:false,error:'server_error'},{status:503})})
    await assert.rejects(analyzeStudioVideo(movie(),options()));assert.equal(calls,1)
}))

test('account changes prevent submission; receipts are isolated by account and film scope',()=>fixture(async()=>{
    let account='A',uploads=0,submits=0,change=true
    globalThis.fetch=async(path,init={})=>{
        if(path.endsWith('/projects'))return Response.json({accountId:account,projects:[]})
        if(path.endsWith('upload-video')){uploads++;if(change)account='B';return envelope({video:{songKey:'video-'+account}})}
        if(init.method==='POST'){submits++;return envelope({analysisKey:key,status:'running'})}
        return envelope({analysisKey:key,status:'succeeded',result})
    }
    const file=movie(),opts=options()
    await assert.rejects(analyzeStudioVideo(file,opts),e=>e.code==='account_changed');assert.equal(submits,0)
    change=false;await analyzeStudioVideo(file,opts);assert.equal(uploads,2)
    await analyzeStudioVideo(file,{...opts,scope:'another-film'});assert.equal(uploads,3)
}))

test('semantic boundaries snap within two seconds, long scenes split, and all local ranges retain their source semantic index',()=>{
    const ranges=refineVideoAnalysis(result.segments,[3,9.25,16,24,28],30,12)
    assert.deepEqual(ranges.map(r=>[r.start,r.end,r.segmentIndex,r.boundary]),[[0,9.25,0,'opening'],[9.25,16,1,'cut'],[16,28,1,'duration'],[28,30,1,'duration']])
    assert.ok(ranges.every(r=>r.end-r.start<=12))
    const retained=refineVideoAnalysis(result.segments,[2,15,27],30,50)
    assert.equal(retained[1].start,10);assert.equal(retained[1].boundary,'model')
    const close=refineVideoAnalysis([segment(0,10),segment(10,10.5),segment(10.5,30)],[10.3],30,50)
    assert.ok(close.every((r,i)=>r.end>r.start&&(!i||r.start===close[i-1].end)))
})

test('live whole-second gaps and duration rounding retain raw semantics while local cut points produce continuous coverage',()=>{
    const raw=parseVideoAnalysisResult({model:'omni-video-v1',duration:29,segments:[segment(0,8),segment(9,20),segment(21,29)]})
    assert.deepEqual(raw.segments.map(s=>[s.start,s.end]),[[0,8],[9,20],[21,29]])
    const ranges=refineVideoAnalysis(raw.segments,[9.011,21.006],30,50)
    assert.deepEqual(ranges.map(r=>[r.start,r.end]),[[0,9.011],[9.011,21.006],[21.006,30]])
})
