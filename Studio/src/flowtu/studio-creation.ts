import {requestsVocalPart,type GenerationKind} from './lyria-actions.ts'
import {smartIntent,sourceTask,specialTask,splitSongBrief,type StudioAction} from './smart-music.ts'
import type {StemChoice} from './music-separation'
import {murekaModes as studioModes,murekaParts as stemTypes} from './mureka-workbench.ts'

export type CreationMode = 'auto' | 'midi' | StudioAction
export type SeparationOptions = {provider:string,parts:string[],configured:boolean,reason?:string,blocked?:string,
    choice?:StemChoice,providers?:{Lyria:boolean,Mureka:boolean}}
export type DirectCreation = {
    signal:AbortSignal
    music?:'flowtu'|'lyria'|'mureka'
    provider?:string
    choice?:StemChoice
    progress?:(message:string)=>void
    melodyReview?:(message:string)=>void
    redrawResult?:(message:string)=>void
    separated?:(part:string)=>void
    pictureTitle?:'Video scoring'|'Video SFX'
    pictureSpan?:{start:number,end:number}
    scoreLock:boolean
    current:()=>boolean
}
export const creationParts = ['Drums','Bass','Guitar','Keys','Percussion','Strings','Synth','FX','Brass','Woodwinds','Vocals','Instrumental','Song'] as const
export const partName = (id:string) => id==='Keys'?'Keyboard':id
export const isAudioMode = (id:CreationMode):id is StudioAction => id!=='auto'&&id!=='midi'
export const needsReference = (id:CreationMode) => isAudioMode(id)&&!['stem','song-gen','sample'].includes(id)

// A general entry point may remember an edit tool only while it has material.
// Dedicated shortcuts and deliberate mode choices always bypass this default.
export const workbenchEntry=(last:StudioAction,hasMaterial:boolean):StudioAction=>hasMaterial?last:'song-gen'

export function originalSongNotice(music:string){
    const recipient=music==='flowtu'?'Google / Mureka':music==='mureka'?'Mureka':'Google'
    return recipient+' · 仅发送文字 · 按次计费'
}

// A provider named by the user takes precedence over automatic routing.
export function namedMusic(text:string) {
    return /\b(lyria|mureka|suno)(?=\b|\d)/i.exec(text)?.[1].toLowerCase() as 'lyria'|'mureka'|'suno'|undefined
}
export function barIntent(text:string,audio:boolean):StudioAction|undefined {
    if(!text||namedMusic(text))return
    const intent=smartIntent(text,audio)
    // "Add vocals to this backing track" is the inverse of backing a singer.
    // Let the normal Add draft confirm its target before any paid request.
    return intent==='backing'&&requestsVocalPart(text)?undefined:intent
}
export const smartForm=(mode:CreationMode,audio:boolean)=>mode==='lyrics'||
    (!audio&&isAudioMode(mode)&&sourceTask(mode))
export function smartNotice(mode:CreationMode,audio:boolean,text=''){
    if(mode==='song-gen')return 'Google 或 Mureka · 仅发送文字与音乐参数，按次计费'
    if(!isAudioMode(mode)||!sourceTask(mode))return
    if(!audio)return '选择音频或在工作台上传'
    if(mode==='hum')return splitSongBrief(text).lyrics?'哼唱成歌 · Mureka 上传选区和歌词，按次计费':
        '哼唱成歌 · Mureka 上传选区，自动写词另计费'
    if(mode==='backing')return '人声配伴奏 · Mureka 上传选区，按次计费'
    if(mode==='remix')return 'Remix · Mureka 上传选区，按次计费'
    if(mode==='lyrics')return '局部改词 · 在工作台确认歌词'
    if(mode==='extend'&&!splitSongBrief(text).lyrics)return '尾部续写 · Google 或 Mureka 处理选区，自动写词另计费'
    return 'Google 或 Mureka 处理选区，按次计费'
}

