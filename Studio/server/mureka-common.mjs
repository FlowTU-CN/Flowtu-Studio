import {execFile} from 'node:child_process'
import {createHmac} from 'node:crypto'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir,homedir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {readFileSync} from 'node:fs'
import {fail} from './lyria-session.mjs'

export const recipient='api.mureka.cn'
const limit=10*1024**2
const invalidAudio=()=>fail(400,'Mureka 需要可读取的 MP3、M4A 或 WAV 文件。')

export function readMurekaKey(){
    const env=process.env.FLOWTU_MUREKA_KEY?.trim()
    if(env)return env
    try{return readFileSync(join(homedir(),'.config/flowtu-workbench/mureka.key'),'utf8').trim()}catch{return ''}
}
export function murekaKey(readKey,ctx){
    return ctx?.secret?.trim()||(ctx?.sessionOnly?'':readKey())
}

// WAVs include rendered timeline selections. Convert a temporary copy on the Mac.
// Never pass caller-controlled filenames, file URLs or additional options to afconvert.
async function encodeWav(bytes,signal){
    if(process.platform!=='darwin')throw fail(415,'此设备无法转换 WAV，请选择 MP3 或 M4A。')
    const dir=await mkdtemp(join(tmpdir(),'flowtu-stem-'))
    const input=join(dir,'selection.wav'),output=join(dir,'selection.m4a')
    try{
        await writeFile(input,bytes,{mode:0o600,signal})
        await promisify(execFile)('/usr/bin/afconvert',['-f','m4af','-d','aac@44100','-b','176000',input,output],{signal,timeout:60000})
        return await readFile(output,{signal})
    }catch{
        signal?.throwIfAborted()
        throw fail(415,'本机无法转换此 WAV，请改用 MP3 或 M4A。')
    }finally{await rm(dir,{recursive:true,force:true})}
}
export function sourceInput(reference,key){
    const {mimeType,data}=reference??{}
    if(typeof data!=='string'||!data)throw invalidAudio()
    if(data.length>Math.ceil(limit/3)*4)throw fail(413,'送往 Mureka 的音频不能超过 10 MB。')
    const raw=Buffer.from(data,'base64')
    if(raw.length>limit||raw.toString('base64')!==data)throw invalidAudio()
    if(!['audio/mpeg','audio/mp4','audio/wav'].includes(mimeType))throw invalidAudio()
    const id=createHmac('sha256',key).update(mimeType).update('\0').update(raw).digest('hex')
    return {id,mimeType,raw}
}
export async function prepare({mimeType,raw},signal){
    const {Input,BufferSource,MP3,MP4,WAVE}=await import('mediabunny')
    const format=mimeType==='audio/mpeg'?MP3:mimeType==='audio/mp4'?MP4:mimeType==='audio/wav'?WAVE:null
    if(!format)throw invalidAudio()
    const input=new Input({source:new BufferSource(raw),formats:[format]})
    let duration
    try{
        if(!await input.getPrimaryAudioTrack()||await input.getPrimaryVideoTrack())throw invalidAudio()
        duration=await input.computeDuration()
    }catch{throw invalidAudio()}finally{input.dispose()}
    if(!Number.isFinite(duration)||duration<2.999||duration>307.08)throw fail(400,'音乐工作台支持 3 至 307 秒音频。')
    const bytes=format===WAVE?await encodeWav(raw,signal):raw
    if(bytes.length>limit)throw fail(413,'转换后的音频超过 10 MB，请缩短选区。')
    return {duration,bytes,ext:format===MP3?'mp3':'m4a'}
}
export const oversized=Symbol('oversized')
export async function readLimited(res,max,onChunk){
    if(!res.body)return Buffer.alloc(0)
    const length=Number(res.headers.get('content-length'))
    if(length>max){await res.body.cancel().catch(()=>{});throw oversized}
    const chunks=[]
    let size=0
    for await(const chunk of res.body){
        size+=chunk.length
        if(size>max)throw oversized
        chunks.push(chunk)
        onChunk?.(size,length)
    }
    return Buffer.concat(chunks,size)
}
export const transient=new Set([408,429,500,502,503,504,'EAI_AGAIN','ECONNRESET','EPIPE','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET','TimeoutError'])
