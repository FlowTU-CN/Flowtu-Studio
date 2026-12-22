import {randomBytes} from 'node:crypto'

export class SunoError extends Error {
    constructor(status,message){super(message);this.status=status}
}
export function ensure(test,status,message){if(!test)throw new SunoError(status,message)}
export const opaque=()=>randomBytes(32).toString('base64url')
export const api='https://api.suno.com'
export const mcplink=api+'/mcp'
export const authBase='https://studio-api-prod.suno.com/api/v2/external/oauth'
export const clipId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(id)
export const invalid='Suno 返回的数据无法识别，请核对任务状态，避免重复扣费。'

export async function limited(stream,max,signal){
    const chunks=[]
    let size=0
    if(stream)for await(const raw of stream){
        signal?.throwIfAborted()
        size+=raw.length
        ensure(size<=max,413,'Suno 请求或响应过大，已停止传输。')
        chunks.push(raw)
    }
    return Buffer.concat(chunks)
}
export async function jsonBody(res,signal){
    const data=await limited(res.body,1024*1024,signal)
    try{return JSON.parse(data.toString('utf8'))}catch{throw new SunoError(502,invalid)}
}
export function providerError(status,code){
    if(status===401||code==='unauthorized')return new SunoError(401,'Suno 凭证无效或已过期，请重新授权或检查平台 Key。')
    if(status===402||code==='insufficient_credits')return new SunoError(402,'Suno 额度不足，请在 Suno 检查可用额度。')
    if(status===403||code==='forbidden'||code==='feature_not_on_plan')return new SunoError(403,'Suno 未开放该功能，请检查账号套餐与授权范围。')
    if(status===429||['rate_limited','quota_exceeded','concurrency_limit_exceeded'].includes(code))return new SunoError(429,'Suno 已达到当前限额，稍后再试。')
    if(status===400||code==='invalid_request')return new SunoError(400,'Suno 未接受这些参数，请检查生成描述或平台权限。')
    return new SunoError(502,'Suno 未完成请求，请先检查曲库与额度，避免重复提交。')
}
export async function checkResponse(res){
    if(!res.ok){
        await res.body?.cancel().catch(()=>{})
        throw providerError(res.status)
    }
}
// No network call to an endpoint supplied by an agent, user, or arbitrary redirect.
export const send=(fetcher,url,options={})=>fetcher(url,{...options,redirect:'error',credentials:'omit',cache:'no-store'})

const cdn=/^(?:(?:cdn[a-z0-9-]*|downloads?|audio)\.)?suno\.(?:ai|com)$/
export async function downloadAudio(fetcher,source,signal){
    let link=source
    for(let i=0;i<4;i++){
        signal.throwIfAborted()
        ensure(typeof link==='string'&&link.length<8192&&URL.canParse(link),502,invalid)
        const url=new URL(link)
        ensure(url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&!url.hash&&
            (cdn.test(url.hostname)||url.hostname==='api.suno.com'&&/^\/v0\/audio\/[\w-]+\/download\/?$/.test(url.pathname))&&
            !/\/(?:stream|preview)(?:\/|$)/i.test(decodeURIComponent(url.pathname)),502,'Suno 未返回可信下载地址。')
        // Do not forward Authorization, cookies, or any local header to a media CDN.
        const res=await fetcher(url.href,{method:'GET',signal,credentials:'omit',redirect:'manual',cache:'no-store',headers:{accept:'audio/*, application/octet-stream'}})
        if([301,302,303,307,308].includes(res.status)){
            await res.body?.cancel()
            const location=res.headers.get('location')
            ensure(location,502,invalid)
            link=new URL(location,url).href
            continue
        }
        await checkResponse(res)
        const max=80*1024*1024
        const type=(res.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()
        if(res.status!==200||Number(res.headers.get('content-length'))>max||
            !/^(?:audio\/(?:mpeg|mp3|wav|x-wav|wave|vnd\.wave)|application\/octet-stream)?$/.test(type)){
            await res.body?.cancel()
            throw new SunoError(502,'Suno 音频格式或大小无法导入。')
        }
        const bytes=await limited(res.body,max,signal)
        const wav=bytes.toString('latin1',0,4)==='RIFF'&&bytes.toString('latin1',8,12)==='WAVE'
        const mp3=bytes.toString('latin1',0,3)==='ID3'||bytes[0]===255&&(bytes[1]&0xe0)===0xe0
        ensure(bytes.length>44&&(wav||mp3),502,'Suno 没有返回可导入的 WAV 或 MP3。')
        return {bytes,mime:wav?'audio/wav':'audio/mpeg'}
    }
    throw new SunoError(502,'Suno 音频下载重定向过多。')
}

