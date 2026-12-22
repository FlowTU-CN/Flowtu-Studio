import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {musicMiddleware} from '../server/music-provider.mjs'
import {createMurekaMusic,createMurekaSeparator} from '../server/mureka.mjs'

const fixture=name=>readFileSync(new URL('../public/flowtu-simple/'+name+'.mp3',import.meta.url))
const mp3=fixture('drums')
const reference={mimeType:'audio/mpeg',data:mp3.toString('base64')}
const longRef={...reference,data:fixture('night-glock').toString('base64')}
const draft={provider:'Mureka',kind:'melody',reference,prompt:'海风吹进来'}
const clip='https://cdn.mureka.cn/sounds/demo.mp3?temporary=private'
const lossless='https://media.cdn.mureka.cn/one.wav'
const success={id:'task_1',status:'succeeded',choices:[{url:clip,wav_url:lossless}]}
const respond=obj=>Response.json(obj)
function wave(seconds=5){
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
    for(let i=44;i<bytes.length;i+=2)bytes.writeInt16LE(Math.round(Math.sin(i*.1)*3000),i)
    return bytes
}

function adapter(){
    const calls=[]
    const generate=createMurekaMusic(()=>'test-token',async(url,init)=>{
        const {host,pathname}=new URL(url)
        assert.equal(init.redirect,'error')
        if(host!=='api.mureka.cn'){
            assert.equal(init.headers,undefined)
            assert.equal(init.method,'GET')
            calls.push({path:pathname})
            if(String(url)===lossless)return new Response(wave())
            assert.equal(String(url),clip)
            return new Response(mp3)
        }
        assert.equal(init.headers.authorization,'Bearer test-token')
        if(pathname==='/v1/files/upload'){
            const form=init.body
            assert.ok(form instanceof FormData)
            calls.push({path:pathname,purpose:form.get('purpose'),file:form.get('file')})
            return respond({id:'file_1'})
        }
        if(init.method==='GET'){
            calls.push({path:pathname})
            return respond(success)
        }
        calls.push({path:pathname,json:JSON.parse(init.body)})
        if(pathname==='/v1/lyrics/generate')return respond({lyrics:'[主歌]\n夜色轻盈'})
        return respond({id:'task_1',status:'preparing'})
    },0)
    return {calls,run:body=>generate.generate({provider:'Mureka',...body},new AbortController().signal)}
}

