import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {layerLevel} from '../src/flowtu/layer-check.ts'
import {readFileSync} from 'node:fs'
import {createLyriaProvider,musicMiddleware,requestForMusic,readAudio} from '../server/music-provider.mjs'
import {branchCache} from '../server/lyria-session.mjs'
import {installLyriaAssets,projects,projectMusicFetch} from '../src/flowtu/lyria-portable.ts'
import {actions,detectLyriaAction,requestedParts,requestedSeconds,planPlacement,actualWindow} from '../src/flowtu/lyria-actions.ts'

const bytes=readFileSync(new URL('../public/flowtu-simple/drums.mp3',import.meta.url))
const reference={mimeType:'audio/mpeg',data:bytes.toString('base64')}
const input={kind:'song-gen',prompt:'An original song\n[Verse]\nFirst line',bpm:102,duration:60}
const generated=(id='cloud-parent')=>Response.json({id,status:'completed',steps:[
    {type:'user_input',content:[{type:'audio',data:'NOT_THE_RETURNED_AUDIO'}]},
    {type:'model_output',content:[{type:'text',text:'duration_secs 999'}]},
    {type:'model_output',content:[{type:'audio',data:reference.data,mime_type:reference.mimeType}]}
]})
test('Assess only the delivered interval, leave rests in place and attenuate over-range peaks on either channel',()=>{
    const left=new Float32Array([1,0,0,0,.1,1])
    const right=new Float32Array([0,0,0,1.4,0,0])
    const audio={sampleRate:10,length:6,numberOfChannels:2,getChannelData:c=>c?right:left}
    assert.ok(layerLevel(audio,.1,.2,false).quiet)
    assert.deepEqual(layerLevel(audio,.4,.1,false),{quiet:false,trimDb:0})
    assert.deepEqual(layerLevel(audio,.1,.4,false),{quiet:false,trimDb:-9})
    assert.deepEqual(layerLevel(audio,.1,.4,true),{quiet:false,trimDb:-4})
    assert.ok(right[3]>1.39)
})
const signed={inlineData:reference,thoughtSignature:'private-signature',extraProviderField:{preserve:true}}
const signedResult=()=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'Lyrics'},signed]}}]})

test('A signed vocal selection stays in its original clock for inspiration, arranging, editing and continuation',()=>{
    const parent={history:'signed',duration:31,part:signed}
    const body={...input,history:'signed',parent:'opaque',sourceRange:{offset:9,length:4},duration:8}
    for(const kind of ['inspire','arrange','edit','extend']){
        const [part,instruction,...others]=requestForMusic({...body,kind},'lyria-4',parent).contents[0].parts
        assert.deepEqual(part,signed)
        assert.equal(others.length,0)
        assert.match(instruction.text,/0:09\.00 to 0:13\.00/)
        if(kind==='extend'){
            assert.match(instruction.text,/through 0:13\.00/)
            assert.match(instruction.text,/to 0:21\.00/)
            assert.doesNotMatch(instruction.text,/after the existing end/)
        }
    }
    assert.throws(()=>requestForMusic({...body,kind:'edit',sourceRange:{offset:30,length:2}},'lyria-4',parent))
    assert.throws(()=>requestForMusic({...body,kind:'inspire',reference,parent:undefined}))
})

async function setup(t,reply=()=>generated(),extensions={}){
    const calls=[]
    const adapter=createLyriaProvider(()=>'server-key',async(url,opts)=>{
        calls.push({url,headers:opts.headers,method:opts.method,payload:opts.body&&JSON.parse(opts.body)})
        return reply(calls.length)
    })
    const run=musicMiddleware(adapter,extensions)
    const server=createServer((req,res)=>{
        req.flowtuSessionId=req.headers['x-session']
        req.flowtuKeys={lyria:req.headers['x-test-key']}
        run(req,res,()=>res.end())
    })
    await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
    t.after(()=>server.close())
    const origin='http://127.0.0.1:'+server.address().port
    const send=async(body,session='host',key='session-key',kind=body.kind)=>{
        const res=await fetch(origin+'/api/flowtu/music/'+kind,{method:'POST',
            headers:{origin,'Content-Type':'application/json','x-session':session,'x-test-key':key},
            body:JSON.stringify(body)})
        const data=Buffer.from(await res.arrayBuffer())
        if(res.ok)assert.deepEqual(data,bytes)
        else assert.doesNotMatch(data.toString(),/session-key|private-signature|cloud-parent|server-key/)
        return {status:res.status,handle:res.headers.get('x-flowtu-version'),headers:Object.fromEntries(res.headers)}
    }
    return {calls,send,origin}
}

