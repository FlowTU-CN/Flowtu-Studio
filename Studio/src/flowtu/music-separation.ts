import {musicEndpoint, platformFetch} from './studio-transport.mjs'
import type {MusicReference,MusicStatus} from './generation-audio'
import type {SeparationOptions} from './studio-creation'

export const lyriaParts=['Drums','Bass','Guitar','Keys','Strings','Synth','Brass','Woodwinds','Percussion'] as const
// The remote gateway does not forward this header, including for owner sessions.
export const localStemHeaders={'X-FlowTU-Local-Stems':'1'}

export type StemChoice='auto'|'Lyria'|'Mureka'
export type VoiceCheck='vocals'|'instrumental'|'unknown'
export type AudioOrigin='lyria-voice'|'lyria-instrument'|'lyria-mix'|'mureka-voice'|'mureka-instrument'
export const audioOriginKey='flowtu:audio-origin:v1'
export function audioOrigin(value:unknown):AudioOrigin|undefined{
    return value==='lyria-voice'||value==='lyria-instrument'||value==='lyria-mix'||
        value==='mureka-voice'||value==='mureka-instrument'?value:undefined
}
export function generatedOrigin(kind:string,part:string|undefined,prompt:string,prior?:AudioOrigin):AudioOrigin{
    if(kind==='remove'&&part==='Vocals')return 'lyria-instrument'
    if(part==='Vocals')return 'lyria-voice'
    if(kind==='separate'||kind==='isolate')return 'lyria-instrument'
    // "Instrumental intro, then lead vocals" is a vocal arrangement. Ignore
    // explicit exclusions only, never the entire rest of a mixed prompt.
    const positive=prompt
        .replace(/(?:不(?:含|加|需要|要|可有|用|加入|添加|带)|没有|去掉|去除|移除|禁止|无)\s*(?:(?:其他|其它|额外的?|任何)?(?:乐器|声部|伴奏|鼓组?|贝斯|和声|歌词|歌声|演唱|人声)[、和或与及跟]\s*){0,5}(?:任何|额外的?|任何形式的|任何的)?(?:人声|演唱|歌声|歌词|主唱|伴唱)/g,'')
        .replace(/\b(?:no|without|exclude|sin|sem)\s+(?:any\s+)?(?:lead\s+|backing\s+)?(?:vocals?|singing|lyrics|voices?|voz|voces|vozes|vocais|canto)\b|(?:歌声|ボーカル|歌詞)(?:は)?(?:なし|無し|抜き|不要)|(?:보컬|노래|가사)\s*없[이음]/gi,'')
    const instrumental=positive!==prompt||/纯器乐|纯音乐|\binstrumental\b|インスト(?:曲)?|연주곡/i.test(prompt)
    if(/人声|演唱|歌声|主唱|伴唱|歌词|ボーカル|歌詞|보컬|가사|\b(vocals?|singer|lyrics|singing|voz|voces|vozes|vocais)\b/i.test(positive))return 'lyria-voice'
    if(kind!=='inspire'&&(prior==='lyria-voice'||prior==='mureka-voice'))return 'lyria-voice'
    return instrumental||kind==='stem'||kind==='sample'?'lyria-instrument':'lyria-mix'
}

type StemSource={version?:string,audioOrigin?:AudioOrigin,voice?:VoiceCheck}
type StemInput=StemSource & {file?:File,cutAt?:number,position?:number,duration:number}
// A version can survive a clip move. Matching only its token would then crop
// the wrong bar. Unversioned requests must retain the exact detected bytes.
export function sameStemInput(a:StemInput,b:StemInput|undefined){
    return !!b&&a.version===b.version&&a.file===b.file&&a.cutAt===b.cutAt&&
        a.position===b.position&&a.duration===b.duration&&a.audioOrigin===b.audioOrigin&&a.voice===b.voice
}
export function stemPlan(status:MusicStatus|undefined,source:StemSource|undefined,choice:StemChoice='auto'){
    const split=status?.separation
    const signed=!!source?.version
    const voice=source?.audioOrigin?.endsWith('-voice')?'vocals':source?.voice
    const native=source?.audioOrigin?.startsWith('lyria-')
    const instrumental=voice==='instrumental'||voice==='unknown'&&source?.audioOrigin==='lyria-instrument'
    const useLyria=signed||native&&instrumental&&!!status?.configured
    const provider=signed&&choice!=='Mureka'?'Lyria':split?.provider==='External'?'External':choice==='auto'?
        (useLyria?'Lyria':split?.provider??'Lyria'):choice
    const options:SeparationOptions=provider==='Lyria'?{provider,configured:!!status?.configured,
        parts:[...lyriaParts]}:provider==='Mureka'&&split?.provider!=='Mureka'?
        {provider,parts:[],configured:false}:separationOptions(status,false)
    const blocked=provider==='Lyria'&&!signed&&voice&&!instrumental?
        '当前选区含人声或无法确认，无法作为 Lyria 器乐参考。请切换到 Mureka。':undefined
    const reason=!source?'请先选择音频。':signed&&provider==='Lyria'?'优先使用 Lyria 原版本，签名需由平台验证。':
        !voice?'正在本机预判人声…':voice==='vocals'?'可能含人声，建议使用 Mureka。':
        native&&instrumental&&provider==='Lyria'?'Lyria 生成的器乐片段，使用选区音频。':
        voice==='unknown'?'人声不确定，建议使用 Mureka。':
        provider==='Mureka'?'初步判断为器乐，上传文件默认使用 Mureka。':'初步判断为器乐，可选择 Lyria。'
    return {...options,blocked,reason}
}

