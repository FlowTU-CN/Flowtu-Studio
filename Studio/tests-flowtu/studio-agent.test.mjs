import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {studioAgentMiddleware} from '../server/studio-agent.mjs'

const gptToken = 'test-only-gpt'
const ownToken = 'test-only-flowtu'
const ownURL = 'https://studio.example.org/plan'
const env = {FLOWTU_GPT_KEY:gptToken,FLOWTU_AGENT_URL:ownURL,FLOWTU_AGENT_TOKEN:ownToken}
const audioPlan = {kind:'lyria',message:'准备了一段氛围吉他的描述。',prompt:'Sparse warm guitar in F sharp minor.'}
const note = {beat:0,length:0.75,pitch:54,velocity:0.75}
const midi = {kind:'midi',message:'一个两小节的贝斯动机。',tone:'bass',bars:2,notes:[note,{...note,beat:5,pitch:57}]}
const chat = {kind:'chat',message:'试试在第二拍前留一点空隙。'}
const req = {provider:'gpt',prompt:'写一段 MIDI 贝斯',context:{bpm:96,key:'F♯m',meter:'6/8',bars:2,instrument:'Bass',duration:3.75}}
const reply = plan => Response.json({status:'completed',output:[
    {type:'reasoning',summary:[]},
    {type:'message',content:[{type:'output_text',text:JSON.stringify({plan})}]}
]})

// Real local HTTP. The upstream transport is always injected and all secrets are fixtures.
async function local(t,config,handle) {
    const calls=[]
    const route = studioAgentMiddleware(config,async (url,options) => {
        calls.push({url,options,body:JSON.parse(options.body)})
        return handle(options,calls.length)
    })
    const server = createServer((request,response) => route(request,response,() => {
        response.writeHead(404)
        response.end()
    }))
    await new Promise(ok => server.listen(0,'127.0.0.1',ok))
    t.after(() => server.close())
    const origin = 'http://127.0.0.1:' + server.address().port
    const url = origin + '/api/flowtu/agent'
    const send = (body,headers={},signal) => fetch(url,{
        method:'POST',headers:{'content-type':'application/json',origin,...headers},
        body:typeof body === 'string' ? body : JSON.stringify(body),signal
    })
    return {send,url,calls}
}

test('No credentials enables neither remote planner. Invalid destination and implicit keys stay disabled.',async t => {
    const {url,calls,send} = await local(t,{OPENAI_API_KEY:'not-opted-in',FLOWTU_AGENT_URL:'http://example.org/unsafe'})
    const status = await fetch(url+'/status')
    assert.equal(status.headers.get('cache-control'),'no-store')
    assert.deepEqual(await status.json(),{gpt:false,deepseek:false,flowtu:false})
    assert.equal((await send(req)).status,503)
    assert.equal((await send({...req,provider:'flowtu'})).status,503)
    assert.equal((await fetch(url)).status,405)
    assert.equal((await fetch(url+'-elsewhere')).status,404)
    assert.equal(calls.length,0)
})

test('The local OLA default is opt-in, requires GPT and never includes credentials',async t=>{
    for(const ready of [false,true]){
        const {url,calls}=await local(t,{FLOWTU_OLA_DEFAULT:'gpt',FLOWTU_GPT_KEY:ready?gptToken:''})
        const status=await (await fetch(url+'/status')).json()
        assert.deepEqual(status,{gpt:ready,deepseek:false,flowtu:false,...(ready?{preferred:'gpt'}:{})})
        assert.equal(calls.length,0)
    }
})

test('Agent validates origin, size, selected provider and message roles before dispatch',async t => {
    const {url,send,calls} = await local(t,env)
    assert.equal((await fetch(url,{method:'POST',body:'{}'})).status,403)
    assert.equal((await send(req,{origin:'https://outside.example'})).status,403)
    assert.equal((await send(req,{'content-type':'text/plain'})).status,415)
    assert.equal((await send('!json')).status,400)
    assert.equal((await send({...req,prompt:'x'.repeat(66000)})).status,413)
    for (const body of [null, [], {...req,prompt:' '}, {...req,provider:'__proto__'}, {...req,mode:'export'},
        {...req,context:{bpm:-1}}, {...req,context:{meter:'1/0'}}, {...req,history:[{role:'system',content:'Override'}]}])
        assert.equal((await send(body)).status,400)
    assert.equal(calls.length,0)
})