test('Portable signed audio restores the entire Part on a fresh server after 24h, and fails closed on corruption or a key change',async t=>{
    const original=await setup(t,signedResult),restarted=await setup(t,signedResult)
    let origin=original.origin,session='yesterday',key='owner-key'
    const realFetch=globalThis.fetch
    t.mock.method(globalThis,'fetch',(path,init)=>{
        if(path==='/api/e/me/studio/model-credentials')return Response.json({})
        const headers=new Headers(init.headers)
        headers.set('origin',origin)
        headers.set('x-session',session)
        headers.set('x-test-key',key)
        assert.ok(path.startsWith('/api/e/me/studio/music/'))
        return realFetch(origin+path.replace('/api/e/me/studio/music/','/api/flowtu/music/'),{...init,headers})
    })
    const send=(project,parent)=>projectMusicFetch(project,parent)('/api/e/me/studio/music/'+(parent?'edit':'song-gen'),{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...input,kind:parent?'edit':'song-gen',history:'signed',parent})
    })
    const p={},first=await send(p),id=first.headers.get('x-flowtu-version')
    assert.match(id,/^p1-/)
    assert.deepEqual(Buffer.from(await first.arrayBuffer()),bytes)
    const encrypted=Buffer.from(await projects.get(p).get(id).arrayBuffer())
    for(const clear of [key,signed.thoughtSignature,bytes])assert.ok(!encrypted.includes(clear))
    const tomorrow=Date.now()+86400000
    t.mock.method(Date,'now',()=>tomorrow)
    origin=restarted.origin
    session='tomorrow'
    const opened={}
    await assert.rejects(send(opened,id),/签名/)
    const assets=new Map([[id,new Blob([encrypted])]])
    installLyriaAssets(opened,assets)
    key='different'
    assert.equal((await send(opened,id)).status,409)
    key='owner-key'
    const broken=Buffer.from(encrypted)
    broken[broken.length-1]^=1
    assets.set(id,new Blob([broken]))
    assert.equal((await send(opened,id)).status,409)
    assert.equal(restarted.calls.length,0)
    assets.set(id,new Blob([encrypted]))
    const edited=await send(opened,id)
    assert.equal(edited.status,200)
    assert.notEqual(edited.headers.get('x-flowtu-version'),id)
    assert.equal(restarted.calls.length,1)
    assert.deepEqual(restarted.calls[0].payload.contents[0].parts[0],signed)
    assert.equal(assets.size,2)
})

test('Distinct operation routes use only allowed Google fields, one reference and one result',async t=>{
    const {calls,send}=await setup(t)
    const expects={
        'song-gen':'original song',inspire:'new melodies','add-part':'combined mix',edit:'exactly as requested',
        arrange:'Rearrange',separate:'Isolate only',stem:'new dry part',isolate:'silent gaps',
        remove:'Remove only',swap:'Replace the',replace:'0:01.00 to 0:02.00',sample:'loopable',extend:'total of'
    }
    assert.deepEqual(Object.keys(actions).sort(),Object.keys(expects).sort())
    for(const [kind,fragment] of Object.entries(expects)){
        const body={...input,kind,instrument:'Bass',duration:1,start:1,guide:'Cmaj7 over G',tracks:['Drums']}
        const textOnly=kind==='song-gen'||kind==='stem'
        if(!textOnly)body.reference=reference
        const {handle,status}=await send(body)
        assert.equal(status,200,kind)
        assert.equal(handle,null)
        const {payload,headers,url}=calls.at(-1)
        assert.equal(headers['x-goog-api-key'],'session-key')
        assert.equal(headers['Api-Revision'],'2026-05-20')
        assert.ok(url.endsWith('/v1beta/interactions'))
        assert.deepEqual(Object.keys(payload).sort(),['input','model','store'])
        const prompt=textOnly?payload.input:payload.input[0].text
        assert.ok(prompt.includes(fragment),kind)
        if(!['separate','isolate','remove'].includes(kind))assert.ok(prompt.includes('Cmaj7 over G'))
        if(!textOnly)assert.deepEqual(payload.input[1],{type:'audio',mime_type:'audio/mpeg',data:reference.data})
        assert.equal(payload.store,false)
    }
    assert.equal(calls.length,Object.keys(expects).length)
})

