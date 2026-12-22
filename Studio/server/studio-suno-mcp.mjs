import {mcplink,invalid,send,ensure,SunoError,providerError,checkResponse,jsonBody} from './studio-suno-common.mjs'

const supported=['2025-11-25','2025-06-18','2025-03-26']
const allow=new Set(['audio-create','audio-wait','audio-retrieve','audio-download'])
const incompatible='Suno 当前未提供兼容的生成和查询工具，请在 Suno 检查账号权限。'
const isObject=x=>x&&typeof x==='object'&&!Array.isArray(x)

// Streamable HTTP can return a JSON-RPC response or an SSE stream carrying it.
// Ignore notifications and nested server requests. Never give an upstream server host tools.
async function events(res,id,signal){
    const reader=res.body?.getReader()
    ensure(reader,502,invalid)
    const decoder=new TextDecoder()
    let raw='',bytes=0
    try{
        for(;;){
            signal.throwIfAborted()
            const item=await reader.read()
            bytes+=item.value?.length??0
            ensure(bytes<1024*1024,502,invalid)
            raw+=decoder.decode(item.value,{stream:!item.done})
            const chunks=raw.split(/\r?\n\r?\n/)
            raw=item.done?'':chunks.pop()
            for(const chunk of chunks){
                const data=chunk.split(/\r?\n/).filter(line=>line.startsWith('data:'))
                    .map(line=>line.slice(5).trimStart()).join('\n')
                if(!data)continue
                let message
                try{message=JSON.parse(data)}catch{continue}
                if(message?.id===id&&message?.jsonrpc==='2.0'&&!message.method)return message
            }
            if(item.done)throw new SunoError(502,invalid)
        }
    }finally{await reader.cancel().catch(()=>{})}
}

function unpack(result){
    const content=result?.structuredContent
    if(isObject(content))return content
    // MCP servers may send a text version of the object with a short explanatory note.
    for(const part of result?.content??[]){
        if(part.type!=='text'||typeof part.text!=='string')continue
        const text=part.text.trim()
        const start=text.indexOf('{'),end=text.lastIndexOf('}')
        if(start<0||end<start)continue
        try{
            const candidate=JSON.parse(text.slice(start,end+1))
            if(isObject(candidate))return candidate
        }catch{/* Read another content item, never guess an id or URL. */}
    }
}
const accepts=(schema,key)=>Object.hasOwn(schema?.properties??{},key)
const canCall=(schema,keys)=>schema&&Array.isArray(schema.required??[])&&
    (schema.required??[]).every(k=>keys.includes(k))&&keys.every(k=>accepts(schema,k))

export async function openMcp({token,fetcher,signal}){
    let id=0,version=supported[0],sessionId
    async function rpc(method,params,notify=false){
        signal.throwIfAborted()
        const headers={accept:'application/json, text/event-stream','content-type':'application/json',
            authorization:'Bearer '+token}
        if(id>0)headers['MCP-Protocol-Version']=version
        if(sessionId)headers['Mcp-Session-Id']=sessionId
        const request={jsonrpc:'2.0',method,params,...(!notify?{id:++id}:{})}
        const res=await send(fetcher,mcplink,{method:'POST',signal,headers,body:JSON.stringify(request)})
        await checkResponse(res)
        if(method==='initialize'){
            const sid=res.headers.get('mcp-session-id')
            if(sid){
                ensure(/^[\x21-\x7e]{1,512}$/.test(sid),502,invalid)
                sessionId=sid
            }
        }
        if(notify){await res.body?.cancel();return}
        const response=res.headers.get('content-type')?.startsWith('text/event-stream')?
            await events(res,id,signal):await jsonBody(res,signal)
        ensure(response?.jsonrpc==='2.0'&&response.id===id&&!response.method,502,invalid)
        if(response.error)throw providerError(response.error.code,response.error?.data?.code)
        ensure(isObject(response.result),502,invalid)
        return response.result
    }
    const server=await rpc('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'flowtu-studio',version:'1.0.0'}})
    ensure(supported.includes(server.protocolVersion),502,'Suno 的 MCP 版本已更新，请升级连接器。')
    version=server.protocolVersion
    await rpc('notifications/initialized',{},true)
    const tools=new Map()
    let cursor
    for(let page=0;page<6;page++){
        const list=await rpc('tools/list',cursor?{cursor}:{})
        ensure(Array.isArray(list.tools),502,invalid)
        for(const t of list.tools){
            if(allow.has(t?.name)&&isObject(t.inputSchema)&&isObject(t.inputSchema.properties))tools.set(t.name,t.inputSchema)
        }
        if(!list.nextCursor)break
        cursor=list.nextCursor
        ensure(typeof cursor==='string'&&cursor.length<4096,502,invalid)
    }
    async function call(name,args){
        ensure(allow.has(name)&&canCall(tools.get(name),Object.keys(args)),502,incompatible)
        const reply=await rpc('tools/call',{name,arguments:args})
        const obj=unpack(reply)
        if(reply.isError)throw providerError(obj?.http_status,obj?.code)
        ensure(obj,502,invalid)
        return obj
    }
    const create=tools.get('audio-create'),wait=tools.get('audio-wait'),retrieve=tools.get('audio-retrieve')
    const multi=accepts(wait,'ids'),until=accepts(wait,'until')
    const checkArgs=[multi?'ids':'id',...(until?['until']:[])]
    const useWait=canCall(wait,checkArgs)
    const canGenerate=accepts(create,'description')&&(useWait||canCall(retrieve,['id']))
    const download=tools.get('audio-download')
    // Older tools without an explicit opt-in must not be allowed to spend a credit.
    const canDownload=accepts(download,'id')&&accepts(download,'confirm')&&
        download.properties.confirm?.default!==true&&!download.required?.includes('confirm')
    return {
        canGenerate,canDownload,
        async generate({description,instrumental,duration,requestId}){
            ensure(canGenerate,502,incompatible)
            const args={description}
            const limit=create.properties.description.maxLength??3000
            ensure(description.length<=limit,400,'说明过长，请缩短 Suno 生成描述。')
            if(accepts(create,'instrumental'))args.instrumental=instrumental
            if(duration&&accepts(create,'duration')){
                const prop=create.properties.duration
                const low=Math.max(1,Number(prop.minimum??15)),high=Math.min(360,Number(prop.maximum??360))
                if(Number.isInteger(low)&&Number.isInteger(high)&&low<=high)args.duration=Math.max(low,Math.min(high,Math.ceil(duration)))
            }
            if(accepts(create,'idempotency_key'))args.idempotency_key=requestId
            return call('audio-create',args)
        },
        async wait(ids){
            if(!useWait)return call('audio-retrieve',{id:ids[0]})
            return call('audio-wait',{...(multi?{ids:ids.slice(0,4)}:{id:ids[0]}),...(until?{until:'complete'}:{})})
        },
        async download(id,confirm){
            ensure(canDownload,403,'Suno 当前没有授予音频下载权限。')
            const args={id}
            if(accepts(download,'format'))args.format='mp3'
            if(confirm)args.confirm=true
            return call('audio-download',args)
        }
    }
}