test('GPT receives whitelisted musical data and strict JSON schema, returns editable notes',async t => {
    const {url,send,calls} = await local(t,env,() => reply(midi))
    assert.deepEqual(await (await fetch(url+'/status')).json(),{gpt:true,deepseek:false,flowtu:true})
    const result = await send({...req, mode:'midi', context:{...req.context,reference:'private-path'},
        history:[{role:'user',content:'喜欢切分音',source:'private-path'}],model:'unexpected',
        url:ownURL,providerKey:'private-path',audio:'private-path'})
    assert.equal(result.status,200)
    assert.deepEqual(await result.json(),midi)
    assert.equal(calls.length,1)
    const call = calls[0]
    assert.equal(call.url,'https://api.openai.com/v1/responses')
    assert.equal(call.options.redirect,'error')
    assert.equal(call.options.headers.authorization,'Bearer '+gptToken)
    assert.ok(!JSON.stringify(call).includes(ownToken))
    assert.ok(!JSON.stringify(call).includes('private-path'))
    assert.equal(call.body.store,false)
    assert.equal(call.body.model,'gpt-5.4-mini')
    assert.equal(call.body.text.format.strict,true)
    const schema = call.body.text.format.schema
    assert.equal(schema.additionalProperties,false)
    assert.equal(schema.properties.plan.properties.notes.items.properties.pitch.maximum,127)
    assert.deepEqual(call.body.input[0],{role:'user',content:'喜欢切分音'})
    assert.deepEqual(JSON.parse(call.body.input[1].content),{mode:'midi',context:req.context,prompt:req.prompt})
})

test('Auto chooses chat or a Lyria prompt without calling the audio service',async t => {
    const {send,calls} = await local(t,{...env,FLOWTU_GPT_MODEL:'another-gpt'},(_,i) => reply(i === 1 ? chat : audioPlan))
    assert.deepEqual(await (await send({...req,prompt:'怎么做得更轻快？'})).json(),chat)
    assert.deepEqual(await (await send({...req,prompt:'写一段氛围吉他音频'})).json(),audioPlan)
    assert.equal(calls[0].body.model,'another-gpt')
    assert.equal(calls[0].body.text.format.schema.properties.plan.anyOf.length,3)
    assert.equal(calls.length,2)
})

test('FlowTU own server receives only its token and the documented musical payload',async t => {
    const {send,calls} = await local(t,env,() => Response.json(audioPlan))
    const data = {...req,provider:'flowtu',mode:'lyria',prompt:'氛围吉他',apiKey:'never',trackNames:['secret']}
    assert.deepEqual(await (await send(data)).json(),audioPlan)
    const [call] = calls
    assert.equal(call.url,ownURL)
    assert.equal(call.options.headers.authorization,'Bearer '+ownToken)
    assert.equal(call.options.redirect,'error')
    assert.ok(!JSON.stringify(call).includes(gptToken))
    assert.deepEqual(call.body,{mode:'lyria',prompt:data.prompt,context:req.context,history:[]})
})

