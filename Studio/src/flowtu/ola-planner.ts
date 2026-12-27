import {platformFetch,portalSession} from './studio-transport.mjs'
import type {DawPlan,toolSnapshot} from './StudioDawTools'

// 新链路只接受可在普通轨上执行的操作，专业参数、MIDI、自动化、母线和创作继续使用原有路径。
type Snapshot=ReturnType<typeof toolSnapshot>
const fields:Record<string,string>={
    rename:'name',color:'hex',mute:'value',solo:'value',volume:'value',panning:'value',eq:'hz db q',
    compressor:'threshold ratio attack release makeup',reverb:'wet decay',delay:'wet feedback',maximizer:'threshold'
}
const titles:Record<string,string>={rename:'改名',color:'颜色',volume:'音量 dB',panning:'声像',mute:'静音',solo:'独奏',eq:'均衡器',compressor:'压缩器',reverb:'混响',delay:'延迟',maximizer:'最大化器'}
const labels:Record<string,string>={hz:'频率 Hz',db:'增益 dB',q:'Q',threshold:'阈值 dB',ratio:'压缩比',attack:'起音 ms',release:'释放 ms',makeup:'补偿 dB',wet:'湿声 dB',decay:'衰减系数',feedback:'反馈'}
const invalid='未收到完整、有效的编辑方案，工程未改动。'
export function eligibleForPlanner(text:string,s:Snapshot){
    return s.channels.length>0&&!s.range&&(s.destination===undefined||s.destination>0)&&
        !/主输出|母线|master|自动化|渐变|渐强|渐弱|淡入|淡出|包络|选区|小节|插件|滤波器|合成器|振荡器|旁通|发送|干湿|midi|automation|ramp|airwindows|de.?ess|磁带|削波|门限|阈值|衰减时间|混响时间|音符|歌词|录音|分轨|生成|编曲/i.test(text)&&
        /轨|通道|推子|音量|声像|压缩|均衡|混响|延迟|静音|独奏|改名|颜色|track|volume|reverb|compressor|\beq\b/i.test(text)
}
function validateSteps(raw:unknown,max:number,dest?:number){
    if(!Array.isArray(raw)||!raw.length||raw.length>128)throw Error(invalid)
    const seen=new Set<string>()
    for(const step of raw){
        const {op,track}=step??{}
        if(typeof op!=='string'||!Object.hasOwn(fields,op)||!Number.isInteger(track)||track<1||track>max||dest!==undefined&&dest!==track)throw Error(invalid)
        const args=fields[op].split(' '),key=track+'/'+op
        if(Object.keys(step).length!==args.length+2||seen.has(key))throw Error(invalid)
        seen.add(key)
        for(const k of args){
            const v=step[k]
            if(k==='name'?typeof v!=='string'||!v.trim()||v.length>96||/[\p{Cc}\p{Cf}]/u.test(v):
                k==='hex'?typeof v!=='string'||!/^#[a-f0-9]{6}$/i.test(v):
                op==='mute'||op==='solo'?typeof v!=='boolean':!Number.isFinite(v))throw Error(invalid)
        }
    }
    return raw as DawPlan['steps']
}
export function previewSteps(steps:DawPlan['steps']){
    return steps.map(s=>{
        if(s.op==='midi')throw Error(invalid)
        const values=Object.entries(s).filter(([k])=>k!=='op'&&k!=='track')
        return '第 '+s.track+' 轨 · '+titles[s.op]+' '+values.map(([k,v])=>
            (labels[k]?labels[k]+' ':'')+(typeof v==='boolean'?v?'开':'关':
                s.op==='panning'&&typeof v==='number'?v===0?'居中':(v<0?'左':'右')+Number((Math.abs(v)*100).toFixed(2))+'%':String(v))).join(' / ')
    }).join('\n')
}

// 只能在 turn_done 后采用完整的一批提案，半包、重复事件、错误及未知事件均不能执行。
export async function readPlan(response:Response,signal:AbortSignal,count:number,destination?:number){
    if(!response.ok){
        const error=await response.json().catch(()=>null)
        throw Error(error?.message||'规划服务异常，工程未改动。')
    }
    if(!response.body||!response.headers.get('content-type')?.includes('text/event-stream'))throw Error(invalid)
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
    let pending='',sessionId='',callId='',advice='',size=0
    let steps:DawPlan['steps']|undefined
    try{
        for(;;){
            const chunk=await reader.read()
            signal.throwIfAborted()
            if(chunk.done)throw Error(invalid)
            size+=chunk.value.length
            if(size>128*1024)throw Error(invalid)
            pending+=chunk.value
            const events=pending.split(/\r?\n\r?\n/)
            pending=events.pop()!
            for(const event of events){
                if(!event||event.startsWith(':'))continue
                if(!event.startsWith('data:'))throw Error(invalid)
                const item=JSON.parse(event.slice(5))
                if(item.type==='turn_error')throw Error(item.message||invalid)
                if(item.type==='session'&&!sessionId&&/^[0-9a-f]{32}$/.test(item.sessionId)){sessionId=item.sessionId;continue}
                if(!sessionId)throw Error(invalid)
                if(count>0&&item.type==='tool_start'&&item.tool==='daw_edit')continue
                if(item.type==='delta'&&!steps&&typeof item.delta==='string'){advice+=item.delta;continue}
                if(count>0&&item.type==='client_tool_call'&&!steps&&!advice&&item.tool==='daw_edit'&&/^turn-[a-f0-9]{32}$/.test(item.callId)){
                    steps=validateSteps(item.steps,count,destination)
                    callId=item.callId
                    continue
                }
                if(item.type==='turn_done'&&item.finishCode==='completed'&&(steps||advice.trim()))return {sessionId,steps,callId,advice}
                throw Error(invalid)
            }
        }
    }finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
}