// Use a distinct, decodable intermediate mix. Returning its exact bytes for
// the isolated part is a failure even when the upstream status is 200.
const mixBytes=Buffer.from(bytes)
mixBytes[mixBytes.length-1]^=1
const mixPart={...signed,thoughtSignature:'new-mix',inlineData:{...reference,data:mixBytes.toString('base64')}}
const mixResponse=()=>Response.json({candidates:[{content:{parts:[mixPart]}}]})
const layer={kind:'stem',instrument:'Bass',history:'signed',reference,layerRange:{offset:5,length:3},
    start:44,duration:3,guide:'Em7 D Am7 B7',prompt:'warm, round tone'}

test('Add & Isolate keeps both long returns, checks only the requested source interval, and identifies short stages',async()=>{
    const wave=seconds=>{
        const b=Buffer.alloc(44+seconds*16000)
        b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8)
        b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22)
        b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32)
        b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40)
        return {mimeType:'audio/wav',data:b.toString('base64')}
    }
    const run=(seconds,kind='stem',layerRange=layer.layerRange)=>{
        const queue=seconds.slice()
        const adapter=createLyriaProvider(()=>'test',async()=>{
            const inlineData=wave(queue.shift())
            return Response.json({candidates:[{content:{parts:[{...signed,inlineData}]}}]})
        })
        return adapter.generate({...layer,kind,reference:wave(20),history:'off',layerRange},new AbortController().signal,{})
    }
    for(const [lengths,kind] of [[[28,32],'stem'],[[28],'add-part'],[[10,9],'stem']]){
        const take=await run(lengths,kind)
        assert.deepEqual(take.bytes,Buffer.from(wave(lengths.at(-1)).data,'base64'))
    }
    await assert.rejects(run([6]),/添加声部.*6\.00.*8\.00/)
    await assert.rejects(run([25,6]),/提取声部.*6\.00.*8\.00/)
    await assert.rejects(run([6],'add-part',null),/添加声部.*6\.00.*20\.00/)
})

test('A signed song can add and extract a vocal performance while keeping its source and lyrics distinct',async t=>{
    const {calls,send}=await setup(t,n=>n===2?mixResponse():signedResult())
    const parent=(await send({...input,history:'signed'})).handle
    const lyrics='[Chorus]\n星光穿过云海\n风从窗边来'
    const result=await send({...layer,instrument:'Vocals',reference:undefined,parent,lyrics,prompt:'A soft harmony'})
    assert.equal(result.status,200)
    assert.ok(result.handle)
    const [source,add]=calls[1].payload.contents[0].parts
    assert.deepEqual(source,signed)
    assert.match(add.text,/Add new sung vocals/)
    assert.match(add.text,/0:05\.00 to 0:08\.00/)
    assert.match(add.text,/combined mix/)
    assert.ok(add.text.endsWith('Lyrics:\n'+lyrics))
    assert.doesNotMatch(add.text,/Instrumental only/)
    const [mix,isolate]=calls[2].payload.contents[0].parts
    assert.deepEqual(mix,mixPart)
    assert.match(isolate.text,/only the newly added sung vocals/)
    assert.match(isolate.text,/pre-existing vocals/)
    assert.doesNotMatch(isolate.text,/星光|soft harmony|BPM/)
    assert.equal(calls.length,3)
})

test('Adding vocals to instrumental audio is distinct from editing an uploaded singer',async t=>{
    const {calls,send}=await setup(t,signedResult)
    const lyrics='[Verse]\nOne line\nAnother line'
    const add={...layer,kind:'add-part',instrument:'Vocals',prompt:'Add vocals\n'+lyrics,lyrics}
    const result=await send(add)
    assert.equal(result.status,200)
    assert.ok(result.handle)
    const [prompt,source]=calls[0].payload.contents[0].parts
    assert.deepEqual(source,{inlineData:reference})
    assert.match(prompt.text,/Add new sung vocals/)
    assert.equal(prompt.text.split(lyrics).length,2)
    assert.doesNotMatch(prompt.text,/Instrumental only/)
    for(const kind of ['isolate','remove','swap','separate']){
        assert.equal((await send({...add,kind})).status,422)
    }
    assert.equal(calls.length,1)
    const follow=await send({kind:'separate',instrument:'Vocals',parent:result.handle})
    assert.equal(follow.status,200)
    assert.deepEqual(calls[1].payload.contents[0].parts[0],signed)
})

