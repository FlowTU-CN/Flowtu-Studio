import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {requestForMusic} from '../server/music-provider.mjs'
import {createMurekaMusic} from '../server/mureka-music.mjs'
import {cloudCapabilities,runCloudTool} from '../src/flowtu/producer-cloud.mjs'

const bytes=readFileSync(new URL('../public/flowtu-simple/drums.mp3',import.meta.url))
const reference=new Blob([bytes],{type:'audio/mpeg'})
const output=()=>new Response(reference)
const project={bpm:100,key:'Em',duration:9.6,guide:'4/4. Em7 D Am7 B7',tracks:['Drums','Bass','not a track type']}
const clip={...project,reference,referenceDuration:20.04,instrumentalReference:true}
function recorder(reply=output){
    const calls=[]
    const send=async(path,init)=>{
        assert.equal(init.redirect,'error')
        assert.equal(init.credentials,'same-origin')
        assert.equal(init.mode,'same-origin')
        assert.equal(init.method,'POST')
        assert.ok(!init.headers.Authorization&&!init.headers.authorization)
        const body=JSON.parse(init.body)
        calls.push({path,body,headers:init.headers})
        return reply(body,init)
    }
    return {send,calls}
}

test('Producer sends only the chosen bytes and score to a Lyria isolated layer',async()=>{
    const {send,calls}=recorder()
    const response=await runCloudTool({provider:'lyria',action:'layer',instrument:'Strings',prompt:'short bow strokes',
        token:'ignore',reference:'ignore',url:'ignore',history:'cloud'},{...clip,send})
    assert.equal(calls.length,1)
    const {path,body}=calls[0]
    assert.equal(path,'/api/flowtu/music/stem')
    assert.equal(body.provider,'Lyria')
    assert.equal(body.history,'off')
    assert.deepEqual(body.tracks,['Drums','Bass'])
    assert.equal(body.token,undefined)
    assert.equal(body.url,undefined)
    const request=requestForMusic(body)
    assert.equal(request.store,false)
    assert.equal(request.input[1].data,bytes.toString('base64'))
    assert.match(request.input[0].text,/Add one complementary Strings/)
    assert.match(request.input[0].text,/return the combined mix/i)
    assert.doesNotMatch(request.input[0].text,/silence all original|fresh isolated/i)
    assert.match(request.input[0].text,/100 BPM in Em/)
    assert.match(request.input[0].text,/Em7 D Am7 B7/)
    assert.equal(response.file.size,bytes.length)
    assert.equal(response.offset,0)
})

test('Short Lyria layers and overlays use selection time rather than padded audio or model-chosen bounds',async()=>{
    const {send,calls}=recorder()
    for(const action of ['layer','add-part']){
        const response=await runCloudTool({provider:'lyria',action,instrument:'Guitar',prompt:'muted upstrokes',
            layerRange:{offset:1,length:2}}, {...clip,referenceDuration:4,duration:2.5,send})
        const {path,body}=calls.at(-1)
        assert.equal(path,'/api/flowtu/music/'+(action==='layer'?'stem':'add-part'))
        assert.deepEqual(body.layerRange,{offset:0,length:2.5})
        assert.equal(body.history,'off')
        assert.equal(response.offset,0)
        const prompt=requestForMusic({...body,sourceDuration:4}).input[0].text
        assert.match(prompt,/^Keep the original 4-second performance[^\n]*\(4 seconds\)/)
        assert.match(prompt,/0:00\.00 to 0:02\.50/)
        assert.match(prompt,/silent outside that interval/i)
        assert.match(prompt,/return the combined mix/i)
    }
    assert.equal(calls.length,2)
})