test('Mureka melody uploads the marked take and only uses the prompt for lyrics',async()=>{
    const {run,calls}=adapter()
    const result=await run({...draft,duration:9.6,sourceDuration:7,targetSeconds:120})
    assert.deepEqual(calls.map(c=>c.path),['/v1/files/upload','/v1/lyrics/generate','/v1/song/generate','/v1/song/query/task_1','/sounds/demo.mp3'])
    assert.equal(calls[0].purpose,'melody')
    assert.deepEqual(result.songInfo,{lyrics:'[主歌]\n夜色轻盈'})
    assert.equal(calls[0].file.name,'selection.mp3')
    assert.deepEqual(Buffer.from(await calls[0].file.arrayBuffer()),mp3)
    assert.deepEqual(calls[1].json,{prompt:draft.prompt})
    assert.deepEqual(calls[2].json,{model:'mureka-9.5',n:1,lyrics:'[主歌]\n夜色轻盈',melody_id:'file_1'})
    assert.equal(result.mime,'audio/mpeg')
    assert.deepEqual(result.bytes,mp3)
})
test('Mureka explicit lyrics suppress the extra lyrics call. WAV is requested by signed link only',async()=>{
    const {run,calls}=adapter()
    const result=await run({...draft,lyrics:'[Chorus]\nA sail around the sun',hifi:true})
    assert.equal(calls.length,4)
    assert.equal(calls[1].json.lyrics,'[Chorus]\nA sail around the sun')
    assert.equal(calls[1].json.prompt,undefined)
    assert.equal(result.mime,'audio/wav')
    assert.deepEqual(result.bytes,wave())
})
test('An audio selection becomes an M4A copy with the melody purpose on macOS',{skip:process.platform!=='darwin'},async()=>{
    const {run,calls}=adapter()
    await run({...draft,reference:{mimeType:'audio/wav',data:wave().toString('base64')}})
    assert.equal(calls[0].purpose,'melody')
    assert.equal(calls[0].file.name,'selection.m4a')
    assert.equal(Buffer.from(await calls[0].file.arrayBuffer()).toString('ascii',4,8),'ftyp')
})
test('Mureka song and instrumental generations request one result, and only explicit long-song targets set duration',async()=>{
    const {run,calls}=adapter()
    await run({kind:'song-gen',prompt:'jazz',duration:12})
    assert.equal(calls[0].path,'/v1/song/easy-generate')
    assert.deepEqual(calls[0].json,{prompt:'jazz',n:1,model:'mureka-9.5'})
    await run({kind:'song-gen',prompt:'soul',lyrics:'[Verse]\nWhere the river flows',targetSeconds:215})
    assert.equal(calls[3].path,'/v1/song/generate')
    assert.equal(calls[3].json.duration,215)
    await run({kind:'song-gen',instrumental:true,prompt:'jazz',targetSeconds:120})
    assert.equal(calls[6].path,'/v1/instrumental/generate')
    assert.deepEqual(calls[6].json,{prompt:'jazz',n:1,model:'mureka-9.5',duration:120})
    assert.equal(calls[7].path,'/v1/instrumental/query/task_1')
})
test('Mureka style control sends a reference with the relevant purpose, never a conflicting instrumental prompt',async()=>{
    const {run,calls}=adapter()
    const idea={kind:'inspire',reference:longRef,prompt:'warm keys'}
    await run({...idea,instrumental:true})
    assert.equal(calls[0].purpose,'instrumental')
    assert.equal(calls[1].path,'/v1/instrumental/generate')
    assert.deepEqual(calls[1].json,{model:'mureka-9.5',n:1,instrumental_id:'file_1'})
    assert.equal(calls[2].path,'/v1/instrumental/query/task_1')
    await run({...idea,lyrics:'天光微亮'})
    assert.equal(calls[4].purpose,'reference')
    assert.deepEqual(calls[5].json,{model:'mureka-9.5',n:1,reference_id:'file_1',lyrics:'天光微亮'})
    await run(idea)
    assert.equal(calls[9].path,'/v1/song/easy-generate')
    assert.equal(calls[9].json.reference_id,'file_1')
})
test('Mureka extension works in milliseconds from the selected ending, without assuming a global clock or stale sourceDuration',async()=>{
    const {run,calls}=adapter()
    const song={kind:'extend',reference,lyrics:'回到岸边',sourceDuration:10}
    await run(song)
    assert.equal(calls[0].purpose,'audio')
    assert.equal(calls[1].path,'/v1/song/extend')
    assert.deepEqual(calls[1].json,{model:'mureka-8',lyrics:song.lyrics,extend_at:20040,extend_type:'tail',upload_audio_id:'file_1'})
    await run({...song,end:16.315})
    assert.equal(calls[5].json.extend_at,16315)
    await run({...song,lyrics:'',prompt:'第二段主歌'})
    assert.equal(calls[9].path,'/v1/lyrics/generate')
    assert.equal(calls[10].json.lyrics,'[主歌]\n夜色轻盈')
})
test('Mureka generation separates track creation, lyric region editing and remix with their own schemas',async()=>{
    const {run,calls}=adapter()
    await run({kind:'stem',reference,instrument:'Keys',prompt:'warm EP',start:3.75,end:11.2})
    assert.equal(calls[0].purpose,'audio')
    assert.equal(calls[1].path,'/v1/track/generate')
    assert.deepEqual(calls[1].json,{generate_type:'Keyboard',prompt:'warm EP',generate_start:3750,generate_end:11200,upload_audio_id:'file_1'})
    await run({kind:'replace',reference,start:3.125,end:6.125,lyrics:'别回头',prompt:'unused'})
    assert.equal(calls[4].purpose,'audio')
    assert.equal(calls[5].path,'/v1/song/region-edit')
    assert.deepEqual(calls[5].json,{upload_audio_id:'file_1',edit_start:3125,edit_end:6125,lyrics:'别回头'})
    await run({kind:'arrange',reference,prompt:'retro'})
    assert.equal(calls[8].purpose,'remix')
    assert.equal(calls[9].path,'/v1/song/remix')
    assert.deepEqual(calls[9].json,{upload_audio_id:'file_1',model:'mureka-9.5',n:1,prompt:'retro'})
    await run({kind:'stem',instrument:'Guitar',prompt:'picking'})
    assert.deepEqual(calls[12].json,{generate_type:'Guitar',prompt:'picking'})
})
test('Invalid inputs, stale Lyria requests and invalid selections fail before any upload or billing',async()=>{
    const {run,calls}=adapter()
    for(const body of [
        {kind:'song-gen',reference},{kind:'melody'},{...draft,history:'signed'},{...draft,parent:'x'},
        {...draft,provider:'Lyria'},{...draft,thoughtSignature:'secret'},{kind:'remove',reference},
        {kind:'inspire',reference},{kind:'stem',instrument:'Other',prompt:'vibes'},
        {kind:'replace',reference,lyrics:'海',start:5,end:7.99},{kind:'replace',reference,start:5,end:8},
        {kind:'replace',reference,lyrics:'海',start:3,end:50},{kind:'extend',reference,end:-1},
        {kind:'song-gen',instrumental:true,prompt:'jazz',targetSeconds:15},
        {kind:'song-gen',lyrics:'a'.repeat(5001)},{kind:'song-gen',prompt:'b'.repeat(2001)},
        {kind:'melody',reference:{mimeType:'audio/mpeg',data:'bad'}},
    ])await assert.rejects(()=>run(body),{status:400})
    assert.equal(calls.length,0)
})
test('Mureka generation and separation resolve session credentials without looking up a local key on public requests',async()=>{
    for(const make of [createMurekaMusic,createMurekaSeparator]){
        const keys=[]
        const service=make(()=>{throw Error('owner key must not be accessed')},async(_,init)=>{
            keys.push(init.headers.authorization)
            return new Response(null,{status:401})
        })
        const body=make===createMurekaMusic?draft:{kind:'separate',provider:'Mureka',instruments:['Guitar'],reference}
        const session={sessionOnly:true}
        const send=ctx=>service.generate(body,new AbortController().signal,undefined,ctx)
        assert.equal(service.configured(session),false)
        await assert.rejects(()=>send(session),{status:503})
        await assert.rejects(()=>send({...session,secret:'personal-token'}),{status:401})
        assert.deepEqual(keys,['Bearer personal-token'])
    }
})
test('Refusals, invalid URLs, unexpected IDs, corrupt audio and network failures never retry paid requests or leak upstream text',async()=>{
    for(const result of [
        ()=>new Response('private message',{status:451}),
        ()=>{throw Error('private message')},
        ()=>respond({status:'failed',failed_reason:'copyright private message'}),
        ()=>respond({status:'queued',id:'../private'}),
        ()=>respond({...success,choices:[{url:'https://localhost/private'}]}),
        ()=>respond({...success,choices:[{url:'https://cdn.mureka.cn.private.test/'}]}),
        ({method})=>method==='POST'?respond(success):new Response('private message')
    ]){
        const calls=[]
        const service=createMurekaMusic(()=>'private',async(_,init)=>{calls.push(init.method);return result(init)},0)
        await assert.rejects(()=>service.generate({kind:'song-gen',provider:'Mureka',prompt:'test'},new AbortController().signal),
            err=>[422,502].includes(err.status)&&!err.message.includes('private'))
        assert.equal(calls.filter(x=>x==='POST').length,1)
    }
})
test('Cancelling while a Mureka job is reviewing stops local polling and does not create another job',async()=>{
    let count=0
    const controller=new AbortController()
    const service=createMurekaMusic(()=>'private',async()=>{count++;return respond({status:'reviewing',id:'1'})},0)
    await assert.rejects(()=>service.generate({kind:'song-gen',provider:'Mureka',prompt:'test'},controller.signal,({phase})=>{
        if(phase==='reviewing')controller.abort()
    }),{name:'AbortError'})
    assert.equal(count,1)
})