// Mureka's melody and lyric editing forms require lyrics and a source check.
export const murekaModes:readonly CreationMode[]=['auto','midi',...Object.keys(studioModes) as GenerationKind[]]
export const murekaForm=(mode:CreationMode)=>mode==='replace'||mode==='arrange'
export const murekaParts=(mode:CreationMode):readonly string[]=>{
    if(mode==='song-gen'||mode==='inspire')return ['Song','Instrumental']
    if(murekaForm(mode)||mode==='extend'||mode==='edit')return []
    return mode==='stem'?stemTypes:creationParts
}
export function isHummingPrompt(text:string){
    return /哼唱|哼歌|哼(?:的|一段|出|个)?(?:曲|旋律|调)|\b(?:hum|hums|hummed|humming|tarare[oa]\w*|cantarol\w*)\b|鼻歌|ハミング|허밍/i.test(text)
}
// Keep Lyria's local transcription opt-in. Questions, negations, MIDI edits
// and other jobs mentioning humming must not trigger a paid song request.
export function lyriaHumIntent(mode:CreationMode,music:string,text:string){
    if(mode!=='auto'&&mode!=='hum'||music!=='lyria'&&music!=='flowtu')return false
    if(mode==='hum'&&music==='lyria')return true
    if(!text)return false
    const brief=splitSongBrief(text).text,named=namedMusic(brief)
    if((named??music)!=='lyria')return false
    return mode==='hum'||smartIntent(brief)==='hum'
}
export const lyriaHumForm=(audio:boolean,text:string)=>!audio||!text.trim()
export const lyriaHumTip='选择或上传 3–60 秒清晰单旋律，本机转为 MIDI 钢琴。'
export const lyriaHumCost='本机转 MIDI 钢琴 · Lyria 最多 6 次，按次计费（编曲与演唱、提取音轨复核、局部重绘）'
export const hummingHint='请在 Lyria 的「哼唱成歌」中使用 3–60 秒清晰单旋律。'
export const unsupportedMureka='Mureka 暂不支持此操作，请在音乐工作台选择其他功能。'

export function modeForPart(mode:CreationMode,part:string):CreationMode{
    if(mode!=='auto')return mode
    if(part==='Song'||part==='Instrumental')return 'song-gen'
    return 'stem'
}

export function creationPrompt(mode:CreationMode,parts:string[],raw:string,provider='lyria'){
    const text=raw.trim(),part=parts[0]
    if(mode==='auto'||mode==='separate'||isAudioMode(mode)&&specialTask(mode))return text
    if(!part)return text||(mode==='extend'?'延续当前的配器和律动。':mode==='arrange'&&provider!=='mureka'?'保留原曲旋律，重新设计配器与律动。':'')
    if(part==='Instrumental')return '纯器乐编曲，不含人声。'+text
    if(part==='Song')return '创作完整歌曲。'+text
    if(mode==='song-gen')return partName(part)+' · '+(text||'创作完整歌曲。')
    // Lyria receives the target separately. Do not prepend a synthetic lyric.
    // Suno still detects its vocal/instrumental switch from the prompt itself.
    if((provider==='lyria'||provider==='flowtu')&&part==='Vocals'&&(mode==='stem'||mode==='add-part')&&text)return text
    const name=partName(part)
    if(mode==='swap')return text?'将原曲中的 '+name+' 换成 '+text:''
    if(mode==='isolate'||mode==='remove')return (mode==='remove'?'移除 ':'仅保留 ')+name
    if(mode==='midi')return 'MIDI '+name+'，'+(text||'跟随选区的节奏和和弦。')
    return name+' · '+(text||'跟随当前的节奏、和弦和演奏风格。')
}

// Resolve paid actions from the visible selection. Never reuse another menu's
// default instrument or silently drop a part if the provider has changed.
export function checkSeparation(options:SeparationOptions,parts:string[],expected?:string){
    if(options.blocked)throw Error(options.blocked)
    if(!options.configured)throw Error('当前音源的分轨服务尚未配置。')
    if(expected!==options.provider)throw Error('音频来源或分轨服务已变更，请重新选择分轨声部。')
    if(!parts.length)throw Error('请从乐器菜单选择需要分离的声部。')
    if(parts.some(id=>!options.parts.includes(id)))throw Error('当前音源不支持所选声部，请重新选择。')
}