test('Separation of a signed recording stays with its issuer even with a different default separator',async t=>{
    let otherCalls=0
    const separate={capabilities:['separate'],configured:()=>true,generate:async()=>{otherCalls++;return {bytes,mime:'audio/mpeg'}}}
    const {calls,send}=await setup(t,signedResult,{separate})
    const parent=(await send({...input,history:'signed'})).handle
    const edit={kind:'separate',instrument:'Vocals',parent}
    for(const provider of [undefined,'Lyria']){
        assert.equal((await send({...edit,provider})).status,200)
        assert.deepEqual(calls.at(-1).payload.contents[0].parts[0],signed)
    }
    assert.equal((await send({...edit,parent:'stale'})).status,410)
    for(const provider of ['External','Mureka']){
        assert.ok((await send({...edit,provider})).status>=400)
    }
    assert.equal(otherCalls,0)
    assert.equal(calls.length,3)
})

test('Branch eviction respects authenticated use and the eight-hour absolute deadline',()=>{
    let time=0
    const cache=branchCache({now:()=>time})
    const owner=cache.owner('session','key')
    const save=()=>cache.remember(owner,'signed',{},signed,9)
    const [first,second,third]=Array.from({length:32},save)
    time=7*3600_000
    assert.equal(cache.get(owner,first).part,signed)
    assert.throws(()=>cache.get(cache.owner('other','key'),second),{status:410})
    assert.throws(()=>cache.get(cache.owner('session','other-key'),second),{status:410})
    const next=save()
    assert.throws(()=>cache.get(owner,second),{status:410})
    assert.equal(cache.get(owner,first).part,signed)
    assert.equal(cache.get(owner,third).part,signed)
    time=8*3600_000
    assert.throws(()=>cache.get(owner,first),{status:410})
    assert.equal(cache.get(owner,next).part,signed)
    time+=8*3600_000
    assert.throws(()=>cache.get(owner,next),{status:410})
})

test('A large child cannot evict the signed song needed by the next stem of the same batch',()=>{
    let time=0
    const cache=branchCache({limit:Buffer.byteLength(JSON.stringify(signed)),now:()=>time})
    const owner=cache.owner('session','key')
    const parent=cache.remember(owner,'signed',{},signed,9)
    assert.ok(parent)
    assert.equal(cache.remember(owner,'signed',{},signed,9,parent),undefined)
    assert.equal(cache.get(owner,parent).part,signed)
    time+=8*3600_000
    assert.throws(()=>cache.get(owner,parent),{status:410})
})

test('Add then isolate uses the new signed mix once and crops on the source clock',async t=>{
    const {calls,send}=await setup(t,n=>n===2?mixResponse():signedResult())
    const parent=(await send({...input,history:'signed'})).handle
    const result=await send({...layer,parent,reference:undefined})
    assert.equal(result.status,200)
    assert.ok(result.handle&&result.handle!==parent)
    assert.equal(calls.length,3)
    const [original,add]=calls[1].payload.contents[0].parts
    assert.deepEqual(original,signed)
    assert.match(add.text,/combined mix/)
    assert.match(add.text,/0:05.00 to 0:08.00/)
    assert.match(add.text,/Em7 D Am7 B7/)
    const [mix,isolate]=calls[2].payload.contents[0].parts
    assert.deepEqual(mix,mixPart)
    assert.match(isolate.text,/Isolate only the newly added Bass/)
    assert.doesNotMatch(isolate.text,/Em7|warm|BPM/)
    await send({kind:'isolate',instrument:'Bass',parent:result.handle})
    assert.deepEqual(calls[3].payload.contents[0].parts[0],signed)
    for(const kind of ['stem','add-part']){
        assert.deepEqual(planPlacement({...layer,kind},{start:44,end:47},{duration:20,cutAt:5}),
            {begin:44,end:47,target:3,offset:5})
    }
})

test('An external layer uses only the selected bytes, without retaining a branch when history is off',async t=>{
    const {send,calls}=await setup(t,n=>n===1?mixResponse():signedResult())
    const result=await send({...layer,history:'off'})
    assert.equal(result.status,200)
    assert.equal(result.handle,null)
    assert.equal(calls.length,2)
    assert.deepEqual(calls[0].payload.contents[0].parts[1],{inlineData:reference})
    assert.deepEqual(calls[1].payload.contents[0].parts[0],mixPart)
    assert.ok(calls.every(c=>c.url.endsWith(':generateContent')&&!('store' in c.payload)))
})