test('Producer uses only the local Lyria handle, never model supplied versions or a duplicate audio upload',async()=>{
    const branch={version:'local',history:'signed',duration:19.2,cutAt:4.8}
    const {send,calls}=recorder(()=>new Response(reference,{headers:{'X-Flowtu-Version':'returned'}}))
    const tool={provider:'lyria',action:'layer',instrument:'Vocals',prompt:'Soft vocal',parent:'fake',history:'cloud'}
    const song=await runCloudTool({...tool,action:'song'},{...project,send})
    assert.equal(song.version,'returned')
    assert.equal(calls[0].body.history,'signed')
    assert.equal(calls[0].body.parent,undefined)
    const result=await runCloudTool(tool,{...project,branch,send})
    assert.equal(result.offset,4.8)
    assert.equal(calls[1].body.parent,branch.version)
    assert.deepEqual(calls[1].body.layerRange,{offset:4.8,length:9.6})
    const extraction=await runCloudTool({...tool,action:'separate'},{...project,branch,send})
    assert.equal(extraction.offset,4.8)
    assert.equal(calls[2].body.parent,branch.version)
    assert.equal(calls[2].body.instrumentalReference,undefined)
    assert.ok(calls.every(c=>!c.body.reference&&c.body.history==='signed'))
    await assert.rejects(runCloudTool(tool,{...clip,branch,send}))
    await assert.rejects(runCloudTool(tool,{...project,branch:{...branch,cutAt:10},send}))
    await assert.rejects(runCloudTool({...tool,provider:'mureka'},{...project,branch,send}))
    assert.equal(calls.length,3)
})

test('Lyria local repaint and extension offsets are relative to their reference window',async()=>{
    const {send,calls}=recorder()
    for(const action of ['replace','extend']){
        const next=await runCloudTool({provider:'lyria',action,prompt:'warm guitar'},{...clip,editStart:2.4,send})
        assert.equal(next.offset,action==='extend'?20.04:2.4)
        const {body}=calls.at(-1)
        const data=requestForMusic({...body,sourceDuration:clip.referenceDuration})
        assert.match(data.input[0].text,action==='replace'?/0:02.40 to 0:12.00/:/0:20.04/)
    }
    assert.equal(calls.length,2)
})
test('Lyria single-stem separation takes the native route even if Mureka is available',async()=>{
    const {send,calls}=recorder()
    const result=await runCloudTool({provider:'lyria',action:'separate',instrument:'Keys'},{...clip,send})
    assert.equal(calls.length,1)
    assert.equal(calls[0].body.instrumentalReference,true)
    assert.equal(calls[0].path,'/api/flowtu/music/separate')
    assert.equal(result.stems.get('Keys'),result.file)
    assert.match(requestForMusic({...calls[0].body,kind:'separate'}).input[0].text,/Isolate only the keyboard instruments/)
})

test('Mureka layer uses the selected recording once, through the actual adapter with a simulated API',async()=>{
    const requests=[]
    const provider=createMurekaMusic(()=>'test',async(url,init)=>{
        url=String(url)
        requests.push(url)
        if(url.endsWith('/files/upload')){
            assert.equal(init.body.get('purpose'),'audio')
            assert.deepEqual(Buffer.from(await init.body.get('file').arrayBuffer()),bytes)
            return Response.json({id:'selected'})
        }
        if(url.endsWith('/track/generate')){
            const data=JSON.parse(init.body)
            assert.equal(data.upload_audio_id,'selected')
            assert.equal(data.generate_type,'Keyboard')
            assert.match(data.prompt,/Em7 D Am7 B7/)
            return Response.json({id:'result',status:'succeeded',choices:[{url:'https://cdn.mureka.cn/test.mp3'}]})
        }
        assert.equal(url,'https://cdn.mureka.cn/test.mp3')
        return output()
    })
    const {send,calls}=recorder(async(body,init)=>{
        const result=await provider.generate(body,init.signal)
        return new Response(result.bytes,{headers:{'content-type':result.mime}})
    })
    const version=await runCloudTool({provider:'mureka',action:'layer',instrument:'Keys',prompt:'sparse piano'},
        {...clip,send,instrumentalReference:false})
    assert.equal(version.file.size,bytes.length)
    assert.equal(requests.length,3)
    assert.equal(calls.length,1)
    assert.equal(calls[0].path,'/api/flowtu/music/generate')
    assert.equal(calls[0].headers['X-FlowTU-Local-Stems'],'1')
})

test('Mureka separation checks for the protected lead and respects requested order',async()=>{
    const tool={provider:'mureka',action:'separate',instruments:['Vocals','Bass']}
    const packageWith=names=>{
        const form=new FormData()
        for(const name of names)form.append(name,new Blob([name],{type:'audio/wav'}),name+'.wav')
        return new Response(form)
    }
    const {send,calls}=recorder(()=>packageWith(['Bass','Vocals']))
    const result=await runCloudTool(tool,{...clip,send})
    assert.equal(await result.file.text(),'Vocals')
    assert.equal(await result.stems.get('Bass').text(),'Bass')
    assert.equal(calls.length,1)
    assert.equal(calls[0].path,'/api/flowtu/music/separate')
    assert.equal(calls[0].body.provider,'Mureka')
    assert.deepEqual(calls[0].body.instruments,['Vocals','Bass'])
    for(const names of [['Bass'],['Vocals','Vocals'],['Bass','Drums']]){
        const missing=recorder(()=>packageWith(names))
        await assert.rejects(runCloudTool(tool,{...clip,send:missing.send}))
        assert.equal(missing.calls.length,1)
    }
})