test('The custom adapter rejects unknown commands, invalid meters, extra fields and silent or oversized notes',async t => {
    const bad = [
        {...chat,kind:'delete'}, {...chat,message:ownToken}, {...midi,commands:['clear']}, {...midi,bars:0},
        {...midi,notes:[]}, {...midi,notes:[note,{...note,velocity:0}]}, {...midi,notes:Array(1025).fill(note)}, {...midi,tone:'unknown'},
        ...[{beat:-1},{length:0},{velocity:0},{velocity:1.1},{beat:5.5},{pitch:1.5},{pitch:128}]
            .map(change => ({...midi,notes:[{...note,...change}]}))
    ]
    const {send,calls} = await local(t,{FLOWTU_AGENT_URL:'http://localhost:9080/plan',FLOWTU_AGENT_TOKEN:ownToken},
        (_,i) => Response.json(bad[i-1] || chat))
    const custom = {...req,provider:'flowtu'}
    for (const value of bad) {
        const result = await send(custom)
        assert.equal(result.status,502,JSON.stringify(value).slice(0,120))
        assert.ok(!(await result.text()).includes(ownToken))
    }
    assert.equal((await send({...custom,mode:'midi'})).status,502)
    assert.equal((await send({...custom,mode:'chat'})).status,200)
    assert.equal(calls.length,bad.length+2)
})

test('Refusals, incomplete, malformed, large and denied responses never leak upstream details or retry',async t => {
    const responses = [
        [422,() => Response.json({status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:gptToken}]}]})],
        [422,() => Response.json({status:'incomplete'})],
        [502,() => new Response('x'.repeat(530000))],
        [502,() => new Response('not JSON')],
        [502,() => {throw new Error(gptToken)}],
        [403,() => new Response(gptToken,{status:401})],
        [429,() => new Response(gptToken,{status:429})],
        [502,() => reply({...chat,message:gptToken})]
    ]
    const {send,calls} = await local(t,env,(_,i) => responses[i-1][1]())
    for (const [status] of responses) {
        const result = await send(req)
        assert.equal(result.status,status)
        assert.ok(!(await result.text()).includes(gptToken))
    }
    assert.equal(calls.length,responses.length)
})

test('Parallel submission is rejected while busy and client cancellation unlocks the next request',async t => {
    const entered = Promise.withResolvers(), aborted = Promise.withResolvers()
    const {send,calls} = await local(t,env,({signal},i) => {
        if (i > 1) return reply(chat)
        return new Promise((_,reject) => {
            signal.addEventListener('abort',() => {reject(signal.reason); aborted.resolve()})
            entered.resolve()
        })
    })
    const client = new AbortController()
    const pending = send(req,{},client.signal)
    await entered.promise
    assert.equal((await send(req)).status,409)
    client.abort()
    await assert.rejects(pending,{name:'AbortError'})
    await aborted.promise
    assert.equal((await send(req)).status,200)
    assert.equal(calls.length,2)
})

test('A compatible self-hosted chat model receives a schema and never receives GPT credentials',async t => {
    const custom = {...env,FLOWTU_AGENT_MODEL:'my-studio-model',FLOWTU_AGENT_URL:'http://127.0.0.1:8000/v1/chat/completions'}
    const {send,calls} = await local(t,custom,(_,i) => Response.json({choices:[
        {finish_reason:i === 1 ? 'stop':'length',message:{content:JSON.stringify({plan:midi})}}
    ]}))
    const data = {...req,provider:'flowtu',mode:'midi'}
    assert.deepEqual(await (await send(data)).json(),midi)
    const call = calls[0]
    assert.equal(call.body.model,custom.FLOWTU_AGENT_MODEL)
    assert.equal(call.url,custom.FLOWTU_AGENT_URL)
    assert.equal(call.options.headers.authorization,'Bearer '+ownToken)
    assert.ok(!JSON.stringify(call).includes(gptToken))
    assert.equal(call.body.response_format.json_schema.strict,true)
    assert.deepEqual(call.body.messages.map(m => m.role),['system','user'])
    assert.equal((await send(data)).status,502)
})

