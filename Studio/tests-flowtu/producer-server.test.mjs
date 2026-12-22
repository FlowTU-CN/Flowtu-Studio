import test from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'
import {studioAgentMiddleware} from '../server/studio-agent.mjs'
import {parseProducer,validateProducer,produce,interpret} from '../server/studio-producer.mjs'
import {listeningCopy,wavBytes} from '../src/flowtu/producer-audio.mjs'

// No sockets or user configuration. Exercise the actual middleware with a
// chunked request stream, fixture credentials and an injected upstream.
const token='fixture-transport-only'
const config={FLOWTU_GPT_KEY:token,FLOWTU_GPT_MODEL:'test-planner',FLOWTU_AUDIO_MODEL:'test-listener'}
const mime='application/vnd.flowtu.producer+json'
const host='127.0.0.1:4189'
const intent={phase:'intent',request:'先听一下选区副歌，给点建议',context:'Em · 100 BPM',history:'',hasSelection:true}
const route={kind:'listen',scope:'focus',protectVoice:true,cloud:false,provider:'auto',task:'none',purpose:'回听副歌'}
const lane={id:1,role:'Guitar',audible:true,editable:true,protected:false,selected:true}
const channels=[lane,{...lane,id:2,role:'Voice',selected:false,protected:true},
    {...lane,id:3,selected:false,audible:false},{...lane,id:4,selected:false,editable:false}]
const pulse=Float32Array.from({length:12000},(_,i)=>Math.sin(i/15)*.25)
const clip=listeningCopy([['Selected lane',[pulse,pulse],1]])
const body={phase:'plan',request:'选区增加吉他律动，保护人声',beats:16,context:'B7 · Em / 4/4 at 100 BPM',history:'',
    channels,available:['lyria.layer'],...clip}
const pan={track:1,control:'pan',value:-.2}
const cloud={tool:'lyria.layer',instrument:'Guitar',prompt:'Isolated guitar, no voice',gainDb:-12}
const midi={tone:'keys',gainDb:-12,notes:[{beat:15,length:1,pitch:67,velocity:.7}]}
const answer={action:'answer',message:'保留人声，吉他可稍前移。',steps:[],cloud:null,midi:null}
const plan={...answer,action:'apply',message:'建议加强吉他节奏。',steps:[pan]}
const heard='The guitar attack is soft.'
const listen=(content=heard)=>Response.json({choices:[{message:{content}}]})
const decision=(output,status='completed')=>Response.json({status,output:[{type:'message',
    content:[{type:'output_text',text:typeof output==='string'?output:JSON.stringify(output)}]}]})
const bad=status=>error=>error?.producer===true&&error.status===status

function fixture(upstream,env=config){
    const calls=[]
    const middleware=studioAgentMiddleware(env,async(url,options)=>{
        calls.push({url,body:JSON.parse(options.body),redirect:options.redirect,method:options.method,
            authorized:options.headers?.authorization==='Bearer '+token})
        return upstream(calls.length,options.signal)
    })
    async function send(payload,headers={},options={}){
        const bytes=Buffer.from(typeof payload==='string'?payload:JSON.stringify(payload))
        const req=Object.assign(Readable.from([bytes.subarray(0,21),bytes.subarray(21)]),{
            method:'POST',url:'/api/flowtu/agent',headers:{host,origin:'http://'+host,'content-type':mime,...headers},
            complete:true,...options
        })
        const responseHeaders={}
        const res=Object.assign(new EventEmitter(),{
            setHeader(name,value){responseHeaders[name.toLowerCase()]=value},
            writeHead(status){this.status=status},
            end(text){this.body=JSON.parse(text);this.writableEnded=true}
        })
        await middleware(req,res,()=>assert.fail('Expected Studio route'))
        assert.equal(responseHeaders['cache-control'],'no-store')
        assert.equal(responseHeaders['cross-origin-resource-policy'],'same-origin')
        assert.ok(!JSON.stringify(res.body).includes(token))
        return {status:res.status,data:res.body}
    }
    return {send,calls}
}

test('Intent is one text-only strict decision. No recording, URL or account fields are forwarded',async()=>{
    const {send,calls}=fixture(()=>decision(route))
    const result=await send({...intent,audio:clip.audio,provider:'flowtu',secret:'ignored',url:'ignored'})
    assert.deepEqual(result,{status:200,data:route})
    assert.equal(calls.length,1)
    const c=calls[0]
    assert.equal(c.url,'https://api.openai.com/v1/responses')
    assert.equal(c.body.store,false)
    assert.equal(c.body.text.format.strict,true)
    assert.equal(c.body.text.format.schema.additionalProperties,false)
    assert.deepEqual(JSON.parse(c.body.input),intent)
    for(const malformed of [{...route,command:'unknown'},{...route,kind:'delete'},null]){
        await assert.rejects(interpret(intent,token,{send:async()=>decision(malformed)}),bad(422))
    }
})

