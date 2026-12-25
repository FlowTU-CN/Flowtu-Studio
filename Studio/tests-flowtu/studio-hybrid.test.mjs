import test from 'node:test'
import assert from 'node:assert/strict'
import {localEdit,localMixer,ordinal} from '../src/flowtu/ola-local.ts'
import {readPlan,eligibleForPlanner,createOlaPlanner} from '../src/flowtu/ola-planner.ts'

const channels=[{track:1,selected:false,volume:-6},{track:2,selected:true,volume:-3}]
const snapshot={channels,inventory:[]}
const edit=s=>localEdit(s,channels)
const phrase='把第一轨改名为主唱，颜色改成蓝色'
const steps=[{op:'rename',track:1,name:'主唱'},{op:'color',track:1,hex:'#3b82f6'}]
test('local multi-edit resolves once, selected track and relative gain use snapshot',()=>{
    assert.deepEqual(edit(phrase).steps,steps)
    assert.deepEqual(edit('请帮我将第一条音轨命名为“主唱”，再把当前轨道的音量降低 3 dB，并把第二轨声像设为左25%！').steps,
        [steps[0],{op:'volume',track:2,value:-6},{op:'panning',track:2,value:-0.25}])
    assert.equal(ordinal('二十三'),23)
    assert.equal(localMixer('取消全部独奏'),true)
    assert.equal(localMixer('不要静音第一轨'),false)
})
test('no partial local execution or guessing',()=>{
    for(const text of ['如何'+phrase, '别'+phrase,phrase+'吗',phrase+'，然后加点混响','第一轨改名为主唱并删除其他轨','改名为主唱','第一轨颜色改成雾色']){
        assert.equal(edit(text),undefined,text)
    }
    for(const text of [phrase+'，第三轨独奏',phrase+'，再改名为和声','第二轨提高20分贝'])assert.throws(()=>edit(text))
    for(const text of ['母线混响','第2轨自动化','第1轨生成midi','选区音量'])assert.equal(eligibleForPlanner(text,snapshot),false)
})
const start={type:'session',sessionId:'a'.repeat(32)}
const call={type:'client_tool_call',tool:'daw_edit',callId:'turn-'+'b'.repeat(32),steps}
const done={type:'turn_done',finishCode:'completed'}
function stream(...events){
    const data=new TextEncoder().encode(events.map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join(''))
    return new Response(new ReadableStream({start(c){
        for(let i=0;i<data.length;i+=7)c.enqueue(data.slice(i,i+7))
        c.close()
    }}),{headers:{'Content-Type':'text/event-stream'}})
}
const signal=new AbortController().signal
test('chunked planning proposals require completion, allowed tools, correct target and valid fields',async()=>{
    assert.deepEqual((await readPlan(stream(start,call,done),signal,2)).steps,steps)
    for(const events of [[start,call],[start,call,call,done],[start,call,{type:'turn_error'}],[call,done],
        [start,{...call,tool:'music'},done],[start,{...call,steps:[{...steps[0],foo:1}]},done],
        [start,{...call,steps:[{...steps[0],track:3}]},done],[start,{...call,steps:[{op:'delete',track:1}]},done]])
        await assert.rejects(readPlan(stream(...events),signal,2))
    await assert.rejects(readPlan(stream(start,call,done),signal,2,2))
})
test('negotiate before sending, receipt at most once, stale identity and no retries after submit',async t=>{
    let uid='fake',enabled=false,fail=false,checks=0
    globalThis.location={origin:'https://test0629.flowtu.cn'}
    globalThis.localStorage={getItem:k=>k==='flowtu_go_jwt'?uid:null}
    const requests=[]
    t.mock.method(globalThis,'fetch',async (path,init)=>{
        if(path==='/api/agent/healthz'){checks++;return new Response('{}',{status:enabled===null?503:200,headers:enabled?{'X-Studio-Planner':'1'}:{}})}
        requests.push(JSON.parse(init.body))
        if(path==='/api/agent/tool-results')return new Response('{}')
        assert.equal(path,'/api/agent/chat')
        if(fail)throw Error('disconnect')
        return stream(start,call,done)
    })
    const planner=createOlaPlanner(),plan=()=>planner.plan(phrase,snapshot,signal)
    assert.equal(await plan(),undefined)
    assert.equal(requests.length,0)
    enabled=null
    await assert.rejects(plan(),/无法连接/)
    assert.equal(requests.length,0)
    enabled=true
    const result=await plan()
    assert.equal(requests[0].scene,'studio')
    assert.equal(requests[0].message,undefined)
    result.receipt(false);result.receipt(true)
    assert.equal(requests.length,2)
    assert.equal(requests[1].status,'rejected')
    await plan()
    assert.equal(checks,3)
    assert.equal(requests[2].sessionId,start.sessionId)
    uid='different'
    assert.equal(result.valid(),false)
    fail=true
    await assert.rejects(plan(),/disconnect/)
    assert.equal(requests.length,4)
    assert.equal(requests[3].sessionId,undefined)
})
