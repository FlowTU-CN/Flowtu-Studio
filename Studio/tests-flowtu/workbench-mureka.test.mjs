import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import JSZip from 'jszip'
import {createMurekaSeparator} from '../server/mureka.mjs'
import {createLyriaProvider,musicMiddleware} from '../server/music-provider.mjs'
import {requestMurekaStems,separationOptions,localStemHeaders,stemPlacement,generatedOrigin,stemPlan,sameStemInput} from '../src/flowtu/music-separation.ts'
import {detectLyriaAction,requestedSplitParts} from '../src/flowtu/lyria-actions.ts'

// No account, real API or user-provided media is used in this suite.
const reference={mimeType:'audio/mpeg',data:readFileSync(new URL('../public/flowtu-simple/drums.mp3',import.meta.url)).toString('base64')}
const mockToken='test-only-local-key'
const download='https://cdn.mureka.cn/files/archive.zip?test-private'
function wave(seconds=20,offset=100){
    const bytes=Buffer.alloc(44+seconds*8000*2)
    bytes.write('RIFF')
    bytes.writeUInt32LE(bytes.length-8,4)
    bytes.write('WAVEfmt ',8)
    bytes.writeUInt32LE(16,16)
    bytes.writeUInt16LE(1,20)
    bytes.writeUInt16LE(1,22)
    bytes.writeUInt32LE(8000,24)
    bytes.writeUInt32LE(16000,28)
    bytes.writeUInt16LE(2,32)
    bytes.writeUInt16LE(16,34)
    bytes.write('data',36)
    bytes.writeUInt32LE(bytes.length-44,40)
    bytes.writeInt16LE(10000,44+offset*2)
    return bytes
}
async function zip(files={'guitar.wav':wave(),'vocals.wav':wave(20,500),'secret.txt':mockToken}){
    const archive=new JSZip()
    for(const [name,bytes] of Object.entries(files))archive.file(name,bytes)
    return archive.generateAsync({type:'nodebuffer'})
}
const job={kind:'separate',provider:'Mureka',instruments:['Vocals','Guitar','Keys'],reference}
// Exercise the original local server independently from the Web quote client.
const localSubmit=send=>(reference,instruments,signal)=>send('/api/flowtu/music/separate',{
    method:'POST',signal,headers:{...localStemHeaders,'Content-Type':'application/json'},
    body:JSON.stringify({provider:'Mureka',reference,instruments})
})

test('Vocal separation chooses the split workflow and piano, keys and flute preserve provider-specific meanings',()=>{
    assert.equal(detectLyriaAction('从这首歌提取人声'),'separate')
    assert.equal(detectLyriaAction('提取人声 MIDI'),undefined)
    assert.deepEqual(requestedSplitParts('钢琴、键盘和长笛分轨','Mureka'),['Piano','Keys','Flute'])
    assert.deepEqual(requestedSplitParts('分离歌声和电钢琴','Mureka'),['Vocals','Keys'])
    assert.deepEqual(requestedSplitParts('钢琴、键盘和长笛分轨','Lyria'),['Keys','Woodwinds'])
})
async function setup(t,archive,key=''){
    const calls=[]
    const google=[]
    const provider=createMurekaSeparator(()=>mockToken,async(url,options)=>{
        calls.push({url:String(url),...options})
        return options.method==='POST'?Response.json({zip_url:download}):new Response(archive)
    })
    const primary=createLyriaProvider(()=>key,async(url,options)=>{
        google.push(JSON.parse(options.body))
        return Response.json({candidates:[{content:{parts:[{inlineData:reference,thoughtSignature:'test-signature'}]}}]})
    })
    const middleware=musicMiddleware(primary,{},provider)
    const server=createServer((req,res)=>{
        req.flowtuSessionId='test-session'
        void middleware(req,res,()=>res.end())
    })
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    t.after(()=>server.close())
    const origin='http://127.0.0.1:'+server.address().port
    const send=(path,options)=>fetch(origin+path,{...options,headers:{...options?.headers,origin}})
    const post=(body,route='separate',headers=localStemHeaders)=>send('/api/flowtu/music/'+route,{method:'POST',
        headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)})
    const status=await send('/api/flowtu/music/status',{headers:localStemHeaders}).then(r=>r.json())
    return {status,send,post,calls,google}
}