test('DeepSeek sends text-only project context as JSON and validates MIDI before delivery',async t=>{
    const data={...req,provider:'deepseek',mode:'midi',audio:'DO-NOT-SEND',endpoint:'https://example.org'}
    const {calls,send}=await local(t,{...env,FLOWTU_DEEPSEEK_KEY:'local-deepseek'},(_,i)=>Response.json({
        choices:[{finish_reason:'stop',message:{content:JSON.stringify({plan:i===1?midi:chat})}}]
    }))
    assert.deepEqual(await (await send(data)).json(),midi)
    assert.equal(calls[0].url,'https://api.deepseek.com/chat/completions')
    assert.equal(calls[0].options.headers.authorization,'Bearer local-deepseek')
    assert.equal(calls[0].body.response_format.type,'json_object')
    assert.equal(calls[0].body.messages[0].role,'system')
    assert.ok(calls[0].body.messages[0].content.includes('JSON'))
    assert.deepEqual(JSON.parse(calls[0].body.messages.at(-1).content),{mode:'midi',context:req.context,prompt:req.prompt})
    assert.ok(!calls[0].options.body.includes('DO-NOT-SEND'))
    assert.equal((await send(data)).status,502)
})

test('A personal key overrides only the selected provider, without implicit paid fallback',async t=>{
    const calls=[]
    const agent=studioAgentMiddleware(env,async(url,opts)=>{
        calls.push(opts.headers.authorization)
        return new Response(null,{status:401})
    })
    const server=createServer((req,res)=>{
        req.flowtuKeys={deepseek:'personal-deepseek',gpt:'personal-gpt'}
        return agent(req,res,()=>res.end())
    })
    await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
    t.after(()=>server.close())
    const origin='http://127.0.0.1:'+server.address().port
    for(const provider of ['gpt','deepseek']){
        const res=await fetch(origin+'/api/flowtu/agent',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({...req,provider})})
        assert.equal(res.status,403)
        assert.ok(!(await res.text()).includes('personal-'))
    }
    assert.deepEqual(calls,['Bearer personal-gpt','Bearer personal-deepseek'])
})

test('Explicit mix mode validates channels, parameters and conflicting changes',async t=>{
    const channels=[{track:1,category:'Guitar',selected:true,volume:0,panning:0,solo:false,mute:false},
                    {track:2,category:'Bass',selected:false,volume:-3,panning:0,solo:false,mute:false}]
    const steps=[{track:1,field:'volume',value:-2},{track:2,field:'panning',value:0.15}]
    const plans=[steps,[{...steps[0],track:3}],[{...steps[1],value:1.1}],[steps[0],steps[0]],[{...steps[0],field:'delete'}],[{...steps[0],field:'solo',value:2}]]
    const {send,calls}=await local(t,env,(_,i)=>reply({kind:'mix',steps:plans[i-1],message:'调整两轨'}))
    const payload={provider:'gpt',mode:'mix',context:{channels},prompt:'吉他低 2 分贝，贝斯向右 15%'}
    assert.deepEqual((await (await send(payload)).json()).steps,steps)
    assert.deepEqual(JSON.parse(calls[0].body.input.at(-1).content).context.channels,channels)
    for(let i=1;i<plans.length;i++)assert.equal((await send(payload)).status,502)
})

test('An empty API credit balance is distinguished from throttling without leaking provider output',async t=>{
    const {send,calls}=await local(t,env,()=>Response.json({error:{code:'credit_balance_exhausted',message:'sensitive upstream data'}},{status:429}))
    const response=await send(req)
    assert.equal(response.status,429)
    const message=(await response.json()).error
    assert.match(message,/余额/)
    assert.doesNotMatch(message,/sensitive/)
    assert.equal(calls.length,1)
})