test('Intent exposes distinct tasks for a new track, a combined mix and extracting an existing part',async()=>{
    for(const [task,request] of [['stem','新增一条吉他独奏轨'],['add-part','保留原曲叠加吉他，返回混音'],['separate','提取已有的吉他']]){
        const selected={...route,kind:'workbench',task,cloud:true,provider:'lyria',purpose:request}
        const {send,calls}=fixture(()=>decision(selected))
        assert.deepEqual(await send({...intent,request}),{status:200,data:selected})
        const {instructions,text}=calls[0].body
        assert.ok(text.format.schema.properties.task.enum.includes(task))
        assert.ok(instructions.includes('workbench/'+task))
    }
})

test('One WAV reaches the listener. The planner receives listening notes and score, never WAV data or browser credentials',async()=>{
    const {send,calls}=fixture(i=>i===1?listen():decision({...plan,midi,cloud}))
    const {status,data}=await send({...body,provider:'deepseek',model:'ignored',path:'ignored',
        channels:[{...lane,url:'ignored'},...channels.slice(1)]})
    assert.equal(status,200)
    assert.deepEqual(data,{...plan,midi,cloud,heard,listener:config.FLOWTU_AUDIO_MODEL,planner:config.FLOWTU_GPT_MODEL})
    assert.equal(calls.length,2)
    const [a,b]=calls
    assert.match(b.body.instructions,/Studio handles the output format and isolation/)
    assert.equal(a.url,'https://api.openai.com/v1/chat/completions')
    assert.equal(b.url,'https://api.openai.com/v1/responses')
    for(const c of calls){
        assert.equal(c.authorized,true)
        assert.equal(c.redirect,'error')
        assert.equal(c.method,'POST')
        assert.equal(c.body.store,false)
        assert.ok(!JSON.stringify(c.body).includes(token))
        assert.ok(!JSON.stringify(c.body).includes('ignored'))
    }
    assert.equal(a.body.model,config.FLOWTU_AUDIO_MODEL)
    assert.deepEqual(a.body.modalities,['text'])
    const parts=a.body.messages.at(-1).content
    assert.equal(parts.filter(p=>p.type==='input_audio').length,1)
    assert.deepEqual(parts.find(p=>p.type==='input_audio').input_audio,{data:clip.audio,format:'wav'})
    const bytes=Buffer.from(clip.audio,'base64')
    assert.equal(bytes.readUInt32LE(24),24000)
    assert.equal(bytes.readUInt16LE(22),1)
    assert.equal(bytes.readUInt32LE(40),12000)
    assert.equal(b.body.model,config.FLOWTU_GPT_MODEL)
    assert.equal(b.body.text.format.strict,true)
    assert.equal(b.body.text.format.schema.additionalProperties,false)
    assert.ok(!JSON.stringify(b.body).includes(clip.audio))
    const {audio,...summary}=body
    assert.deepEqual(JSON.parse(b.body.input),{goal:'production',...summary,heard})
})

test('Read-only listening cannot issue channel changes, new MIDI, paid generation or disguised edits',async()=>{
    const d=parseProducer({...body,goal:'listen'})
    assert.deepEqual(validateProducer(d,answer),answer)
    for(const invalid of [plan,{...answer,midi},{...answer,cloud},{...answer,steps:[pan]},{...answer,command:'unknown'}]){
        assert.throws(()=>validateProducer(d,invalid),bad(422))
    }
    const {send,calls}=fixture(i=>i===1?listen():decision({...plan,cloud}))
    assert.equal((await send(d)).status,422)
    assert.equal(calls.length,2)
})

test('Only audible editable lanes and allowed effect ranges can be targeted, including in review',()=>{
    const d=parseProducer(body)
    const review={...d,phase:'review'}
    const steps=[pan,{track:0,control:'gainDb',value:-2},{track:1,control:'compress',value:.5}]
    assert.deepEqual(validateProducer(d,{...plan,steps}).steps,steps)
    for(const illegal of [
        ...[2,3,4,5,127,128].map(track=>[{...pan,track}]),
        [pan,pan],[{...pan,value:1.1}],[{...pan,track:0}],[{...pan,control:'mute',value:.5}],
        [{...pan,control:'gainDb',value:-19}],[{...pan,control:'width',value:3}],
        [{...pan,control:'highpassHz',value:501}],[{...pan,control:'plugin'}],[{...pan,arbitrary:true}]
    ]){
        assert.throws(()=>validateProducer(d,{...plan,steps:illegal}),bad(422))
        assert.throws(()=>validateProducer(review,{action:'revise',message:'edit',steps:illegal}),bad(422))
    }
    const onlyProtected={...d,channels:d.channels.slice(1)}
    assert.throws(()=>validateProducer(onlyProtected,{...plan,steps:[{track:0,control:'gainDb',value:-1}]}),bad(422))
    const consoleInput={...d,goal:'console'}
    const eq=[{...pan,control:'lowDb'},{...pan,control:'highDb'}]
    assert.throws(()=>validateProducer(consoleInput,{...plan,steps:eq}),bad(422))
    assert.deepEqual(validateProducer(d,{...plan,steps:eq}).steps,eq)
    assert.deepEqual(validateProducer(consoleInput,plan),plan)
    for(const invalid of [{...plan,cloud},{...plan,midi},{...plan,steps},
        {...plan,steps:[{...pan,control:'delay',value:.3}]}]){
        assert.throws(()=>validateProducer(consoleInput,invalid),bad(422))
    }
})

