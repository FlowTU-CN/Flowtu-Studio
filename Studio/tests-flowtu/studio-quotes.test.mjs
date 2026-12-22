import assert from 'node:assert/strict'
import test from 'node:test'
import {runCloudTool} from '../src/flowtu/producer-cloud.mjs'
import {fixture,me,quotes,order,ok} from './music-platform.fixture.mjs'
import {executeMusicQuote,recentOrders,lookupMusicOrder} from '../src/flowtu/studio-quotes.ts'
import {quoteInput} from '../src/flowtu/studio-quote-input.ts'
import {requestMurekaStems} from '../src/flowtu/music-separation.ts'
import {StudioSessionError} from '../src/flowtu/studio-api.ts'

const reference={mimeType:'audio/wav',data:btoa('RIFF0000WAVEfmt ')}
const song={kind:'song-gen',prompt:'爵士钢琴'}
const confirmPath=order+'/confirm'
const melody={kind:'melody',reference}
function client(t,options={}){
    const platform=fixture(options)
    const prompts=[],storage=new Map(),controller=new AbortController()
    const mock={fetch:platform.fetch,confirm:message=>{
        prompts.push(message)
        return options.allow?.(prompts.length)??true
    },sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}}
    for(const [key,value] of Object.entries(mock)){
        const prev=Object.getOwnPropertyDescriptor(globalThis,key)
        Object.defineProperty(globalThis,key,{value,configurable:true})
        t.after(()=>{if(prev)Object.defineProperty(globalThis,key,prev);else delete globalThis[key]})
    }
    const run=(draft=song,provider='mureka',opts)=>executeMusicQuote(provider,draft,controller.signal,opts)
    return {...platform,prompts,controller,run,paths:()=>platform.calls.map(c=>c.path)}
}

test('Mureka songs use one quote per creation without source data or conflicting duration fields',async t=>{
    const {run,requests,calls,prompts}=client(t)
    for(const draft of [song,{kind:'song-gen',lyrics:'新词',targetSeconds:120},{...song,instrumental:true,targetSeconds:300}]){
        assert.equal(await (await run({...draft,duration:9})).text(),'uncut song')
    }
    assert.equal(new Set(requests.map(q=>q.executionId)).size,3)
    assert.equal(prompts.length,3)
    assert.ok(prompts.every(prompt=>prompt.includes('最多 10 积分')))
    assert.equal(calls.filter(c=>c.path===confirmPath).length,3)
    for(const q of requests){
        assert.equal(q.provider,'mureka')
        assert.equal(q.kind,'song-gen')
        for(const key of ['source','reference','duration','durationSec'])assert.ok(!(key in q))
    }
    assert.equal(requests[0].targetSeconds,undefined)
    assert.equal(requests[1].lyrics,'新词')
    assert.equal(requests[1].targetSeconds,120)
    assert.equal(requests[2].instrumental,true)
    assert.equal(requests[2].targetSeconds,300)
    assert.ok(!('lyrics' in requests[2]))
    for(const targetSeconds of [119,120.5,301])await assert.rejects(run({...song,targetSeconds}),/整数秒/)
    await assert.rejects(run({...song,reference}),/不能携带/)
    await assert.rejects(run({...song,instrumental:true,lyrics:'词'}),/纯音乐/)
    assert.equal(requests.length,3)
})

test('Lyrics take priority for melody, extend and inspire. Instrumental references omit lyrics and prompt',()=>{
    for(const kind of ['melody','extend','inspire']){
        const q=quoteInput('mureka',{kind,reference,prompt:'描述',lyrics:' 新词 '})
        assert.equal(q.prompt,'')
        assert.equal(q.lyrics,'新词')
        if(kind!=='inspire')assert.match(quoteInput('mureka',{kind,reference}).prompt,/中文/)
    }
    const q=quoteInput('mureka',{kind:'inspire',reference,prompt:'ignored',instrumental:true})
    assert.equal(q.prompt,'')
    assert.ok(!('lyrics' in q))
    assert.throws(()=>quoteInput('mureka',{kind:'inspire',reference,instrumental:true,lyrics:'词'}))
    assert.throws(()=>quoteInput('lyria',{kind:'replace',parent:'p1-local',start:0,duration:4}))
})