test('File drop preserves the whole song, while short and signed selections crop to the marked area',()=>{
    assert.deepEqual(stemPlacement({duration:180},9.5),{dest:9.5,target:180,offset:0})
    const range={start:8,end:9.25}
    assert.deepEqual(stemPlacement({duration:4,range},15),{dest:8,target:1.25,offset:0})
    assert.deepEqual(stemPlacement({duration:180,range,cutAt:22},15),{dest:8,target:1.25,offset:22})
    assert.throws(()=>stemPlacement({duration:0},0))
})

test('Each new split request requires the same version, crop and inspected audio as the previous part',()=>{
    const signed={version:'current',position:2,duration:90,cutAt:9}
    assert.ok(sameStemInput(signed,{...signed}))
    for(const change of [{version:undefined},{version:'other'},{position:3},{duration:89},{cutAt:10}])
        assert.equal(sameStemInput(signed,{...signed,...change}),false)
    const wav=()=>new File(['audio'],'Selection 4.0s.wav')
    const local={file:wav(),position:11,duration:4,voice:'instrumental',audioOrigin:'lyria-instrument'}
    assert.ok(sameStemInput(local,{...local}))
    assert.equal(sameStemInput(local,undefined),false)
    for(const change of [{file:wav()},{file:undefined},{voice:'vocals'},{audioOrigin:'mureka-instrument'}])
        assert.equal(sameStemInput(local,{...local,...change}),false)
})
test('Source, signature and detector independently drive split routing, regardless of the displayed track language',()=>{
    const status={configured:true,separation:{provider:'Mureka',configured:true,instrumentalOnly:false,instruments:['Guitar','Vocals']}}
    const signed={version:'live',audioOrigin:'lyria-voice',voice:'vocals'}
    assert.equal(stemPlan(status,signed).provider,'Lyria')
    assert.equal(stemPlan(status,signed,'Mureka').provider,'Mureka')
    assert.equal(stemPlan(status,signed).parts.includes('Vocals'),false)
    const derived={audioOrigin:generatedOrigin('song-gen',undefined,'纯器乐编曲，不含人声。'),voice:'instrumental'}
    assert.equal(stemPlan(status,derived).provider,'Lyria')
    assert.equal(stemPlan(status,derived).parts.includes('Vocals'),false)
    assert.equal(stemPlan(status,{...derived,voice:'vocals'}).provider,'Mureka')
    assert.equal(stemPlan(status,{audioOrigin:'lyria-mix',voice:'unknown'}).provider,'Mureka')
    assert.equal(stemPlan(status,{...signed,version:undefined}).provider,'Mureka')
    assert.ok(stemPlan(status,{...signed,version:undefined,voice:'instrumental'},'Lyria').blocked)
    for(const prompt of ['Instrumental intro, then lead vocals','纯音乐前奏，后面加入人声']){
        const audioOrigin=generatedOrigin('song-gen',undefined,prompt)
        assert.equal(audioOrigin,'lyria-voice')
        assert.equal(stemPlan(status,{audioOrigin,voice:'instrumental'}).provider,'Mureka')
    }
    assert.equal(generatedOrigin('song-gen',undefined,'instrumental only, no vocals'),'lyria-instrument')
    for(const prompt of ['只弹一把吉他，不加其他乐器和人声。','不加入任何人声','no vocals','sin voces','sem vocais','ボーカルなし','보컬 없이']){
        const audioOrigin=generatedOrigin('inspire',undefined,prompt)
        assert.equal(audioOrigin,'lyria-instrument',prompt)
        assert.equal(stemPlan(status,{audioOrigin,voice:'unknown'}).provider,'Lyria')
        assert.equal(stemPlan(status,{audioOrigin,voice:'vocals'}).provider,'Mureka')
    }
    assert.equal(generatedOrigin('song-gen',undefined,'前奏不要人声，第二段加主唱'),'lyria-voice')
    for(const name of ['Lyria','原创歌曲','Vocal','ドラム']){
        assert.equal(stemPlan(status,{name,voice:'instrumental'}).provider,'Mureka')
        assert.equal(stemPlan(status,{name,voice:'instrumental'},'Lyria').blocked,undefined)
        assert.ok(stemPlan(status,{name,voice:'vocals'},'Lyria').blocked)
        assert.ok(stemPlan(status,{name,voice:'unknown'},'Lyria').blocked)
    }
})

