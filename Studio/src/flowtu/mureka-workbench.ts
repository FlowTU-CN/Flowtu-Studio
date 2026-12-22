import {musicEndpoint, platformFetch} from './studio-transport.mjs'
import type {GenerationKind} from './lyria-actions'
import type {MusicReference} from './generation-audio'

// Keep the shared DAW verbs stable. Only this boundary names Mureka's API verbs.
export const murekaModes = {
    arrange:['melody','哼唱成歌','选择 5–60 秒单声部旋律，生成完整歌曲。'],
    'song-gen':['song-gen','原创歌曲','根据描述或歌词创作，也可生成纯音乐。'],
    extend:['extend','尾部续写','只使用所选音频，从最后一秒向后续写。'],
    stem:['stem','新增独奏轨','跟随选区生成一条新声部，也可只输入描述。'],
    inspire:['inspire','参考创作','至少选择 30 秒音频。模型使用前 30 秒作为风格参考。'],
    edit:['arrange','Remix · 重新编曲','可使用 10 秒以上的清唱或歌曲，描述新的编配。'],
    replace:['replace','局部改词','框选至少 3 秒，输入新歌词。仅采用改写区间。'],
    separate:['separate','按乐器分轨','支持含人声的歌曲。一次分轨，选中的声部会对齐到新轨。']
} as const
export const murekaParts=['Drums','Bass','Guitar','Keys','Strings','Synth','Percussion','FX','Brass','Woodwinds','Vocals','Instrumental']
export function murekaMode(kind:GenerationKind){
    if(Object.hasOwn(murekaModes,kind))return murekaModes[kind as keyof typeof murekaModes]
    return undefined
}
export type MurekaDraft={lyrics:string,instrumental:boolean,whole:boolean}
export function murekaIssue(kind:GenerationKind,duration?:number){
    if(duration===undefined)return kind==='stem'||kind==='song-gen'?undefined:'请先在轨道上框选音频，或在生成设置中选择参考音源。'
    if(kind==='arrange'&&(duration<4.999||duration>60.08))return '哼唱成歌需要 5 至 60 秒旋律，请调整选区。'
    if(kind==='inspire'&&duration<29.999)return 'Mureka 风格参考需要 30 秒音频。'
    if(kind==='edit'&&duration<9.999)return 'Mureka Remix 至少需要 10 秒音频。'
    if(duration<2.999||duration>307.08)return '参考音频时长需在 3 至 307 秒内。'
    return undefined
}
export function murekaInput(mode:GenerationKind,draft:MurekaDraft & {text:string,instrument:string},
                            reference:MusicReference|undefined,hifi:boolean,guide:string,range?:{start:number,end:number}){
    const kind=murekaMode(mode)?.[0]
    if(!kind||kind==='separate')throw Error('当前服务暂不支持这项操作。')
    const instrumental=['song-gen','inspire'].includes(mode)&&draft.instrumental
    const lyrics=instrumental||kind==='stem'&&draft.instrument!=='Vocals'?'':draft.lyrics.trim()
    const lyricOnly=kind==='replace'||(['melody','extend','inspire'].includes(kind)&&!!lyrics)||kind==='inspire'&&instrumental
    const prompt=lyricOnly?'':draft.text.trim()
    // Melody and tail requests accept lyrics, not style prompts. When lyrics
    // are absent the prompt goes to the lyric writer, never into sung text.
    const contextual=kind==='stem'||kind==='arrange'||kind==='song-gen'
    const full=prompt&&contextual&&guide&&prompt.length<1024?(prompt+'\n'+guide).slice(0,1024):prompt
    return {kind,provider:'Mureka',hifi,reference,prompt:full,lyrics,
        ...(kind==='stem'?{instrument:draft.instrument}:{}),...(instrumental?{instrumental}:{}),
        ...(kind==='replace'?range:{})}
}
export function murekaWindow(mode:GenerationKind,decoded:number,area:{start:number,end:number},
    opts:{whole:boolean,tail:boolean,sourceDuration:number,editStart?:number,editDuration?:number}){
    const length=area.end-area.start
    const extend=mode==='extend',replace=mode==='replace'
    const offset=extend?opts.sourceDuration:replace?opts.editStart??0:0
    const anchor=extend&&opts.tail&&length>0?area.end:area.start
    const full=extend?opts.tail:['arrange','song-gen','edit','inspire'].includes(mode)&&opts.whole
    const target=Math.min(decoded-offset,replace?opts.editDuration??Infinity:Infinity,
        length>0&&!full?length:Infinity)
    if(!Number.isFinite(target)||target<.05)throw Error('生成结果未覆盖请求区间。已保留原始音频，请先在生成记录中试听。')
    return {start:anchor,offset,target,trim:offset>0||target<decoded}
}
export async function requestMureka(body:ReturnType<typeof murekaInput>,signal:AbortSignal,headers:Record<string,string>,onPhase:(s:string)=>void,onLyrics?:(s:string)=>void){
    const id=crypto.randomUUID()
    const local={...headers,'X-FlowTU-Stem-Id':id}
    const progress:Record<string,string>={upload:'正在上传选区…',lyrics:'正在创作歌词…',preparing:'正在排队…',queued:'正在排队…',
        running:'正在生成音乐',reviewing:'正在检查生成结果…',download:'正在下载音频…'}
    let stopped=false,reading=false
    // The guest gateway does not forward the optional per-job progress headers.
    const remote=typeof location!=='undefined'&&!['127.0.0.1','localhost','[::1]'].includes(location.hostname)
    const timer=remote?undefined:setInterval(async()=>{
        if(reading||signal.aborted)return
        reading=true
        try{
            const r=await platformFetch(musicEndpoint+'stem-progress',{headers:local,signal,cache:'no-store'})
            if(!r.ok){clearInterval(timer);return}
            const phase=(await r.json()).phase
            if(!stopped&&!signal.aborted&&Object.hasOwn(progress,phase))onPhase(progress[phase])
        }catch{/* The submission, not the optional progress meter, determines success. */}
        finally{reading=false}
    },3000)
    try{
        const res=await platformFetch(musicEndpoint+'generate',{method:'POST',headers:{...local,'Content-Type':'application/json',...onLyrics?{'X-Flowtu-Song-Info':'1'}:{}},body:JSON.stringify(body),signal})
        if(res.ok&&onLyrics&&res.headers.get('content-type')?.startsWith('multipart/form-data')){
            const form=await res.formData(),file=form.get('audio'),info=form.get('songInfo')
            if(!(file instanceof Blob)||!file.size||!file.type.startsWith('audio/'))throw Error('收到空音频，无法试听。')
            if(typeof info==='string'){
                try{
                    const words=JSON.parse(info)?.lyrics
                    if(typeof words==='string')onLyrics(words.slice(0,24000))
                }catch{/* Optional text must not block delivery of the song. */}
            }
            return file
        }
        if(!res.ok||!res.headers.get('content-type')?.startsWith('audio/')){
            const data=await res.json().catch(()=>null)
            throw Error(typeof data?.error==='string'?data.error.slice(0,420):'没有收到可播放的音频，请检查音乐生成服务。')
        }
        const file=await res.blob()
        if(!file.size)throw Error('收到空音频，无法试听。')
        return file
    }finally{stopped=true;clearInterval(timer)}
}
