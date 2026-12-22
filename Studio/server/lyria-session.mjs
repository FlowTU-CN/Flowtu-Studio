import {lyriaRequest} from './lyria-transport.mjs'
import {createHash, randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

const base='https://generativelanguage.googleapis.com/v1beta/'
export const recipient=new URL(base).host
export const fail=(status,message)=>Object.assign(new Error(message),{status})

// Only opaque, session-bound handles cross the local API. Cloud IDs and entire
// signed Audio Parts stay here and are never part of a shared DAW project.
export function branchCache({now=Date.now,limit=160*1024**2}={}) {
    const entries=new Map()
    const lifetime=8*3600_000
    let total=0,timer
    const remove=id=>{
        total-=entries.get(id)?.size??0
        entries.delete(id)
    }
    const prune=()=>{
        const time=now()
        for(const [id,item] of entries)if(item.expires<=time)remove(id)
        if(!entries.size&&timer){clearInterval(timer);timer=undefined}
    }
    return {
        owner(session,secret){
            if(!session)throw fail(403,'续编需要有效的本地会话。')
            return createHash('sha256').update(JSON.stringify([session,secret])).digest('hex')
        },
        remember(owner,history,result,audio,duration,parentHandle){
            const id=history==='cloud'&&typeof result?.id==='string'?result.id:undefined
            const part=history==='signed'&&audio?.thoughtSignature?audio:undefined
            if(!id&&!part)return
            const size=part?Buffer.byteLength(JSON.stringify(part)):Buffer.byteLength(id)
            if(size>limit)return
            prune()
            // Multiple stems are requested separately from the same parent.
            // Prefer keeping that source if two long WAVs cannot fit together.
            if(size+(entries.get(parentHandle)?.size??0)>limit)return
            for(const handle of entries.keys()){
                if(entries.size<32&&total+size<=limit)break
                if(handle!==parentHandle)remove(handle)
            }
            const handle=randomUUID()
            entries.set(handle,{owner,history,duration,id,part,size,expires:now()+lifetime})
            total+=size
            timer??=setInterval(prune,60_000).unref()
            return handle
        },
        get(owner,handle){
            prune()
            const item=entries.get(handle)
            if(!item||item.owner!==owner)throw fail(410,'续编版本失效或密钥已切换，请重新选择音源。')
            // Refresh the eviction order only after checking ownership. Reading
            // a handle never extends the absolute lifetime of a signed part.
            entries.delete(handle)
            entries.set(handle,item)
            return item
        }
    }
}

export function protocol(message,history,source,parent,hifi){
    if(history==='signed'){
        const parts=parent?[parent.part,{text:message}]:[{text:message}]
        if(source)parts.push({inlineData:{mimeType:source.mimeType,data:source.data}})
        const payload={contents:[{parts}]}
        if(hifi)payload.generationConfig={responseFormat:{audio:{mimeType:'AUDIO_WAV'}}}
        return payload
    }
    const input=source?[{type:'text',text:message},{type:'audio',mime_type:source.mimeType,data:source.data}]:message
    const payload={model:'lyria-4',input,store:history==='cloud'}
    if(parent)payload.previous_interaction_id=parent.id
    if(hifi)payload.response_format={type:'audio',mime_type:'audio/wav'}
    return payload
}

function checkResponse(status,result,uploaded) {
    const candidate=result?.candidates?.[0]
    const reason=[candidate?.finishReason,result?.promptFeedback?.blockReason,result?.error?.status,result?.error?.code,
        ...[result?.error?.details,result?.errors].flatMap(list=>Array.isArray(list)?list.map(e=>e?.reason||e?.code):[])].join(' ').toUpperCase()
    if(/API_KEY_INVALID|API_KEY_EXPIRED|UNAUTHENTICATED/.test(reason)||status===401)
        throw fail(401,'Lyria 密钥无效或已过期，请在模型设置中更新。')
    if(status===429)throw fail(429,'Lyria 本次额度不足或请求过于频繁，请检查用量。')
    if(status===402||status===403)throw fail(status,'Lyria 未授权，请检查密钥、区域与付费层级。')
    if(status===404)throw fail(404,'Lyria 模型或续编版本不可用，请核对权限和版本有效期。')
    if(/RECITATION/.test(reason))throw fail(422,'Lyria 未通过相似性检查，请更换素材或改写描述。')
    // A signed song can contain vocals. A generic block on that song (or a
    // text-only request) is not evidence of a rejected microphone recording.
    if(uploaded&&/PROHIBITED/.test(reason))
        throw fail(422,'Lyria 拒绝了该内容。请检查参考是否包含人声、说话或哼唱。')
    if(/PROHIBITED|SAFETY|BLOCKLIST|CONTENT_BLOCKED/.test(reason)||result?.promptFeedback?.blockReason)
        throw fail(422,'Lyria 未通过内容检查，请核对指令与素材。未自动重试。')
    if(status===413)throw fail(413,'Lyria 拒绝了过大的请求，请缩短参考音频。')
    if(status===400)throw fail(400,'Lyria 未接受本次请求，请检查指令、器乐参考和续编版本。')
    if(status<200||status>=300||!result||result.error||result.errors?.length||candidate?.finishReason&&candidate.finishReason!=='STOP')
        throw fail(502,'Lyria 未能完成本次请求，请核对用量后再试。')
}

export async function sendLyria(post,secret,payload,history,signal){
    const signed=history==='signed'
    const uploaded=signed?payload.contents[0].parts.some(p=>p.inlineData&&!p.thoughtSignature)
        :Array.isArray(payload.input)&&payload.input.some(p=>p.type==='audio')
    const path=signed?'models/lyria-4:generateContent':'interactions'
    const headers={'content-type':'application/json','x-goog-api-key':secret}
    if(!signed)headers['Api-Revision']='2026-05-20'
    const send=async(url,options)=>{
        signal?.throwIfAborted()
        const reply=await lyriaRequest(post,base+url,{...options,redirect:'error',headers,signal})
        const result=await reply.json().catch(()=>null)
        checkResponse(reply.status,result,uploaded)
        return result
    }
    // Never retry a billable POST. A stored Interaction can be read again.
    let result=await send(path,{method:'POST',body:JSON.stringify(payload)})
    if(signed)return result
    const id=result.id
    for(let n=0;['queued','in_progress'].includes(result.status);n++){
        if(history!=='cloud'||!id||n>=60)throw fail(504,'Lyria 仍在处理，未重复生成。请先核对用量。')
        await wait(Math.min(1000*2**n,5000),undefined,{signal})
        result=await send('interactions/'+encodeURIComponent(id),{method:'GET'})
    }
    if(result.status&&result.status!=='completed')throw fail(502,'Lyria 任务未完成，工程未改变。')
    return result
}