// Exercise the actual HTTP middleware. This server has no real credentials or
// external network access. The test switches sessions on the server side.
async function localStudio(t,owner='test-local'){
    const calls=[]
    const session={}
    const ownerKey=()=>{calls.push('owner-key');return owner}
    const primary={
        name:'Lyria',capabilities:['song-gen'],configured:()=>true,
        generate:async(_body,_signal,ctx)=>{calls.push('lyria '+ctx.secret);return {mime:'audio/mpeg',bytes:mp3}}
    }
    const stems=createMurekaSeparator(ownerKey,async()=>{calls.push('separate');return new Response(null,{status:401})})
    const music=createMurekaMusic(ownerKey,async(url,init)=>{
        const {host,pathname}=new URL(url)
        if(host==='cdn.mureka.cn'){
            calls.push('download '+(init.headers?.authorization??'none'))
            return new Response(mp3)
        }
        calls.push(init.method+' '+pathname+' '+init.headers.authorization)
        if(pathname==='/v1/files/upload')return respond({id:'file_1'})
        if(pathname==='/v1/song/generate')return respond({status:'queued',id:success.id})
        return respond(success)
    },0)
    const middleware=musicMiddleware(primary,{},stems,music)
    const server=createServer((req,res)=>{
        req.flowtuSessionId='same-session'
        req.flowtuKeys={lyria:'test-lyria',mureka:session.secret}
        void middleware(req,res,()=>res.end())
    })
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    t.after(()=>server.close())
    const origin='http://127.0.0.1:'+server.address().port
    const request=(body,route='generate',direct=false,headers={})=>fetch(origin+'/api/flowtu/music/'+route,{
        method:body?'POST':'GET',
        headers:{origin,'content-type':'application/json',...direct?{'X-FlowTU-Local-Stems':'1'}:{},...headers},
        body:body?JSON.stringify(body):undefined
    })
    return {request,calls,session}
}
test('Music HTTP route explicitly dispatches Mureka only via generate, resolves local authorization and returns raw audio',async t=>{
    const {request,calls}=await localStudio(t)
    const status=await (await request(null,'status',true)).json()
    assert.ok(status.mureka.configured)
    assert.ok(status.mureka.capabilities.includes('melody'))
    assert.equal(status.separation.provider,'Mureka')
    assert.equal(JSON.stringify(status).includes('test-local'),false)
    const res=await request({...draft,lyrics:'夜航'},'generate',true)
    assert.equal(res.status,200)
    assert.equal(res.headers.get('content-type'),'audio/mpeg')
    assert.equal(res.headers.get('x-flowtu-version'),null)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),mp3)
    assert.deepEqual(calls.filter(c=>c!=='owner-key'),[
        'POST /v1/files/upload Bearer test-local','POST /v1/song/generate Bearer test-local',
        'GET /v1/song/query/task_1 Bearer test-local','download none'
    ])
})
test('HTTP visitor without the loopback marker cannot probe or use a saved key, even with a supplied body secret',async t=>{
    const {request,calls}=await localStudio(t)
    const status=await (await request(null,'status')).json()
    assert.equal(status.mureka,undefined)
    assert.notEqual(status.separation.provider,'Mureka')
    assert.equal((await request({...draft,secret:'test-local'})).status,409)
    assert.equal((await request({kind:'separate',provider:'Mureka',instruments:['Guitar'],reference},'separate')).status,409)
    assert.equal((await request(draft,'generate',true,{'X-Forwarded-For':'127.0.0.1'})).status,403)
    assert.equal((await request(draft,'generate',true,{origin:'https://example.org'})).status,403)
    assert.deepEqual(calls,[])
})
test('HTTP Mureka requests with no local key never fall back to Lyria or the separator',async t=>{
    const {request,calls}=await localStudio(t,'')
    const status=await (await request(null,'status',true)).json()
    assert.equal(status.mureka.configured,false)
    assert.equal((await request(draft,'generate',true)).status,409)
    assert.equal((await request({provider:'Mureka',kind:'song-gen',prompt:'jazz'},'generate',true)).status,409)
    assert.deepEqual(calls.filter(c=>c!=='owner-key'),[])
})
test('HTTP session key takes priority both with and without local marker. Other routes do not inherit music credentials',async t=>{
    const {request,calls,session}=await localStudio(t)
    session.secret='test-guest'
    const song={provider:'Mureka',kind:'song-gen',prompt:'jazz'}
    for(const direct of [false,true]){
        const status=await (await request(null,'status',direct)).json()
        assert.ok(status.mureka.configured)
        assert.equal(status.separation.provider,'Mureka')
        const res=await request(song,'generate',direct)
        assert.equal(res.status,200)
        await res.arrayBuffer()
        assert.equal((await request({...song,parent:'signed'},'generate',direct)).status,400)
        assert.equal((await request(song,'song-gen',direct)).status,409)
        assert.equal((await request({...song,provider:'Suno'},'generate',direct)).status,400)
        assert.equal((await request({...song,kind:'swap'},'generate',direct)).status,501)
        assert.equal((await request({...song,provider:'Lyria'},'song-gen',direct)).status,200)
    }
    const expected=['POST /v1/song/easy-generate Bearer test-guest','download none','lyria test-lyria']
    assert.deepEqual(calls,[...expected,...expected])
})
