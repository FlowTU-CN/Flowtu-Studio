import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer,request} from 'node:http'
import {openAIAnalyzer,videoBriefMiddleware} from '../server/video-brief.mjs'

const path='/api/flowtu/agent/video-brief'
// Give each synthetic JPEG marker a different comment byte so frame reordering is observable.
const frame=at=>({at,jpeg:'data:image/jpeg;base64,'+
    Buffer.from([0xff,0xd8,0xff,0xfe,0,3,Math.round(at*100),0xff,0xd9]).toString('base64')})
const excerpt={language:'zh-CN',duration:3.375,fps:25,sourceFps:29.97,variable:true,
    frames:[0,.125,1.875,2.5].map(frame),sound:'none',previous:'Continue the flute.',part:2,total:3}
const cue=frame=>({frame,scene:'A boat turns',emotion:'Relief',music:'Flute enters',sfx:'Wake fades'})
const plan={arc:'6/8, rising thirds',soundscape:'Open water',cues:[cue(0),cue(2),cue(3)]}
const completion=()=>Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(plan)}]}]})
const analyzer=send=>openAIAnalyzer('test-only',send,'fixture-model')
function mono(seconds=excerpt.duration){
    const data=Buffer.alloc(44+Math.round(seconds*16000)*2)
    data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8)
    data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22)
    data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);data.writeUInt16LE(2,32)
    data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(data.length-44,40)
    return data
}
const audio={...excerpt,sound:'audio',wav:mono().toString('base64')}

// Never resolve a personal key or send an upstream request. The HTTP hop stays on loopback.
async function local(t,analyze){
    const middleware=videoBriefMiddleware({analyze,owner:()=>''})
    const server=createServer((req,res)=>middleware(req,res,()=>res.writeHead(404).end('{}')))
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    t.after(()=>server.close())
    const port=server.address().port,origin='http://127.0.0.1:'+port
    return (body=excerpt,headers={},method='POST')=>new Promise((resolve,reject)=>{
        const req=request({hostname:'127.0.0.1',port,path,method,headers:{
            origin,'x-flowtu-action':'video-brief','content-type':'application/json; charset=utf-8',...headers
        }},res=>{
            let text=''
            res.setEncoding('utf8')
            res.on('data',s=>{text+=s})
            res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}))
        })
        req.on('error',reject)
        req.end(method==='GET'?undefined:typeof body==='string'?body:JSON.stringify(body))
    })
}
function check(response,status,error){
    assert.equal(response.status,status)
    assert.equal(response.headers['cache-control'],'no-store')
    assert.equal(response.headers['cross-origin-resource-policy'],'same-origin')
    const data=JSON.parse(response.text)
    if(error)assert.deepEqual(data,{error})
    return data
}
test('Video brief requires a same-origin local action and never tries a remote fallback',async t=>{
    let calls=0
    const post=await local(t,()=>{calls++})
    check(await post(excerpt,{},'GET'),403,'local')
    for(const headers of [{origin:''},{origin:'https://remote.invalid'},
        {host:'remote.invalid',origin:'http://remote.invalid'},{'sec-fetch-site':'cross-site'},
        {'x-flowtu-action':''},{forwarded:'for=localhost'},{'x-forwarded-host':'localhost'}])
        check(await post(excerpt,headers),403,'local')
    check(await post(excerpt,{'content-type':'text/plain'}),415,'invalid-media')
    assert.equal(calls,0)
    const unconfigured=await local(t)
    check(await unconfigured(),503,'key')
})

test('Only bounded, chronological inline samples and duration-matched mono PCM reach analysis',async t=>{
    let calls=0
    const post=await local(t,()=>{calls++;return {plan,speech:{status:'none',lines:[]}}})
    const stereo=mono()
    stereo.writeUInt16LE(2,22)
    const wrongRate=mono()
    wrongRate.writeUInt32LE(48000,24)
    for(const changes of [{filename:'private.mov'},{language:'unknown'},{duration:0},{duration:91},
        {fps:0},{sourceFps:1001},{previous:'x'.repeat(901)},{part:4},{total:101},
        {frames:[]},{frames:[frame(.01)]},{frames:[0,1,1].map(frame)},{frames:[0,2,1].map(frame)},
        {frames:[0,excerpt.duration].map(frame)},{frames:Array.from({length:37},(_,i)=>frame(i/12))},
        {frames:[{...frame(0),path:'/private.mov'}]},{frames:[{at:0,jpeg:'https://remote.invalid/image.jpg'}]},
        {frames:[{at:0,jpeg:frame(0).jpeg+'A'.repeat(300000)}]},{sound:'audio'},{wav:audio.wav},
        {sound:'audio',wav:mono(1).toString('base64')},{sound:'audio',wav:stereo.toString('base64')},
        {sound:'audio',wav:wrongRate.toString('base64')}])
        check(await post({...excerpt,...changes}),400,'invalid-media')
    check(await post('{'),400,'invalid-media')
    check(await post(' '.repeat(8500001)),413,'invalid-media')
    assert.equal(calls,0)
    check(await post(),200)
    assert.equal(calls,1)
})

test('Cue boundaries use actual sampled times, including variable frame rate and the final tail',async t=>{
    const speech={status:'none',lines:[]}
    const post=await local(t,(clip,signal)=>{
        assert.deepEqual(clip,excerpt)
        assert.ok(signal instanceof AbortSignal)
        return {plan,speech}
    })
    const data=check(await post(),200)
    assert.deepEqual(data.cues.map(c=>[c.start,c.end]),[[0,1.875],[1.875,2.5],[2.5,3.375]])
    assert.ok(data.cues.every(c=>!('frame' in c)&&c.scene&&c.music&&c.sfx))
    assert.deepEqual(data.speech,speech)
    assert.equal(data.arc,plan.arc)
    assert.equal(data.soundscape,plan.soundscape)
})