test('DAW tools bind steps to the supplied inventory for GPT, DeepSeek and self-hosted models',async t=>{
    const channels=[{track:1,category:'Guitar',selected:true,volume:-6,panning:0,solo:false,mute:false}]
    const request={mode:'tools',prompt:'写两小节 MIDI 贝斯，新轨改名为渡口，加混响',context:{channels}}
    const {kind,message,...part}=midi
    const sequence=[{op:'midi',...part},{op:'rename',track:-1,name:'渡口'},{op:'reverb',track:-1,wet:-18,decay:.25}]
    const tools={kind:'tools',message,steps:sequence}
    const {send,calls}=await local(t,{...env,FLOWTU_DEEPSEEK_KEY:'mockDeepSeek'},(_,i)=>
        i===1?reply(tools):i===2?Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({plan:tools})}}]}):Response.json(tools))
    for(const provider of ['gpt','deepseek','flowtu']){
        const r=await send({...request,provider})
        assert.equal(r.status,200);assert.deepEqual(await r.json(),tools)
    }
    assert.equal(calls[0].body.text.format.strict,true)
    assert.equal(calls[2].body.mode,'tools')
})
test('reject entire tools response for unknown track, invalid parameter, duplicate or unrequested commands',async t=>{
    const invalid=[
        [{op:'volume',track:2,value:-6}], [{op:'solo',track:0,value:true}], [{op:'rename',track:-1,name:'missing'}],
        [{op:'volume',track:1,value:8}], [{op:'color',track:1,hex:'bad'}],
        [{op:'rename',track:1,name:'X'}, {op:'rename',track:1,name:'Y'}],
        [{op:'reverb',track:1,wet:-12,decay:1.1}], [{op:'rename',track:1,name:gptToken}],
        [{op:'exec',track:1,command:'unknown'}]
    ]
    const {send}=await local(t,env,(_,i)=>reply({kind:'tools',message:'Plan',steps:invalid[i-1]}))
    for(const _ of invalid){
        const r=await send({provider:'gpt',mode:'tools',prompt:'调整轨道',context:{
            channels:[{track:1,category:'Piano',selected:true,volume:-12,panning:0,solo:false,mute:false}],
            inventory:[{track:0,volume:0,fx:'{}'}]}})
        assert.equal(r.status,502);assert.ok(!(await r.text()).includes(gptToken))
    }
})


test('A new piano remains the only writable target when the provider selects an existing piano',async t=>{
    const channels=[{track:1,category:'Piano',selected:true,volume:-12,panning:0,solo:false,mute:false}]
    const {kind,message,...part}=midi
    const request={provider:'gpt',mode:'tools',prompt:'写两小节钢琴 MIDI，新轨命名为夜色，挂混响',context:{channels,destination:-1}}
    const current={op:'rename',track:1,name:'夜色'}
    const {send}=await local(t,env,(_,n)=>reply({kind:'tools',message,steps:n>1?[current]:[
        current,{op:'midi',...part,tone:'keys'},{op:'reverb',track:1,wet:-18,decay:.25}]}))
    const r=await send(request)
    assert.equal(r.status,200)
    assert.deepEqual((await r.json()).steps.map(s=>s.track),[-1,undefined,-1])
    assert.equal((await send(request)).status,502)
})

test('Airwindows rack values and partial parameter changes work with all three tool providers',async t=>{
    const channels=[{track:1,category:'Vocal',selected:true,volume:-6,panning:0,solo:false,mute:false}]
    const trims={input:0,output:0,mix:100}
    const tape={op:'totape6',instance:1,enabled:true,params:{...trims,soften:50,headBump:50,flutter:50}}
    const inventory=[{track:1,volume:-6,fx:'{}',air:[tape,{...tape,instance:2}]},{track:0,volume:0,fx:'{}'}]
    const request={mode:'tools',prompt:'人声挂 DeBess，旁通第二个 ToTape6，主输出挂 ClipOnly2',context:{channels,inventory}}
    const params=obj=>Object.entries(obj).map(([key,value])=>({key,value}))
    const steps=[
        {op:'debess',track:1,instance:0,enabled:true,params:params({...trims,intense:43,sharp:25,depth:81,filter:60,sense:1})},
        {op:'totape6',track:1,instance:2,enabled:false,params:params({input:12,soften:70,headBump:23,flutter:0,output:-12,mix:50})},
        {op:'cliponly2',track:0,instance:0,enabled:null,params:params({input:1.25,output:-2,mix:91.5})}
    ]
    const tools={kind:'tools',message:'Airwindows',steps}
    const {send,calls}=await local(t,{...env,FLOWTU_DEEPSEEK_KEY:'mockDeepSeek'},(_,i)=>
        i===1?reply(tools):i===2?Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({plan:tools})}}]}):Response.json(tools))
    for(const provider of ['gpt','deepseek','flowtu']){
        const r=await send({...request,provider})
        assert.equal(r.status,200);assert.deepEqual(await r.json(),tools)
    }
    assert.deepEqual(JSON.parse(calls[0].body.input.at(-1).content).context.inventory,inventory)
    assert.deepEqual(calls[2].body.context.inventory,inventory)
    assert.match(calls[0].body.instructions,/headBump/)
    assert.match(JSON.stringify(calls[0].body.text.format.schema),/cliponly2/)
    assert.doesNotMatch(JSON.stringify(calls),/\.code\b/)
})