export function createOlaPlanner(){
    let sessionId='',dialogueId='',owner:string|null=null,available=false,chatAvailable=false
    function clear(){sessionId=dialogueId='';owner=null;available=chatAvailable=false}
    async function negotiate(signal:AbortSignal,chat:boolean){
        const token=portalSession()
        if(!token)return
        try{if(localStorage.getItem('studio.ola.agent')==='off')return}catch{return}
        // 仅在发出用户指令之前协商。旧站没有能力头时沿用原链路，提交后绝不切换模型重试。
        if(owner!==token)clear()
        if(!owner){
            const status=await fetch('/api/agent/healthz',{mode:'same-origin',redirect:'error',cache:'no-store',
                signal:AbortSignal.any([signal,AbortSignal.timeout(3000)])}).catch(()=>null)
            signal.throwIfAborted()
            // 连接异常时不能偷偷改走自动执行的旧接口。只有健康的旧服务才走兼容路径。
            if(!status?.ok)throw Error(chat?'暂时无法连接 OLA，工程未改动。':'暂时无法连接编辑规划服务，工程未改动。')
            if(portalSession()!==token)throw Error('登录已变化，请重新提交。')
            available=status.headers.get('X-Studio-Planner')==='1'
            chatAvailable=status.headers.get('X-Studio-Chat')==='1'
            owner=token
        }
        return (chat?chatAvailable:available)?token:undefined
    }
    // 问答与待回执的编辑方案使用不同会话。零轨道读取器只接受纯文字事件。
    async function chat(text:string,summary:string|undefined,signal:AbortSignal){
        const token=await negotiate(signal,true)
        if(!token)return
        if(token!==portalSession()||owner!==token)throw Error('登录已变化，请重新提交。')
        const response=await platformFetch('/api/agent/chat',{method:'POST',signal,
            headers:{'Content-Type':'application/json',Accept:'text/event-stream'},
            body:JSON.stringify({scene:'studio',sessionId:dialogueId||undefined,studio:{version:1,mode:'chat',prompt:text,summary}})})
        if([400,401,404].includes(response.status))dialogueId=''
        const result=await readPlan(response,signal,0)
        signal.throwIfAborted()
        if(token!==portalSession()||owner!==token||dialogueId&&result.sessionId!==dialogueId)throw Error('登录或会话已变化，请重新提交。')
        dialogueId=result.sessionId
        return result.advice
    }
    async function plan(text:string,s:Snapshot,signal:AbortSignal){
        if(!eligibleForPlanner(text,s))return
        const token=await negotiate(signal,false)
        if(!token)return
        if(token!==portalSession()||owner!==token)throw Error('登录已变化，请重新提交。')
        const channels=s.channels.map((c,i)=>({...c,matched:s.inventory[i]?.matched}))
        const headers={'Content-Type':'application/json',Accept:'text/event-stream'}
        const response=await platformFetch('/api/agent/chat',{method:'POST',signal,headers,body:JSON.stringify({
            scene:'studio',sessionId:sessionId||undefined,studio:{version:1,prompt:text,channels,destination:s.destination}
        })})
        if(response.status===400)clear()
        const result=await readPlan(response,signal,channels.length,s.destination)
        if(token!==portalSession()||owner!==token||sessionId&&result.sessionId!==sessionId)throw Error('登录或会话已变化，请重新提交。')
        sessionId=result.sessionId
        let sent=false
        const valid=()=>portalSession()===token&&owner===token&&sessionId===result.sessionId
        function receipt(applied:boolean){
            if(!valid()||sent||!result.callId)return
            sent=true
            const body=JSON.stringify({sessionId,callId:result.callId,status:applied?'applied':'rejected'})
            void platformFetch('/api/agent/tool-results',{method:'POST',body,keepalive:true,signal:AbortSignal.timeout(8000),
                headers:{'Content-Type':'application/json'}}).catch(()=>{})
        }
        return {...result,receipt,valid}
    }
    return {plan,chat,clear}
}