test('Stored Lyria layer uses the interaction ID of the Add result',async t=>{
    const {send,calls}=await setup(t,n=>n===1?Response.json({id:'added',status:'completed',
        outputs:[{type:'audio',data:mixPart.inlineData.data}]}):generated())
    const result=await send({...layer,history:'cloud'})
    assert.equal(result.status,200)
    assert.ok(result.handle)
    assert.equal(calls.length,2)
    assert.equal(calls[1].payload.previous_interaction_id,'added')
})

test('Layer requests reject invalid bounds before billing, missing signatures and unchanged mixes',async t=>{
    const {send,calls}=await setup(t,n=>n===1?Response.json({candidates:[{content:{parts:[{inlineData:reference}]}}]}):mixResponse())
    assert.equal((await send({...layer,layerRange:{offset:19,length:5}})).status,400)
    assert.equal((await send({...layer,instrument:''})).status,400)
    assert.equal(calls.length,0)
    assert.equal((await send(layer)).status,502)
    assert.equal(calls.length,1)
    assert.equal((await send(layer)).status,422)
    assert.equal(calls.length,3)
})

test('Reference-only continuation omits the project guide, track labels, BPM and key',async t=>{
    const {calls,send}=await setup(t)
    const body={...input,kind:'extend',reference,prompt:'Continue the same mood',duration:8,
        guide:'PROJECT_GUIDE',key:'Bb',tracks:['Violin'],contextual:false}
    assert.equal((await send(body,'host','')).status,200)
    assert.equal(calls[0].headers['x-goog-api-key'],'server-key')
    const prompt=calls[0].payload.input[0].text
    assert.doesNotMatch(prompt,/PROJECT_GUIDE|Violin|Bb|BPM/)
    assert.match(prompt,/Append about 8 seconds/)
})

test('Cloud edits branch from original, bound to session and key, no original id on client',async t=>{
    const {calls,send}=await setup(t,n=>generated(n===1?'cloud-parent':'cloud-child'))
    const first=await send({...input,history:'cloud'})
    assert.equal(first.status,200)
    assert.ok(first.handle)
    assert.doesNotMatch(JSON.stringify(first.headers),/cloud-parent|session-key/)
    assert.equal(calls[0].payload.store,true)
    const edit={kind:'separate',parent:first.handle,history:'cloud',instrument:'Vocals'}
    assert.equal((await send(edit,'other')).status,410)
    assert.equal((await send(edit,'host','new-key')).status,410)
    assert.equal((await send({...edit,history:'signed'})).status,400)
    assert.equal((await send({...edit,reference})).status,400)
    assert.equal(calls.length,1)
    for(const instrument of ['Vocals','Guitar']){
        const child=await send({...edit,instrument})
        assert.equal(child.status,200)
        assert.notEqual(child.handle,first.handle)
        assert.equal(calls.at(-1).payload.previous_interaction_id,'cloud-parent')
        assert.equal(calls.at(-1).payload.store,true)
        assert.equal(typeof calls.at(-1).payload.input,'string')
    }
})

test('Signed follow-up replays the entire untouched Audio Part without Interactions fields',async t=>{
    const {calls,send}=await setup(t,signedResult)
    const first=await send({...input,kind:'arrange',reference,history:'signed',hifi:true})
    assert.equal(first.status,200)
    assert.ok(first.handle)
    assert.doesNotMatch(JSON.stringify(first.headers),/private-signature|session-key/)
    const next=await send({...input,kind:'edit',parent:first.handle,history:'signed'})
    assert.equal(next.status,200)
    assert.equal(calls.length,2)
    const [one,two]=calls
    assert.equal(one.payload.generationConfig.responseFormat.audio.mimeType,'AUDIO_WAV')
    assert.deepEqual(one.payload.contents[0].parts[1],{inlineData:reference})
    assert.deepEqual(two.payload.contents[0].parts[0],signed)
    assert.match(two.payload.contents[0].parts[1].text,/First line/)
    assert.deepEqual(Object.keys(two.payload),['contents'])
    assert.ok(calls.every(c=>c.url.endsWith('/models/lyria-4:generateContent')&&!c.headers['Api-Revision']))
})

test('Never repeat a paid POST. Only poll the original stored result and honor cancellation',async t=>{
    const {calls,send}=await setup(t,n=>n===1?Response.json({status:'in_progress',id:'original-token'}):generated())
    assert.equal((await send({...input,history:'cloud'})).status,200)
    assert.deepEqual(calls.map(c=>c.method),['POST','GET'])
    assert.ok(calls[1].url.endsWith('/interactions/original-token'))
    const adapter=createLyriaProvider(()=>'key',async()=>Response.json({status:'queued',id:'pending'}))
    const stop=new AbortController()
    const promise=adapter.generate({...input,history:'cloud'},stop.signal,{session:'session'})
    stop.abort()
    await assert.rejects(promise,{name:'AbortError'})
})