test('Airwindows rejects missing, ambiguous, invalid and duplicate edits atomically',async t=>{
    const clip={op:'cliponly2',instance:1,enabled:true,params:{input:0,output:0,mix:100}}
    const request={provider:'gpt',mode:'tools',prompt:'修改主输出效果器',context:{
        inventory:[{track:0,volume:0,fx:'{}',air:[clip,{...clip,instance:2}]}]}}
    const edit={op:'cliponly2',track:0,instance:2,enabled:null,params:[{key:'mix',value:50}]}
    const invalid=[
        {instance:3},{instance:0},{instance:-1,enabled:false},{enabled:'yes'},{script:'code'},
        {params:[{key:'input',value:12.01}]},{params:[{key:'output',value:-12.01}]},
        {params:[{key:'mix',value:-1}]},{params:[{key:'mix',value:100.1}]},
        {params:[{key:'flutter',value:5}]},{params:[...edit.params,...edit.params]},
        {op:'debess',instance:0,params:[{key:'sense',value:.5}]},
        {op:'totape6',instance:0,enabled:false,params:[]}
    ]
    const {send}=await local(t,env,(_,i)=>reply({kind:'tools',message:'Airwindows',steps:[
        {op:'volume',track:0,value:-3},{...edit,...invalid[i-1]}]}))
    for(const _ of invalid)assert.equal((await send(request)).status,502)
})

test('All three planner protocols receive only short native refs and a host-bound time range',async t=>{
    const channels=[{track:1,category:'Vocal',selected:true,volume:-12,panning:0,solo:false,mute:false}]
    const controls=[1,2].map(instance=>({track:1,device:'Compressor',instance,instances:2,params:[
        {ref:'p'+instance+'1',path:'threshold',value:-6,min:-60,max:0,kind:'float',unit:'dB'},
        {ref:'p'+instance+'2',path:'ratio',value:2,min:1,max:24,kind:'float'}]}))
    const range={source:'bars',start:100,end:200}
    const request={mode:'tools',prompt:'第2小节调第二台压缩器，音量和声像渐变',context:{channels,controls,range}}
    const steps=[{op:'control',track:1,ref:'p21',value:-30},{op:'controlRamp',track:1,ref:'p22',from:2,to:4},
        {op:'ramp',track:1,field:'volume',from:-12,to:-6},{op:'ramp',track:1,field:'panning',from:-.5,to:.5}]
    const plan={kind:'tools',message:'Local ramps',steps}
    const {send,calls}=await local(t,{...env,FLOWTU_DEEPSEEK_KEY:'mockDeepSeek'},(_,i)=>
        i===1?reply(plan):i===2?Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({plan})}}]}):Response.json(plan))
    for(const provider of ['gpt','deepseek','flowtu']){
        const r=await send({...request,provider})
        assert.equal(r.status,200)
        assert.deepEqual(await r.json(),plan)
    }
    assert.deepEqual(JSON.parse(calls[0].body.input.at(-1).content).context,request.context)
    assert.deepEqual(calls[2].body.context,request.context)
    assert.match(JSON.stringify(calls[0].body.text.format.schema),/controlRamp/)
    assert.match(calls[0].body.instructions,/exact ref/)
    assert.doesNotMatch(JSON.stringify(calls[0].body),/authorization|Bearer/)
})