test('An explicit instrumental selection goes to Lyria without Mureka fallback or a stale signed parent',async t=>{
    const {post,calls,google}=await setup(t,await zip(),'fake-lyria')
    const selected={mimeType:'audio/wav',data:wave(4,321).toString('base64')}
    const body={provider:'Lyria',instrument:'Guitar',reference:selected,history:'signed',instrumentalReference:true}
    assert.equal((await post({...body,instrumentalReference:false})).status,409)
    assert.equal((await post({...body,instrument:'Vocals'})).status,422)
    assert.equal((await post({provider:'Lyria',instrument:'Guitar',parent:'expired',history:'signed'})).status,410)
    assert.equal(google.length,0)
    const result=await post(body)
    assert.equal(result.status,200)
    await result.arrayBuffer()
    const inspire=await post({reference:selected,prompt:'New melody',history:'signed',duration:1.5},'inspire')
    assert.equal(inspire.status,200)
    await inspire.arrayBuffer()
    assert.equal(calls.length,0)
    assert.equal(google.length,2)
    for(const payload of google){
        const parts=payload.contents[0].parts
        assert.equal(parts.length,2)
        assert.deepEqual(parts[1],{inlineData:selected})
    }
})

test('A missing part returns detected choices and the next selection reuses the same paid split',async t=>{
    const {send,calls}=await setup(t,await zip())
    const updates=[],signal=new AbortController().signal
    const request=parts=>requestMurekaStems(reference,parts,signal,localSubmit(send),info=>updates.push(info))
    await assert.rejects(request(['Flute']),/未检出/)
    assert.equal(updates[0].cached,false)
    assert.deepEqual([...updates[0].available].sort(),['Guitar','Vocals'])
    const files=await request(['Guitar'])
    assert.deepEqual([...files.keys()],['Guitar'])
    assert.deepEqual(updates[1],{cached:true,available:updates[0].available})
    assert.equal(calls.length,2)
})

test('One local Mureka request delivers selected WAVs in order, omitting absent parts and private fields',async t=>{
    const {status,send,calls,google}=await setup(t,await zip())
    assert.equal(calls.length,0)
    assert.equal(status.configured,false)
    assert.equal(status.separation.oneStemPerRequest,false)
    assert.equal(status.separation.provider,'Mureka')
    assert.equal(status.separation.instrumentalOnly,false)
    assert.equal(status.separation.configured,true)
    assert.equal(status.separation.model,'audio-separation-2')
    assert.equal(status.separation.instruments.length,12)
    assert(!JSON.stringify(status).includes(mockToken))
    assert.equal(separationOptions(status,true).configured,false)
    assert.equal(separationOptions(status,false).provider,'Mureka')
    const files=await requestMurekaStems(reference,job.instruments,new AbortController().signal,localSubmit(send))
    assert.deepEqual([...files.keys()],['Vocals','Guitar'])
    assert.deepEqual(Buffer.from(await files.get('Guitar').arrayBuffer()),wave())
    assert.deepEqual(Buffer.from(await files.get('Vocals').arrayBuffer()),wave(20,500))
    assert.equal(google.length,0)
    assert.equal(calls.length,2)
    assert.equal(calls[0].url,'https://api.mureka.cn/v1/song/stem')
    assert.equal(calls[0].headers.authorization,'Bearer '+mockToken)
    assert.equal(calls[0].redirect,'error')
    assert.deepEqual(JSON.parse(calls[0].body),{model:'audio-separation-2',url:'data:audio/mp3;base64,'+reference.data})
    assert.equal(calls[1].headers,undefined)
    assert.equal(calls[1].redirect,'error')
})