test('Only an explicit new vocal request can authorize a Lyria vocal layer',()=>{
    const d=parseProducer(body)
    const vocal={...plan,cloud:{...cloud,instrument:'Vocals',prompt:'Add vocals'}}
    for(const request of ['给这段添加人声','新增一轨女声，加混响','Add soft backing vocals','Añadir una voz','Adicionar vocais','ボーカルを追加','보컬 추가'])
        assert.deepEqual(validateProducer({...d,request},vocal),vocal,request)
    for(const request of ['不要加人声','添加吉他，保留人声','给人声加混响','添加人声混响','为什么添加人声不行','Add vocal reverb','Add reverb to vocals','Add guitar and protect the vocals','No new vocals'])
        assert.throws(()=>validateProducer({...d,request},vocal),bad(422),request)
})

test('MIDI and cloud plans are bounded by selection, instrument and availability, and forbidden in rechecks',async()=>{
    const d=parseProducer(body)
    assert.deepEqual(validateProducer(d,{...plan,midi,cloud}),{...plan,midi,cloud})
    for(const tool of ['lyria.layer','mureka.layer','suno.layer','lyria.separate','mureka.separate']){
        const requested={...plan,cloud:{...cloud,tool}}
        assert.deepEqual(validateProducer({...d,available:[tool]},requested),requested)
    }
    const unrecognized='unsupported'
    assert.throws(()=>validateProducer({...d,available:[unrecognized]},
        {...plan,cloud:{...cloud,tool:unrecognized}}),bad(422))
    const note=midi.notes[0]
    for(const invalid of [{...note,beat:15.5},{...note,velocity:0},{...note,pitch:128},{...note,length:0}]){
        assert.throws(()=>validateProducer(d,{...plan,midi:{...midi,notes:[invalid]}}),bad(422))
    }
    for(const invalid of [{...cloud,tool:'mureka.layer'},{...cloud,instrument:'Vocals'},{...cloud,gainDb:4},
        {...cloud,url:'ignored'},{...cloud,instrument:'Instrumental'}]){
        assert.throws(()=>validateProducer(d,{...plan,cloud:invalid}),bad(422))
    }
    const revision={action:'revise',steps:[pan],message:'收一点声像。'}
    const accept={action:'accept',steps:[],message:'衔接正常。'}
    for(const phase of ['review','final']){
        const check={...d,phase,previous:'mix A and B'}
        for(const invalid of [{...revision,cloud},{...revision,midi},{...revision,steps:[]},{...accept,steps:[pan]}])
            assert.throws(()=>validateProducer(check,invalid),bad(422))
        if(phase==='final')assert.throws(()=>validateProducer(check,revision),bad(422))
        const reply=phase==='review'?revision:accept
        const {send,calls}=fixture(i=>i===1?listen():decision(reply))
        const {data,status}=await send(check)
        assert.equal(status,200)
        assert.equal(data.action,reply.action)
        assert.equal(calls.length,2)
        assert.ok(!calls[0].body.messages.at(-1).content[0].text.includes(d.request))
        const schema=calls[1].body.text.format.schema
        assert.equal(schema.additionalProperties,false)
        assert.ok(!schema.properties.cloud&&!schema.properties.midi)
    }
})

test('Invalid audio, malformed streams and over-budget requests fail before the first paid call',async()=>{
    const {send,calls}=fixture(()=>assert.fail('Unexpected upstream'))
    const wav=(n,rate=24000)=>Buffer.from(wavBytes([new Float32Array(n)],rate)).toString('base64')
    const broken=[wav(50),wav(2400,48000),clip.audio+'!',wav(1910000)]
    for(const pos of [0,4,8,16,20,22,24,28,32,34,36,40]){
        const bytes=Buffer.from(clip.audio,'base64')
        bytes[pos]^=1
        broken.push(bytes.toString('base64'))
    }
    for(const audio of broken)assert.equal((await send({...body,audio})).status,400)
    for(const invalid of ['{',{...body,phase:'bad'},{...intent,hasSelection:'yes'},{...body,beats:0},{...body,channels:[]}])
        assert.equal((await send(invalid)).status,400)
    const duplicate={...body,channels:[lane,{...lane,protected:true}]}
    assert.equal((await send(duplicate)).status,400)
    assert.equal((await send(body,{'content-length':'5500001'})).status,413)
    assert.equal((await send(' '.repeat(5500001))).status,413)
    assert.equal((await send(body,{'content-type':'audio/wav'})).status,415)
    assert.equal(calls.length,0)
})