test('Mureka distinguishes arrangement, lyric rewrite, melody and tail',async()=>{
    const {send,calls}=recorder()
    for(const [action,kind] of [['replace','replace'],['extend','extend'],['melody','melody'],['remix','arrange']]){
        const v=await runCloudTool({provider:'mureka',action,prompt:'midnight',lyrics:'lights on the river'},
            {...clip,send,editStart:2.4})
        const {body}=calls.at(-1)
        assert.equal(body.kind,kind)
        assert.equal(body.lyrics,'lights on the river')
        if(action==='replace'){
            assert.equal(body.start,2.4)
            assert.equal(body.end,12)
        }
        assert.equal(v.offset,action==='replace'?2.4:action==='extend'?clip.referenceDuration:0)
    }
    const extension={provider:'mureka',action:'extend',prompt:'night ferry'}
    await assert.rejects(runCloudTool(extension,{...clip,send}),/计费/)
    assert.equal(calls.length,4)
    await runCloudTool(extension,{...clip,send,allowAutoLyrics:true})
    assert.equal(calls[4].body.prompt,'night ferry')
})

test('Suno uses only the score, never downloads with additional credit automatically',async()=>{
    const tool={provider:'suno',action:'layer',instrument:'Drums',prompt:'toms',mode:'oauth',allowDownloadCredit:true}
    const {send,calls}=recorder(()=>Response.json({ticket:'consume-credit'},{status:202}))
    await assert.rejects(runCloudTool(tool,{...clip,send}),/登录 Suno/)
    assert.equal(calls.length,0)
    await assert.rejects(runCloudTool(tool,{...clip,send,sunoMode:'key'}),/下载额度/)
    assert.equal(calls.length,1)
    assert.equal(calls[0].path,'/api/flowtu/suno/generate')
    const payload=calls[0].body
    assert.equal(payload.mode,'key')
    assert.equal(payload.instrumental,true)
    assert.match(payload.prompt,/Drums/)
    assert.match(payload.prompt,/Em7 D Am7 B7/)
    assert.ok(!('reference' in payload)&&!('ticket' in payload)&&!('allowDownloadCredit' in payload))
})

test('An invalid task, ambiguous source or a canceled request never spends a generation',async()=>{
    const {send,calls}=recorder()
    assert.ok(Object.isFrozen(cloudCapabilities.lyria))
    const base={provider:'lyria',action:'replace',prompt:'new lead'}
    for(const [overrides,options] of [
        [{provider:'constructor'},{}],[{action:'../../remove'},{}],[{action:'toString'},{}],
        [{},{editStart:11}],[{},{instrumentalReference:false}],[{},{reference:undefined}],
        [{},{referenceDuration:2}],[{},{duration:Infinity}],[{},{signal:AbortSignal.abort()}],
        [{action:'separate',instruments:['Bass','Guitar']},{}],[{action:'separate',instrument:'Vocals'},{}],
        [{provider:'mureka',action:'melody'},{referenceDuration:61}],
        [{provider:'mureka',action:'replace'},{}],[{provider:'mureka',action:'inspire'},{}],
        [{provider:'suno',action:'remix'},{sunoMode:'oauth'}],
        [{action:'extend'},{referenceDuration:300}],[{},{reference:new Blob(['x'])}]
    ])await assert.rejects(runCloudTool({...base,...overrides},{...clip,send,...options}))
    assert.equal(calls.length,0)
})

test('Errors, refusals and malformed downloads cannot trigger a second payment or cross-provider retry',async()=>{
    for(const reply of [()=>Response.json({error:'本次拒绝'},{status:422}),()=>new Response('HTML'),
        ()=>new Response(null,{headers:{'content-type':'audio/mpeg'}}),()=>{throw Error('timeout')}]){
        const {send,calls}=recorder(reply)
        await assert.rejects(runCloudTool({provider:'lyria',action:'layer',instrument:'Drums'},{...project,send}))
        assert.equal(calls.length,1)
        assert.equal(calls[0].path,'/api/flowtu/music/stem')
    }
})