test('A second submission cannot duplicate a running analysis, and completion releases the slot',async t=>{
    const started=Promise.withResolvers(),release=Promise.withResolvers()
    let calls=0
    const post=await local(t,async()=>{
        calls++
        started.resolve()
        await release.promise
        return {plan,speech:{status:'none',lines:[]}}
    })
    const first=post()
    try{
        assert.equal(await Promise.race([started.promise,first]),undefined,'analysis never started')
        check(await post(),409,'busy')
        assert.equal(calls,1)
    }finally{release.resolve()}
    check(await first,200)
    check(await post(),200)
    assert.equal(calls,2)
})

test('Invalid cue plans and upstream failures return only a bounded error',async t=>{
    let reply
    const post=await local(t,(clip,signal)=>reply(clip,signal))
    for(const changes of [{arc:' '},{soundscape:''},{cues:[]},{cues:[cue(1)]},
        {cues:[cue(0),cue(4)]},{cues:[cue(0),cue(2),cue(1)]},{cues:[cue(0),cue(0)]},
        {cues:[{...cue(0),start:99}]},{cues:[{...cue(0),sfx:' '}]},{cues:[{...cue(0),music:'x'.repeat(1401)}]}]){
        reply=()=>({plan:{...plan,...changes},speech:{status:'none',lines:[]}})
        check(await post(),502,'model')
    }
    for(const [upstream,status,error] of [[401,502,'key'],[429,429,'model'],[500,502,'model']]){
        reply=analyzer(async()=>new Response('private provider detail',{status:upstream}))
        check(await post(),status,error)
    }
})

test('Transcription receives only WAV, the image request receives bounded dialogue with relative timing',async t=>{
    const calls=[]
    const segment={start:.2,end:.8,text:'  Wait.  ',avg_logprob:-.1,no_speech_prob:.01}
    const post=await local(t,analyzer(async(url,init)=>{
        calls.push({url,...init})
        if(url.endsWith('/transcriptions'))return Response.json({segments:[
            {...segment,no_speech_prob:.9},{...segment,avg_logprob:-2},{...segment,start:-1},
            {...segment,text:' '},{...segment,start:4,end:5},segment,{...segment,start:1,end:6,text:'a'.repeat(300)}
        ]})
        return completion()
    }))
    const data=check(await post(audio),200)
    assert.deepEqual(data.speech,{status:'speech',lines:[
        {start:.2,end:.8,text:'Wait.'},{start:1,end:excerpt.duration,text:'a'.repeat(240)}
    ]})
    assert.deepEqual(calls.map(c=>c.url),['https://api.openai.com/v1/audio/transcriptions','https://api.openai.com/v1/responses'])
    const [speech,vision]=calls
    assert.ok(calls.every(c=>c.redirect==='error'&&c.headers.authorization==='Bearer test-only'&&c.signal===speech.signal))
    const file=speech.body.get('file')
    assert.equal(file.name,'cue.wav')
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),mono())
    assert.deepEqual([...speech.body.keys()].sort(),['file','model','response_format'])
    const req=JSON.parse(vision.body)
    assert.equal(req.store,false)
    assert.equal(req.text.format.strict,true)
    assert.match(req.instructions,/Simplified Chinese/)
    assert.doesNotMatch(vision.body,/test-only|UklGR/)
    const content=req.input[0].content,meta=JSON.parse(content[0].text)
    assert.deepEqual(meta.speech,data.speech)
    assert.equal(meta.previous,excerpt.previous)
    assert.deepEqual(content.filter(c=>c.type==='input_image').map(c=>c.image_url),excerpt.frames.map(f=>f.jpeg))
    assert.deepEqual(content.slice(1).filter(c=>c.type==='input_text').map(c=>c.text),
        excerpt.frames.map(({at},i)=>'Frame '+i+' @ '+at.toFixed(3)+'s'))
    assert.doesNotMatch(JSON.stringify(data),/test-only|UklGR|data:image/)
})

test('Missing, uncertain and unavailable speech remain distinct, and cancellation stops before vision',async()=>{
    for(const [clip,status] of [[excerpt,'none'],[{...excerpt,sound:'unavailable'},'unavailable'],[audio,'uncertain'],[audio,'unavailable']]){
        const urls=[]
        const run=analyzer(async url=>{
            urls.push(url)
            if(url.endsWith('/transcriptions'))return status==='uncertain'?Response.json({segments:[]}):new Response(null,{status:503})
            return completion()
        })
        assert.deepEqual((await run(clip,new AbortController().signal)).speech,{status,lines:[]})
        assert.equal(urls.length,clip.wav?2:1)
    }
    const stop=new AbortController(),urls=[]
    const run=analyzer(async url=>{urls.push(url);stop.abort();throw stop.signal.reason})
    await assert.rejects(run(audio,stop.signal),{name:'AbortError'})
    assert.equal(urls.length,1)
})

test('Silence before speech never becomes a ducking instruction for the opening',async t=>{
    const pcm=mono()
    for(let i=24000;i<40000;i++)pcm.writeInt16LE(2800,44+i*2)
    const post=await local(t,analyzer(async url=>url.endsWith('/transcriptions')?
        Response.json({segments:[{start:0,end:3,text:'Wait.',no_speech_prob:0,avg_logprob:-.1}]}):completion()))
    const {speech}=check(await post({...audio,wav:pcm.toString('base64')}),200)
    assert.deepEqual(speech.lines,[{start:1.46,end:2.58,text:'Wait.'}])
})
