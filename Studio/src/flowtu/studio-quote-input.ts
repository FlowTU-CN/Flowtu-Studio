import type {MusicReference} from './generation-audio'

export type Provider = 'lyria' | 'mureka'
export type MusicDraft = {
    kind:string, reference?:MusicReference, parent?:string, history?:string, prompt?:string, lyrics?:string,
    start?:number, end?:number, duration?:number, targetSeconds?:number, instrument?:string, instruments?:string[],
    instrumental?:boolean, lyricEdit?:boolean, hifi?:boolean, style?:string, guide?:string, bpm?:number, key?:string,
    layerRange?:{offset:number,length:number}, sourceRange?:{offset:number,length:number}
}
type Source = {type:'temporary'|'version',id:string,startSec?:number,endSec?:number}
export type QuoteInput = {
    provider:Provider, kind:string, executionId:string, prompt:string, lyrics?:string, instrumental?:true,
    source?:Source, allowExternalAudio?:true, instrumentalReference?:true, history?:'signed'|'cloud',
    durationSec?:number, targetSeconds?:number, hifi?:true, lyricEdit?:true, instrument?:string, instruments?:string[],
    layerRange?:{offset:number,length:number}
}
const kinds = {
    lyria:['song-gen','sample','extend','replace','edit','add-part','isolate','remove','swap','arrange','inspire','separate','stem'],
    mureka:['song-gen','replace','extend','stem','arrange','inspire','melody','separate']
}
export function resourceId(id:unknown):string {
    if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw Error('平台返回的资源编号无效。')
    return id
}
export const platformVersion=(id:unknown):id is string=>typeof id==='string'&&/^lyria-[a-zA-Z0-9_-]{1,122}$/.test(id)

function checkedRange(range:{offset:number,length:number}){
    const {offset,length}=range
    if(!Number.isFinite(offset)||!Number.isFinite(length)||offset<0||length<=0)throw Error('请重新选择音频范围。')
    return {offset,length}
}

