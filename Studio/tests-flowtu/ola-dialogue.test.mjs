import test from 'node:test'
import assert from 'node:assert/strict'
import {dialogueMode} from '../src/flowtu/ola-dialogue.ts'
import {createOlaPlanner} from '../src/flowtu/ola-planner.ts'

test('问候和工程咨询不抢占创作、分析、专业编辑与追问',()=>{
    for(const text of ['你好','你好呀！','OLA，你好','hello','Hi OLA','谢谢','你是谁','你能做什么','你能帮我做什么？','我叫小禾，喜欢爵士，请叫我的名字跟我打个招呼。','我刚才说我喜欢什么音乐？','详细说说','你还记得我叫什么吗','什么是混响？','如何写一段钢琴旋律？'])assert.equal(dialogueMode(text),'chat',text)
    for(const text of ['这首歌适合什么风格','当前选区怎么样？','What style fits this song?'])assert.equal(dialogueMode(text),'project',text)
    for(const text of ['你好，把第一轨静音','播放','撤销','简单一点','匹配音色','轨道混音','写一段贝斯','生成一首歌','分析和声','校准速度','你好，帮我加一个贝斯','能帮我写一段钢琴吗？','把第1轨改成蓝色','把第二轨音量降低3dB，再给第三轨加混响','来一段爵士乐','写一段 MIDI','请把主唱转成 MIDI','Remix','给我拆分鼓组','Can you make a song?'])assert.equal(dialogueMode(text),undefined,text)
})

test('空工程纯文字续聊、账号隔离、清空、旧服务和异常不重放',async t=>{
    let id='a'.repeat(32),token='A',mode='chat',requests=[]
    const planner=createOlaPlanner(),signal=new AbortController().signal
    const send=()=>planner.chat('你好',undefined,signal)
    const globals=['location','localStorage','fetch']
    const saved=globals.map(k=>Object.getOwnPropertyDescriptor(globalThis,k))
    t.after(()=>globals.forEach((k,i)=>{if(saved[i])Object.defineProperty(globalThis,k,saved[i]);else delete globalThis[k]}))
    Object.defineProperty(globalThis,'location',{value:{origin:'https://test0629.flowtu.cn'},configurable:true})
    Object.defineProperty(globalThis,'localStorage',{value:{getItem:k=>k==='flowtu_go_jwt'?token:null},configurable:true})
    globalThis.fetch=async (path,o)=>{
        if(path==='/api/agent/healthz')return new Response('{}',{headers:mode==='old'?{}:{'X-Studio-Chat':'1','X-Studio-Planner':'1'}})
        assert.equal(path,'/api/agent/chat')
        requests.push(JSON.parse(o.body))
        if(mode==='error')return Response.json({message:'失败'},{status:502})
        let events=[{type:'session',sessionId:id},{type:'delta',delta:'你好呀'},{type:'turn_done',finishCode:'completed'}]
        if(mode==='tool')events[1]={type:'tool_start',tool:'daw_edit'}
        if(mode==='cut')events.pop()
        return new Response(events.map(x=>'data: '+JSON.stringify(x)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}})
    }
    assert.equal(await send(),'你好呀')
    assert.deepEqual(requests[0],{scene:'studio',studio:{version:1,prompt:'你好',mode:'chat'}})
    await send();assert.equal(requests[1].sessionId,id)
    token='B';id='b'.repeat(32);await send();assert.equal(requests[2].sessionId,undefined)
    planner.clear();await send();assert.equal(requests[3].sessionId,undefined)
    for(mode of ['error','cut','tool'])await assert.rejects(send())
    mode='old';planner.clear();assert.equal(await send(),undefined)
    assert.equal(requests.length,7)
})