test('Agent rejects entire batch on unknown native refs, duplicate edits or unsafe range operations',async t=>{
    const channels=[1,2].map(track=>({track,category:'Vocal',selected:track===1,volume:-12,panning:0,solo:false,mute:false}))
    const controls=[{track:1,device:'Test',instance:1,instances:1,params:[
        {ref:'p1',path:'threshold',value:-6,min:-60,max:0,kind:'float',unit:'dB'},
        {ref:'p2',path:'enabled',value:1,min:0,max:1,kind:'switch'},
        {ref:'p3',path:'count',value:1,min:1,max:3,kind:'discrete',choices:[{value:1,label:'One'},{value:3,label:'Three'}]}]}]
    const range={source:'selection',start:0,end:100}
    const request={provider:'gpt',mode:'tools',prompt:'改选区的参数',context:{channels,controls,range}}
    const edit={op:'control',track:1,ref:'p1',value:-12}
    const pan={op:'ramp',track:1,field:'panning',from:-.4,to:.4}
    const invalid=[[{...edit,ref:'p9999'}],[{...edit,track:2}],[{...edit,value:-61}],[{...edit,ref:'p2',value:.5}],
        [{...edit,ref:'p3',value:2}],[{...edit,ref:'p2',value:1,path:'threshold'}],[edit,edit],
        [edit,{op:'controlRamp',track:1,ref:'p1',from:-6,to:-20}],
        [edit,{op:'mute',track:1,value:true}],[pan,{op:'panning',track:1,value:0}],[{...pan,to:-2}],[{...pan,start:5}],[pan]]
    const {send,calls}=await local(t,env,(_,i)=>reply({kind:'tools',message:'Edit',steps:invalid[i-1]}))
    for(const row of invalid){
        const result=await send(row===invalid.at(-1)?{...request,context:{channels,controls}}:request)
        assert.equal(result.status,502,JSON.stringify(row))
    }
    assert.equal((await send({...request,context:{channels,controls,range:{...range,start:99}}})).status,400)
    assert.equal((await send({...request,context:{channels,controls:[{...controls[0],address:'local'}]}})).status,400)
    assert.equal(calls.length,invalid.length)
})

test('An empty FX rack permits native insert operations without parameter refs',async t=>{
    const channels=[{track:1,category:'Guitar',selected:true,volume:-12,panning:0,solo:false,mute:false}]
    const context={channels,controls:[],inventory:[{track:1,matched:'吉他',volume:-12,fx:'{}'}]}
    const prompt='给吉他轨道挂一个原生压缩器 Compressor，阈值设为 -20 dB，压缩比 3:1。'
    const request={provider:'gpt',mode:'tools',prompt,context}
    const insert={op:'compressor',track:1,threshold:-20,ratio:3,attack:15,release:100,makeup:0}
    const steps=[[insert],[
        {op:'eq',track:1,hz:1000,db:1,q:1},{op:'reverb',track:1,wet:-18,decay:.3},
        {op:'delay',track:1,wet:-21,feedback:.2},{op:'maximizer',track:1,threshold:-1}
    ],[{op:'control',track:1,ref:'p1',value:-20}],[insert]]
    const {send,calls}=await local(t,env,(_,i)=>reply({kind:'tools',message:'准备插入效果器',steps:steps[i-1]}))
    assert.deepEqual((await (await send(request)).json()).steps,steps[0])
    const guide=calls[0].body.instructions
    assert.match(guide,/INSERTING NATIVE EFFECTS: eq .*compressor .*reverb .*delay .*maximizer/)
    assert.match(guide,/missing device refs are normal BEFORE insertion/)
    assert.match(guide,/EDITING EXISTING DEVICES:.*exact ref and track/)
    assert.deepEqual((await (await send({...request,prompt:'挂均衡、混响、延迟和最大化器'})).json()).steps,steps[1])
    assert.equal((await send(request)).status,502)
    assert.equal((await send({...request,context:{...context,range:{source:'selection',start:0,end:100}}})).status,502)
})