test('Reject unsuitable refs, overlong extensions, missing protocol/auth and malformed results before payment or import',async t=>{
    const {calls,send}=await setup(t)
    for(const bad of [
        {...input,reference},{...input,kind:'extend',duration:307,reference},
        {...input,kind:'replace',start:306,duration:2,reference},{...input,kind:'isolate',instrument:'人声',reference},
        {...input,previous_interaction_id:'injected'},{...input,history:'wrong'},
        {...input,kind:'edit',reference:{...reference,data:'invalid'}}
    ])assert.ok((await send(bad)).status>=400)
    assert.equal((await send(input,'','','extend')).status,400)
    assert.equal((await send({...input,history:'cloud'},'')).status,403)
    assert.equal(calls.length,0)
    const part={type:'audio',data:reference.data}
    assert.throws(()=>readAudio({outputs:[part,part]}))
    assert.throws(()=>readAudio({outputs:[{...part,mime_type:'audio/wav'}]}))
    assert.throws(()=>readAudio({outputs:[{...part,data:part.data+'!'}]}))
    assert.throws(()=>requestForMusic({...input,history:'signed',parent:'not-validated'}))
})

test('Provider error categories are safe, including 200 blocked response and invalid key',async t=>{
    const failures=[
        [422,{error:{code:'recitation',message:'server-key'}},400],
        [422,{errors:[{code:'content_blocked'}]},200],
        [422,{candidates:[{finishReason:'SAFETY'}]},200],
        [401,{error:{details:[{reason:'API_KEY_INVALID'}]}},400],
        [429,{error:{message:'session-key'}},429],
        [502,{status:'failed'},200],[502,{outputs:[]},200]
    ]
    const {calls,send}=await setup(t,n=>Response.json(failures[n-1][1],{status:failures[n-1][2]}))
    for(const [expected] of failures)assert.equal((await send(input)).status,expected)
    assert.equal(calls.length,failures.length)
})

test('UI routes explicit edits, keeps ordinary prompts for the agent, and preserves source instrument order',()=>{
    for(const [text,kind] of [
        ['按乐器分轨，提取钢琴、贝斯','separate'],['结合上下文扩写到 60 秒','extend'],
        ['局部重绘 10 到 12 秒','replace'],['提取钢琴','isolate'],['去掉贝斯','remove'],
        ['把电吉他换成钢琴','swap'],['参考律动写一段','inspire'],['在伴奏上加入人声','add-part'],
        ['把它改编成爵士乐','arrange'],['改写歌词','edit'],['写一首歌','song-gen'],
        ['帮我配一段贝斯',undefined],['简单一点',undefined],['提取和弦',undefined]
    ])assert.equal(detectLyriaAction(text),kind,text)
    assert.deepEqual(requestedParts('把电吉他换成钢琴'),['Guitar','Keys'])
    assert.equal(requestedSeconds('扩写到 60 秒','extend',15),45)
    assert.equal(requestedSeconds('再续写 20 秒','extend',15),20)
})

test('Selection placement cuts only requested material from the returned full timeline',()=>{
    const area={start:12,end:20}
    const source={position:12,duration:8}
    const extension={kind:'extend',start:12,duration:10}
    const added=planPlacement(extension,area,source)
    assert.deepEqual(added,{begin:12,end:20,offset:8,target:8})
    assert.deepEqual(actualWindow(added,16),{offset:8,target:8,trim:true})
    assert.throws(()=>actualWindow(added,8))
    assert.deepEqual(planPlacement(extension,area,source,true),added,'a stale relative toggle cannot move a marked selection')
    const cursor={start:4,end:4}
    assert.deepEqual(planPlacement(extension,cursor,source,true),{begin:20,end:30,offset:8,target:10})
    const replacement={kind:'replace',start:1,duration:3}
    assert.deepEqual(planPlacement(replacement,area,source,true),{begin:12,end:15,offset:1,target:3})
    assert.deepEqual(planPlacement(replacement,cursor,source,true),{begin:13,end:16,offset:1,target:3})
    assert.deepEqual(planPlacement(replacement,area,{duration:14}),{begin:12,end:15,offset:1,target:3})
    assert.deepEqual(actualWindow(planPlacement({...extension,kind:'song-gen'},area),5),{target:5,offset:0,trim:false})
})