test('A signed version always stays with Lyria and an imported instrumental stem remains ordinary editable audio',async t=>{
    const {status,post,calls,google}=await setup(t,await zip(),'lyria-test')
    assert.equal(separationOptions(status,true).provider,'Lyria')
    assert.equal(separationOptions(status,true).parts.includes('Vocals'),false)
    assert.equal(separationOptions(status,false).provider,'Mureka')
    const initial=await post({prompt:'a song',history:'signed'},'song-gen')
    const parent=initial.headers.get('X-Flowtu-Version')
    assert.ok(parent)
    await initial.arrayBuffer()
    const separated=await post({provider:'Lyria',parent,history:'signed',instrument:'Vocals'})
    assert.equal(separated.status,200)
    await separated.arrayBuffer()
    assert.equal(google.length,2)
    assert.equal(google[1].contents[0].parts[0].thoughtSignature,'test-signature')
    assert.equal(calls.length,0)
    const separatedLocal=await post(job)
    const guitar=(await separatedLocal.formData()).get('Guitar')
    const audio={mimeType:guitar.type,data:Buffer.from(await guitar.arrayBuffer()).toString('base64')}
    const edit=await post({reference:audio,prompt:'a softer tone',history:'signed',instrument:'Guitar',start:2,duration:3},'replace')
    assert.equal(edit.status,200)
    assert.equal(google.length,3)
    assert.deepEqual(google[2].contents[0].parts[1].inlineData,audio)
    assert.equal(calls.length,2)
})

test('Stale provider, forwarded requests, malformed audio, mixed history and invalid parts fail before billing',async t=>{
    const {send,post,calls,google}=await setup(t,await zip(),'lyria-test')
    // The owner gateway rewrites origin and host, but never forwards custom headers.
    const proxy={'sec-fetch-site':'same-origin'}
    const status=await send('/api/flowtu/music/status',{headers:proxy}).then(r=>r.json())
    assert.equal(status.separation.provider,'Lyria')
    assert(!JSON.stringify(status).includes('Mureka'))
    assert.equal((await post(job,'separate',proxy)).status,409)
    assert.equal((await post(job,'generate',proxy)).status,409)
    for(const extra of [{provider:'Lyria'},{parent:'wrong'},{history:'signed'},{instrument:'Vocals'},
        {instruments:['Guitar','Guitar']},{instruments:['Song']},{instruments:[]},
        {reference:{...reference,data:'abc'}},{reference:null},{reference:{mimeType:'audio/wav',data:wave(1).toString('base64')}}]){
        assert.ok((await post({...job,...extra})).status>=400)
    }
    assert.equal((await post(job,'separate',{...localStemHeaders,'X-Forwarded-For':'127.0.0.1'})).status,403)
    assert.equal(calls.length+google.length,0)
    const stopped=new AbortController()
    stopped.abort()
    await assert.rejects(createMurekaSeparator(()=>mockToken,assert.fail).generate(job,stopped.signal),{name:'AbortError'})
    await assert.rejects(createMurekaSeparator(()=>'',assert.fail).generate(job),{status:503})
})

test('Blocked material, missing stems and invalid CDN results never retry or echo upstream data',async()=>{
    const cases=[
        [401,Response.json({error:mockToken},{status:401})],
        [429,Response.json({error:download},{status:429})],
        [422,Response.json({message:'copyright '+mockToken},{status:400})],
        [502,Response.json({zip_url:'https://cdn.mureka.cn.invalid/file'})],
        [502,Response.json({zip_url:download}),Buffer.from('corrupt')],
        [502,Response.json({zip_url:download}),await zip({'vocals.wav':wave(19)})],
        [422,Response.json({zip_url:download}),await zip({'bass.wav':wave()})]
    ]
    for(const [status,result,archive] of cases){
        let requests=0
        const provider=createMurekaSeparator(()=>mockToken,async()=>++requests===1?result:new Response(archive))
        await assert.rejects(provider.generate(job),err=>err.status===status&&!err.message.includes(mockToken)&&!err.message.includes(download))
        assert.equal(requests,archive?2:1)
    }
})