test('Permission precedes temporary upload, no inline data, and deletion follows success',async t=>{
    const {run,requests,calls,prompts}=client(t,{kinds:['melody']})
    await run(melody)
    assert.deepEqual(calls.map(c=>c.method),['GET','POST','POST','POST','GET','GET','DELETE'])
    assert.equal(calls[1].path,me+'references')
    const form=calls[1].body
    assert.equal(form.get('purpose'),'reference')
    assert.equal(form.get('sourceType'),'upload')
    assert.equal(await form.get('file').text(),atob(reference.data))
    assert.equal(calls.at(-1).path,me+'references/ref-1')
    assert.match(prompts[0],/上传参考音频/)
    assert.match(prompts[1],/自动写词已包含/)
    assert.deepEqual(requests[0].source,{type:'temporary',id:'ref-1'})
    assert.equal(requests[0].allowExternalAudio,true)
    assert.doesNotMatch(JSON.stringify(requests[0]),/RIFF|mimeType|data|reference/)
    assert.deepEqual(Object.keys(recentOrders()[0]).sort(),['executionId','kind','provider','quoteId'])
})

test('Declining upload or quote prevents submission and releases any unused reference',async t=>{
    let allowed=0
    const {run,paths}=client(t,{kinds:['melody'],allow:i=>i<=allowed})
    await assert.rejects(run(melody),/取消上传/)
    assert.deepEqual(paths(),[me+'studio-models'])
    allowed=2
    await assert.rejects(run(melody),/取消报价/)
    assert.deepEqual(paths().slice(-4),[me+'references',quotes,order+'/cancel',me+'references/ref-1'])
    assert.equal(recentOrders().length,0)
})

test('Unauthorized, unlicensed and invalid versions never reach upload or quote',async t=>{
    let expired=true
    const {run,paths,prompts}=client(t,{kinds:['replace'],intercept:path=>{
        if(expired)return Response.json({},{status:401})
        if(path.startsWith('/api/e/lyria-songs/'))return ok({studio:{versionKey:'lyria-different',history:'signed'}})
    }})
    await assert.rejects(run(melody),StudioSessionError)
    expired=false
    await assert.rejects(run(melody),{status:403})
    await assert.rejects(run({kind:'replace',parent:'lyria-user',start:0,duration:4},'lyria'),{status:410})
    assert.equal(prompts.length,0)
    assert.ok(!paths().includes(quotes)&&!paths().includes(me+'references'))
})

test('Malformed, expired, mismatched and multi-song quotes cannot be confirmed',async t=>{
    let patch
    const {run,paths,prompts}=client(t,{intercept:(path,request)=>{
        if(path===quotes)return ok({...request,quoteId:'q',status:'quoted',maxCredits:5,unitCredits:5,
            steps:[{step:1,status:'pending',kind:'song-gen'}],...patch})
    }})
    for(patch of [{executionId:'other'},{maxCredits:6},{expiresAt:'2000-01-01T00:00:00Z'},{quoteId:'../escape'},
        {maxCredits:10,steps:[1,2].map(step=>({step,status:'pending',kind:'song-gen'}))}]){
        await assert.rejects(run())
    }
    assert.deepEqual(prompts,[])
    assert.ok(!paths().includes(confirmPath))
})

test('A confirmed composite Lyria task waits for each step and checks the original signed handle',async t=>{
    const {run,calls,requests,prompts}=client(t,{kinds:['stem'],steps:['add-part','isolate']})
    const result=await run({kind:'stem',parent:'lyria-parent',instrument:'Keys',layerRange:{offset:2,length:4}},'lyria')
    assert.equal(result.headers.get('X-Flowtu-Version'),'lyria-song')
    assert.equal(requests[0].history,'signed')
    assert.deepEqual(requests[0].source,{type:'version',id:'lyria-parent'})
    assert.match(prompts[0],/最多 20 积分/)
    assert.deepEqual(calls.slice(3,7).map(c=>c.path),[confirmPath,order,confirmPath,order])
    assert.deepEqual(calls.filter(c=>c.path===confirmPath).map(c=>c.body.step),[1,2])
})

test('A changed next step or price stops the sequence before a second confirmation',async t=>{
    let change
    const {run,paths}=client(t,{steps:['add-part','isolate'],intercept:(path,body,q)=>{
        if(path===order)change(q)
    }})
    for(change of [q=>q.maxCredits++,q=>q.steps[1].kind='swap',q=>q.steps[1].status='running'])
        await assert.rejects(run(song,'lyria'))
    assert.equal(paths().filter(p=>p===confirmPath).length,3)
})