test('No access from a foreign origin, missing host consent or unconfigured provider. Visitor credentials stay isolated',async()=>{
    const blocked=fixture(()=>assert.fail('Unexpected upstream'))
    for(const headers of [{origin:undefined},{origin:'https://studio.invalid'},{host:'studio.invalid',origin:'https://studio.invalid'}])
        assert.equal((await blocked.send(body,headers)).status,403)
    assert.equal(blocked.calls.length,0)
    const unavailable=fixture(()=>assert.fail('Unexpected upstream'),{FLOWTU_DEEPSEEK_KEY:'fixture-other'})
    assert.equal((await unavailable.send(body)).status,503)
    assert.equal(unavailable.calls.length,0)
    const session=fixture(()=>decision(route),{FLOWTU_GPT_KEY:'fixture-owner'})
    assert.equal((await session.send(intent,{},{flowtuKeys:{gpt:token}})).status,200)
    assert.ok(session.calls[0].authorized)
})

test('Busy requests and cancellations never create a duplicate billable decision',async()=>{
    const started=Promise.withResolvers(),release=Promise.withResolvers()
    const {send,calls}=fixture(async()=>{started.resolve();await release.promise;return decision(route)})
    const active=send(intent)
    await started.promise
    try{assert.equal((await send(intent)).status,409)}
    finally{release.resolve()}
    assert.equal((await active).status,200)
    assert.equal(calls.length,1)
    const d=parseProducer(body)
    const controller=new AbortController()
    let count=0
    const cancel=async()=>{count++;controller.abort();return listen()}
    await assert.rejects(produce(d,token,{send:cancel,signal:controller.signal}),{name:'AbortError'})
    await assert.rejects(produce(d,token,{send:cancel,signal:controller.signal}),{name:'AbortError'})
    await assert.rejects(produce(d,'',{send:cancel}),bad(403))
    await assert.rejects(interpret(intent,'',{send:cancel}),bad(403))
    assert.equal(count,1)
})

test('Only provable pre-connect failures are retried. Refusals, quota, malformed replies and uncertain transport stop immediately',async()=>{
    const network=code=>{throw new TypeError('fixture error',{cause:{code}})}
    const transient=fixture(i=>i===1?network('EAI_AGAIN'):decision(route))
    assert.equal((await transient.send(intent)).status,200)
    assert.equal(transient.calls.length,2)
    const down=fixture(()=>network('UND_ERR_CONNECT_TIMEOUT'))
    assert.equal((await down.send(intent)).status,502)
    assert.equal(down.calls.length,3)
    for(const [reply,status,attempts] of [
        [()=>network('ECONNRESET'),502,1],
        [()=>new Response(token,{status:429}),429,1],
        [()=>new Response(null,{status:403}),502,1],
        [()=>new Response(null,{headers:{'content-length':'1048577'}}),422,1],
        [()=>listen(''),422,1],
        [()=>listen('<|aesthetics_7|>'),422,1],
        [()=>listen(token),422,1],
        [i=>i===1?listen():decision(plan,'incomplete'),422,2],
        [i=>i===1?listen():decision({...plan,message:token}),422,2],
        [i=>i===1?listen():decision('not json'),422,2],
        [i=>i===1?listen():network('ECONNRESET'),502,2]
    ]){
        const {send,calls}=fixture(reply)
        assert.equal((await send(body)).status,status)
        assert.equal(calls.length,attempts)
    }
})

test('explicit whole-track scope wins over focus and a pre-TLS interruption can recover',async()=>{
    const d={...intent,request:'刚才降过的那条轨道，整轨再降 1 dB。其他都不动。'}
    let n=0
    const send=async()=>{
        if(n++===0)throw new TypeError('fetch failed',{cause:{code:'ECONNRESET',message:'disconnected before secure TLS connection was established'}})
        return decision({...route,kind:'console',scope:'focus',task:'none',cloud:false})
    }
    assert.equal((await interpret(d,token,{send})).scope,'project')
    assert.equal(n,2)
    assert.equal((await interpret({...d,request:'只改选区，其他整轨都不动。'},token,{send})).scope,'focus')
})