test('Timeline WAV is converted on the Mac. M4A is submitted directly without another encode',{skip:process.platform!=='darwin'},async t=>{
    const {send,calls}=await setup(t,await zip())
    const signal=new AbortController().signal
    const wav={mimeType:'audio/wav',data:wave().toString('base64')}
    await requestMurekaStems(wav,['Guitar'],signal,localSubmit(send))
    const url=JSON.parse(calls[0].body).url
    assert(url.startsWith('data:audio/m4a;base64,'))
    const m4a={mimeType:'audio/mp4',data:url.split(',')[1]}
    await requestMurekaStems(m4a,['Guitar'],signal,localSubmit(send))
    assert.equal(JSON.parse(calls[2].body).url,url)
})

for(const [part,status] of [['Guitar',200],['Flute',422]]){
    test('Local stem progress is private, read-only and removed after HTTP '+status,{timeout:5000},async t=>{
        const archive=await zip()
        const submitted=Promise.withResolvers(),release=Promise.withResolvers()
        const downloading=Promise.withResolvers()
        let submits=0,downloads=0
        const provider=createMurekaSeparator(()=>mockToken,async(_url,options)=>{
            if(options.method==='POST'){
                submits++
                submitted.resolve()
                await release.promise
                return Response.json({zip_url:download})
            }
            downloads++
            const stream=new ReadableStream({start(controller){
                controller.enqueue(archive.subarray(0,1024))
                downloading.resolve(controller)
            }})
            return new Response(stream,{headers:{'content-length':String(archive.length)}})
        })
        const middleware=musicMiddleware(createLyriaProvider(()=>'',assert.fail),{},provider)
        const server=createServer((req,res)=>{
            req.flowtuSessionId=req.headers['x-test-session']??'owner'
            void middleware(req,res,()=>res.end())
        })
        await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
        t.after(()=>{server.closeAllConnections();server.close()})
        const origin='http://127.0.0.1:'+server.address().port
        const endpoint=origin+'/api/flowtu/music/'
        const id='91bc7fe8-2cbe-41cb-b985-c73b328ff0da'
        const headers={origin,...localStemHeaders,'X-FlowTU-Stem-Id':id}
        const progress=async(overrides={},status=200)=>{
            const res=await fetch(endpoint+'stem-progress',{headers:{...headers,...overrides}})
            assert.equal(res.status,status)
            assert.equal(res.headers.get('cache-control'),'no-store')
            const text=await res.text()
            for(const secret of [mockToken,download,id,reference.data.slice(0,80)])assert.ok(!text.includes(secret))
            return JSON.parse(text)
        }
        assert.deepEqual(await progress(),{phase:'idle'})
        const result=fetch(endpoint+'separate',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
            body:JSON.stringify({...job,instruments:[part]})})
        await submitted.promise
        try{
            assert.deepEqual(await progress(),{phase:'separate'})
            assert.deepEqual(await progress({'x-test-session':'guest'}),{phase:'idle'})
            assert.deepEqual(await progress({'X-FlowTU-Stem-Id':id.replace(/^9/,'a')}),{phase:'idle'})
            await progress({'X-FlowTU-Stem-Id':'invalid'},404)
            await progress({'X-FlowTU-Local-Stems':'0'},404)
            await progress({origin:'https://example.invalid'},403)
            await progress({'X-Forwarded-For':'192.0.2.1'},403)
        }finally{release.resolve()}
        const controller=await downloading.promise
        try{
            assert.deepEqual(await progress(),{phase:'download',attempt:0,bytes:1024,total:archive.length})
        }finally{
            controller.enqueue(archive.subarray(1024))
            controller.close()
        }
        const response=await result
        assert.equal(response.status,status)
        await response.arrayBuffer()
        assert.deepEqual(await progress(),{phase:'idle'})
        assert.deepEqual([submits,downloads],[1,1])
    })
}