// Explicitly project DAW fields onto the platform contract. Never spread a
// draft into a request: it may contain base64 data or local project handles.
export function quoteInput(provider:Provider, draft:MusicDraft):QuoteInput {
    const {kind,parent,instrument}=draft
    if(!Object.hasOwn(kinds,provider)||!kinds[provider].includes(kind)) throw Error('当前平台不支持此音乐操作。')
    const lyrics=draft.lyrics?.trim()
    const q:QuoteInput={provider,kind,executionId:crypto.randomUUID(),prompt:draft.prompt?.trim()||''}
    const lyria=provider==='lyria'
    if(kind==='song-gen'&&(parent||draft.reference))throw Error('原创歌曲不能携带参考素材。')
    if(parent){
        if(!lyria||draft.reference||!platformVersion(parent))
            throw Error('该版本无法用于平台续编，请选择本账号的 Lyria 版本或重新选择音频。')
        q.source={type:'version',id:parent}
    }else if(draft.reference){
        q.source={type:'temporary',id:''}
        q.allowExternalAudio=true
        if(lyria)q.instrumentalReference=true
    }
    if(!q.source&&!['song-gen','sample','stem'].includes(kind)) throw Error('请先选择参考音频。')
    if(['stem','add-part','remove','swap','isolate'].includes(kind)){
        if(!instrument?.trim())throw Error('请先选择目标声部。')
        q.instrument=instrument
    }
    if(kind==='separate'){
        const parts=lyria?(instrument?[instrument]:[]):draft.instruments
        if(!parts?.length||parts.some(p=>!p?.trim())||new Set(parts).size!==parts.length||
            lyria&&(instrument==='Vocals'||instrument==='Instrumental'))throw Error('请重新选择可分离的声部。')
        q.instruments=[...parts]
    }
    if(kind==='replace'){
        const start=draft.start, end=draft.end??((start??0)+(draft.duration??0))
        if(!q.source||start===undefined||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)
            throw Error('请核对重绘起止时间。')
        q.source.startSec=start
        q.source.endSec=end
    }
    if(!lyria){
        if(kind==='song-gen'&&draft.targetSeconds!==undefined){
            const seconds=draft.targetSeconds
            if(!Number.isInteger(seconds)||seconds<120||seconds>300)throw Error('Mureka 整曲时长须为 120 至 300 的整数秒。')
            q.targetSeconds=seconds
        }
        if(draft.instrumental&&['song-gen','inspire'].includes(kind)){
            if(lyrics)throw Error('纯音乐不能同时提交歌词。')
            q.instrumental=true
        }
        if(lyrics)q.lyrics=lyrics
        if(kind==='replace'&&!lyrics)throw Error('请填写替换歌词。')
        if(['melody','extend'].includes(kind)){
            if(lyrics)q.prompt=''
            else if(!q.prompt)q.prompt=kind==='melody'?'为这段原创哼唱写一首完整的中文歌曲，包含主歌和副歌。':'为歌曲续写一段中文歌词，包含主歌和副歌。'
        }
        if(kind==='inspire'&&(lyrics||q.instrumental)||kind==='replace')q.prompt=''
        if(!q.prompt&&(kind==='arrange'||kind==='song-gen'&&!lyrics))throw Error('请填写创作描述。')
        return q
    }
    q.history=draft.history==='signed'?'signed':'cloud'
    if(draft.hifi)q.hifi=true
    if(draft.layerRange&&q.source&&['stem','add-part'].includes(kind))q.layerRange=checkedRange(draft.layerRange)
    if(kind==='extend'){
        if(!Number.isFinite(draft.duration)||!draft.duration||draft.duration<0)throw Error('请核对续写时长。')
        q.durationSec=draft.duration
        if(q.source&&draft.sourceRange){
            const {offset,length}=checkedRange(draft.sourceRange)
            q.source.endSec=offset+length
        }
    }
    if(draft.lyricEdit){
        if(!lyrics||kind!=='replace'||q.source?.type!=='version')throw Error('局部改词需要本账号的云端原版和新歌词。')
        q.lyricEdit=true
        q.lyrics=lyrics
    }
    const span=draft.layerRange??(kind==='extend'?undefined:draft.sourceRange)
    const duration=draft.duration
    q.prompt=kind==='separate'?'Separate the selected instrument.':[
        q.prompt,draft.style,draft.guide,draft.bpm&&draft.bpm+' BPM',draft.key,
        draft.instrumental&&!/instrumental only/i.test(q.prompt)&&'Instrumental only.',
        kind==='song-gen'&&lyrics&&!q.prompt.includes(lyrics)&&'Lyrics:\n'+lyrics,
        ['song-gen','sample','stem'].includes(kind)&&duration&&duration>0&&'Target length: '+duration+'s.',
        span&&'Use the interval '+span.offset+'s to '+(span.offset+span.length)+'s.'
    ].filter(Boolean).join('\n')||'Perform '+kind+' in the style of the supplied music.'
    return q
}

export function referenceForm(reference:MusicReference,provider:Provider){
    const suffix={'audio/wav':'wav','audio/mpeg':'mp3','audio/mp4':'m4a'}[reference.mimeType]
    const limit=10*1024*1024
    if(!suffix||suffix==='m4a'&&provider==='lyria'||!reference.data||reference.data.length>Math.ceil(limit/3)*4)
        throw Error('参考音频格式无效或超过 10 MiB。')
    const data=atob(reference.data)
    if(!data.length||data.length>limit)throw Error('参考音频为空或超过 10 MiB。')
    const form=new FormData()
    form.set('sourceType','upload')
    form.set('purpose','reference')
    form.set('file',new Blob([Uint8Array.from(data,c=>c.charCodeAt(0))],{type:reference.mimeType}),'selection.'+suffix)
    return form
}