// The presence of a signed asset does not grant extra platform capabilities.
export function separationOptions(status:MusicStatus|undefined,signed:boolean):SeparationOptions{
    const split=status?.separation
    if(signed&&split?.provider!=='External'){
        return {provider:'Lyria',parts:[...lyriaParts],configured:!!status?.configured}
    }
    const parts:string[]=[...split?.instruments??lyriaParts]
    if(!split||split.provider==='Lyria')
        return {provider:'Lyria',parts:parts.filter(id=>id!=='Vocals'),configured:!!split?.configured}
    if(split.instrumentalOnly===false&&!parts.includes('Vocals'))parts.push('Vocals')
    return {provider:split?.provider??'Lyria',parts,configured:!!split?.configured}
}

// A local file is independent of a work area. A timeline render (including
// silence added for short clips) must only place samples inside its own range.
export function stemPlacement(source:{duration:number,cutAt?:number,range?:{start:number,end:number}},start:number){
    const offset=source.cutAt??0
    const {range}=source
    const target=range?Math.min(source.duration-offset,range.end-range.start):source.duration-offset
    if(!Number.isFinite(target)||target<.05)throw Error('请选择至少 0.05 秒的音频。')
    return {dest:range?.start??start,target,offset}
}

export type StemInfo={cached:boolean,available:string[]}
export function stemProgressLabel(state:{phase:string,bytes?:number,total?:number,attempt?:number,cached?:boolean}){
    if(state.phase==='prepare')return '正在本机转换音频'
    if(state.phase==='separate')return 'Mureka 正在分离声部'
    if(state.phase==='unpack')return (state.cached?'复用本机结果':'下载完成')+' · 正在校验 WAV'
    if(state.phase!=='download')return ''
    const size=(bytes:number)=>(bytes/1048576).toFixed(1)
    const count=state.bytes?' '+size(state.bytes)+(state.total?' / '+size(state.total):'')+' MB':''
    return (state.attempt?'正在恢复下载':'分轨已完成，正在下载')+count
}
export async function requestMurekaStems(reference:MusicReference,instruments:string[],signal:AbortSignal,send=platformFetch,
    onResult?:(info:StemInfo)=>void,onProgress?:(text:string)=>void){
    const headers:Record<string,string>={...localStemHeaders}
    let timer:ReturnType<typeof setInterval>|undefined
    if(onProgress&&(typeof location==='undefined'||['127.0.0.1','localhost','[::1]'].includes(location.hostname))){
        headers['X-FlowTU-Stem-Id']=crypto.randomUUID()
        let running=false
        timer=setInterval(async()=>{
            if(running||signal.aborted)return
            running=true
            try{
                const res=await send(musicEndpoint+'stem-progress',{headers,cache:'no-store',
                    signal:AbortSignal.any([signal,AbortSignal.timeout(4500)])})
                const text=res.ok?stemProgressLabel(await res.json()):''
                if(timer&&text)onProgress(text)
            }catch{/* A progress read never restarts or interrupts the paid request. */}
            finally{running=false}
        },1800)
    }
    const response=await send(musicEndpoint+'separate',{
        method:'POST',headers:{'Content-Type':'application/json',...headers},signal,
        body:JSON.stringify({provider:'Mureka',reference,instruments})
    }).finally(()=>{clearInterval(timer);timer=undefined})
    if(!response.ok||!response.headers.get('content-type')?.startsWith('multipart/form-data')){
        const reason=await response.json().catch(()=>null)
        if(response.status===422&&Array.isArray(reason?.available))
            onResult?.({available:reason.available,cached:reason.cached===true})
        throw Error(typeof reason?.error==='string'?reason.error.slice(0,420):'没有收到 Mureka 分轨包，请先核对用量。')
    }
    onResult?.({cached:response.headers.get('X-FlowTU-Stems-Cache')==='hit',
        available:response.headers.get('X-FlowTU-Stems-Available')?.split(',').filter(Boolean)??[]})
    const form=await response.formData()
    const files=new Map<string,Blob>()
    for(const [part,file] of form){
        if(!instruments.includes(part)||files.has(part)||!(file instanceof Blob)||!file.size||file.type!=='audio/wav')
            throw Error('Mureka 分轨包中存在异常音轨，未导入。')
        files.set(part,file)
    }
    if(!files.size)throw Error('未检测到所选声部，未导入。')
    return files
}