test('Selection change during confirmation cancels without starting the job',async t=>{
    let stale=false
    const {run,paths}=client(t,{allow:()=>{stale=true;return true}})
    await assert.rejects(run(song,'lyria',{check(){if(stale)throw Error('selection changed')}}),/selection changed/)
    assert.equal(paths().at(-1),order+'/cancel')
    assert.ok(!paths().includes(confirmPath))
})

test('Lost confirmation response recovers the same order. Reopening and downloading only issue GETs',async t=>{
    const {run,paths,calls,controller}=client(t,{intercept:(path,body,q)=>{
        if(path===confirmPath){
            Object.assign(q.steps[0],{status:'succeeded',songKey:'song'})
            q.status='succeeded'
            throw TypeError('network timeout')
        }
    }})
    assert.equal(await (await run()).text(),'uncut song')
    const info=await lookupMusicOrder(recentOrders()[0],controller.signal)
    assert.equal(await (await info.download()).text(),'uncut song')
    assert.deepEqual(calls.filter(c=>c.method!=='GET').map(c=>c.path),[quotes,confirmPath])
    assert.equal(paths().filter(p=>p===order).length,2)
})

test('502 studio_lyrics_failed checks original order, releases temporary file and never starts another job',async t=>{
    const {run,paths}=client(t,{kinds:['melody'],intercept:(path,body,q)=>{
        if(path===confirmPath){
            q.steps[0].status='failed'
            return Response.json({ok:false,error:{code:'studio_lyrics_failed'}},{status:502})
        }
    }})
    await assert.rejects(run(melody),/自动写词失败/)
    assert.deepEqual(paths(),[me+'studio-models',me+'references',quotes,confirmPath,order,me+'references/ref-1'])
})

test('Cancel after submission stops the remaining steps without deleting a potentially active reference',async t=>{
    const {run,paths,controller}=client(t,{kinds:['stem'],steps:['add-part','isolate'],intercept:path=>{
        if(path===confirmPath)controller.abort()
    }})
    await assert.rejects(run({kind:'stem',instrument:'Bass',reference},'lyria'),{name:'AbortError'})
    assert.deepEqual(paths(),[me+'studio-models',me+'references',quotes,confirmPath,order+'/cancel'])
    assert.equal(recentOrders().length,1)
})

test('Mureka separate fetches the original multipart package and verifies the requested tracks',async t=>{
    const {paths,controller}=client(t,{kinds:['separate'],intercept:path=>{
        if(path===order+'/stems'){
            const form=new FormData()
            for(const name of ['Drums','Bass'])form.set(name,new Blob([name],{type:'audio/wav'}),name+'.wav')
            return new Response(form)
        }
    }})
    const files=await requestMurekaStems(reference,['Drums','Bass'],controller.signal)
    assert.equal(await files.get('Bass').text(),'Bass')
    assert.deepEqual(paths().slice(-3),[order,order+'/stems',me+'references/ref-1'])
})

test('A producer plan cannot approve a quote or inject a different service',async t=>{
    const {paths,controller,prompts}=client(t,{kinds:['stem'],allow:()=>false})
    const plan={provider:'lyria',action:'layer',instrument:'Keys',prompt:'piano',accepted:true,url:'/override'}
    const ctx={duration:8,bpm:110,signal:controller.signal}
    await assert.rejects(runCloudTool(plan,ctx),/确认报价/)
    assert.deepEqual(paths(),[])
    await assert.rejects(runCloudTool(plan,{...ctx,submit:executeMusicQuote}),/取消报价/)
    assert.equal(prompts.length,1)
    assert.deepEqual(paths(),[me+'studio-models',quotes,order+'/cancel'])
})

test('Uncertain settlement retains the original reference. A different order cannot be downloaded',async t=>{
    let switched=false
    const {run,paths,controller}=client(t,{kinds:['extend'],intercept:(path,body,q)=>{
        if(path===order)return ok(switched?{...q,executionId:'different'}:{...q,status:'unknown'})
    }})
    await assert.rejects(run({kind:'extend',reference}),/勿重复提交/)
    switched=true
    await assert.rejects(lookupMusicOrder(recentOrders()[0],controller.signal),/原报价不符/)
    assert.deepEqual(paths(),[me+'studio-models',me+'references',quotes,confirmPath,order,order])
})

test('The platform must return audio and a valid version. Invalid media cannot trigger another generation',async t=>{
    const {run,paths}=client(t,{audio:()=>new Response('<html/>',{headers:{'Content-Type':'text/html'}})})
    await assert.rejects(run(),/取回音频失败/)
    assert.deepEqual(paths(),[me+'studio-models',quotes,confirmPath,order,me+'songs/song/audio'])
})
