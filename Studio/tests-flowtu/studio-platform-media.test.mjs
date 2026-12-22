import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {requestAssistant, StudioSessionError} from '../src/flowtu/studio-api.ts'
import {describeStudioFrames} from '../src/flowtu/lite-vision-client.ts'

const hook=registerHooks({resolve(name,context,next){
    if(context.parentURL.endsWith('/StudioFilmAnalysis.ts')){
        if(name==='./StudioVideoCues')return {shortCircuit:true,url:'data:text/javascript,export const wait=async(v,e,s,set)=>set()'}
        if(name==='./studio-language')return {shortCircuit:true,url:"data:text/javascript,export const studioLanguage=()=>'zh-CN'"}
    }
    return next(name,context)
}})
const {analyzeFilm}=await import('../src/flowtu/StudioFilmAnalysis.ts').finally(()=>hook.deregister())
const signal=new AbortController().signal

test('chat and producer share the assistant route without changing the selected model or payload',async t=>{
    const calls=[]
    t.mock.method(globalThis,'fetch',async(path,init)=>{
        assert.equal(path,'/api/e/me/studio/assistant')
        assert.equal(init.method,'POST')
        assert.equal(init.signal,signal)
        calls.push([init.headers['Content-Type'],JSON.parse(init.body)])
        return Response.json({kind:'midi',notes:[]})
    })
    const data={provider:'deepseek',mode:'midi',prompt:'bass',context:{meter:'4/4'}}
    assert.deepEqual(await requestAssistant(data,signal,'chat'),{kind:'midi',notes:[]})
    assert.deepEqual(calls[0],['application/json',data])
    for(const phase of ['intent','plan','review','final']){
        const body={phase,request:'listen'}
        await requestAssistant(body,signal,'producer')
        assert.deepEqual(calls.at(-1),['application/vnd.flowtu.producer+json',body])
    }
    assert.equal(calls.length,5)
})

test('selected video ranges keep keyframes, action and cue offsets across segments',async t=>{
    const doc=globalThis.document
    globalThis.document={createElement:tag=>tag==='video'?
        {videoWidth:10,videoHeight:10,removeAttribute(){},load(){}}:
        {getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8Array(4)})}),toDataURL:()=>'data:image/jpeg;base64,YQ=='}}
    t.after(()=>{if(doc===undefined)delete globalThis.document;else globalThis.document=doc})
    const requests=[]
    t.mock.method(globalThis,'fetch',async(path,init)=>{
        assert.equal(path,'/api/e/me/studio/video-briefs')
        assert.equal(init.headers['x-flowtu-action'],'video-brief')
        assert.equal(init.method,'POST')
        requests.push(JSON.parse(init.body))
        return Response.json({arc:'swell',soundscape:'wind',speech:{lines:[{start:1,end:2}]},cues:[{start:2,end:3,music:'piano'}]})
    })
    const result=await analyzeFilm({url:'blob:test',offset:1},{start:2,end:102},30,signal,()=>{})
    assert.equal(requests.length,2)
    assert.equal(requests[1].previous,'swell piano')
    assert.ok(requests[0].frames.length)
    assert.equal(requests[0].sound,'unavailable')
    assert.equal(result[1].speech.lines[0].start,51)
    assert.equal(result[1].cues[0].start,52)
})

test('scene analysis checks capability and stops on a 401 or 429 without resubmitting',async t=>{
    const requests=[]
    const replies=[new Response('login',{status:401}),Response.json({configured:true}),
        Response.json({error:'too busy'},{status:429}),Response.json({configured:true}),
        Response.json({model:'test',scenes:[{id:'s1',title:'cue',observation:'rain',musicPrompt:'piano'}]})]
    t.mock.method(globalThis,'fetch',async(path,init)=>{
        assert.equal(path,'/api/e/me/studio/video-scenes')
        requests.push(init.method??'GET')
        return replies.shift()
    })
    const analyze=()=>describeStudioFrames([{thumbnail:'data:image/jpeg;base64,YQ=='}],'zh-CN',signal)
    await assert.rejects(analyze(),StudioSessionError)
    await assert.rejects(analyze(),/too busy/)
    assert.equal((await analyze()).scenes[0].title,'cue')
    assert.deepEqual(requests,['GET','GET','POST','GET','POST'])
})