export function creationNotice(mode:CreationMode,suno:boolean,locked:boolean,split?:SeparationOptions,count=0,mureka=false){
    if(!isAudioMode(mode))return ''
    if(mode==='separate'){
        if(!split)return '正在检查分轨服务…'
        const name=split.provider==='Lyria'?'Google · Lyria':split.provider
        if(!split.configured)return '当前音源的分轨服务尚未配置'
        if(split.provider==='Mureka')return 'Mureka · 上传选区音频 · 1 次请求，按首计费'
        const source=split.provider==='Lyria'?'原版本或器乐选区':'选区音频'
        return name+' · '+source+' · '+(count?count+' 次请求，按次计费':'选择分轨声部')
    }
    if(mureka){
        if(!murekaModes.includes(mode))return unsupportedMureka
        if(murekaForm(mode))return 'Mureka · 打开工作台填写歌词，确认后生成'
        if(mode==='extend')return 'Mureka · 上传选区音频 · 自动写词并续写，分步计费'
        return mode==='song-gen'?'Mureka · 仅发送文字 · 按次计费':'Mureka · 上传选区音频 · 按次计费'
    }
    if(!needsReference(mode))return suno?'Suno · 确认后生成':'Google · 指令与音乐特征 · 按次计费'
    if(mode==='inspire')return 'Google · 仅使用当前选区音频 · 按次计费'
    if(mode==='replace')return 'Google · 原版本或器乐选区及前后句 · '+(locked?'通过后静音原选区 · 最多局部重试 2 次，按次计费':'按次计费')
    return 'Google · 原版本或器乐选区 · 按次计费'
}


// Slots describe the user's task. The aliases below are private to the Mureka adapter:
// e.g. its "edit" means Remix, never Lyria's free editing operation.
export const musicSlots:readonly [StudioAction,string][]=[
    ['song-gen','原创歌曲'],['hum','哼唱成歌'],['backing','人声配伴奏'],['extend','续写'],
    ['lyrics','局部改词'],['replace','局部重绘'],['add-part','添加声部'],['separate','音频分轨'],
    ['inspire','参考创作'],['arrange','重新编曲'],['remix','Remix'],['edit','自由编辑'],
    ['sample','循环采样'],['swap','替换乐器']
]
export function slotAction(id:StudioAction,provider:string):StudioAction|undefined{
    if(provider==='mureka'){
        const aliases:Partial<Record<StudioAction,StudioAction>>={
            'song-gen':'song-gen',hum:'arrange',backing:'backing',lyrics:'replace',remix:'edit',extend:'extend',
            'add-part':'stem',inspire:'inspire',separate:'separate'
        }
        return aliases[id]
    }
    if(provider!=='flowtu'&&(id==='backing'||id==='remix'||provider==='suno'&&(id==='hum'||id==='lyrics')))return
    return id
}
// Keep the actual API action separate from the visible slot. Mureka's
// "arrange" UI mode is melody input. Its rearrangement is the existing Remix.
export function musicMenuRoute(slot:StudioAction,provider:string){
    const action=slotAction(slot,provider)
    if(action)return {action}
    if(provider==='mureka'&&slot==='arrange')return {action:'edit' as const,alias:'Remix'}
    if(provider!=='lyria'&&provider!=='mureka')return
    const target=provider==='lyria'?'mureka':'lyria'
    const next=slotAction(slot,target)
    return next?{action:next,switchTo:target as 'lyria'|'mureka'}:undefined
}
export const modelLabel=(id:'lyria'|'mureka')=>id==='lyria'?'Lyria':'Mureka'

// Explicit confirmation works inside an embedded Studio as well. Opening a
// draft never submits audio or starts an additional paid step.
export function confirmMusicSwitch(host:HTMLElement,title:string,to:'lyria'|'mureka',accept:()=>void){
    const dialog=document.createElement('dialog')
    dialog.className='ft-music-switch'
    const name=modelLabel(to)
    dialog.ariaLabel='切换音乐模型'
    dialog.innerHTML='<strong></strong><p></p><div><button type="button" autofocus>取消</button><button type="button"></button></div>'
    dialog.querySelector('strong')!.textContent='切换到 '+name+' 使用「'+title+'」？'
    dialog.querySelector('p')!.textContent='切换后只打开创作设置，不会提交生成。已上传的参考文件需要重新选择。点击创建后将按目标模型计费。'
    const [cancel,ok]=dialog.querySelectorAll('button')
    ok.textContent='切换到 '+name
    cancel.onclick=()=>dialog.close()
    ok.onclick=()=>{dialog.close();accept()}
    dialog.onclose=()=>dialog.remove()
    dialog.onkeydown=e=>e.stopPropagation()
    ;(host.closest('.ft-simple')??document.body).append(dialog)
    dialog.showModal()
}

export const partActions=(id:CreationMode,provider:string):readonly [StudioAction,string][]=>{
    if(provider==='mureka')return []
    if(id==='add-part'||id==='stem')return [
        ['add-part','完整混音 · 1 次'],['stem','提取新增轨 · 2 次']
    ]
    if(id==='separate'||id==='isolate'||id==='remove')return [
        ['separate','按乐器分轨'],['isolate','只提取一个声部'],['remove','移除指定声部']
    ]
    return []
}
