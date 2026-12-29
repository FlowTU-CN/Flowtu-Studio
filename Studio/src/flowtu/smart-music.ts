import type {GenerationKind} from './lyria-actions'
import type {MusicInput} from './generation-audio'
import type {VoiceCheck,AudioOrigin} from './music-separation'

// Public task names never change meaning when two providers use the same verb.
export type StudioAction=GenerationKind|'hum'|'lyrics'|'remix'|'backing'
export type Engine='lyria'|'mureka'
export type ModeChoice=Engine|'flowtu'
export const smartTasks={
    hum:['哼唱成歌','选中或上传 5–60 秒的单声部旋律。可直接生成，也可以填写歌词。','arrange'],
    backing:['人声配伴奏','保留原唱，跟随选区的旋律与节奏新增伴奏轨。','stem'],
    lyrics:['局部改词','框选要改唱的乐句，填写这几秒的新歌词。','replace'],
    remix:['Remix','用 10 秒以上的歌曲或清唱重新编曲。','edit']
} as const
export const specialTask=(id:StudioAction):id is keyof typeof smartTasks=>Object.hasOwn(smartTasks,id)
export const adaptiveTask=(id:StudioAction)=>id==='extend'||id==='inspire'||id==='arrange'
export const sourceTask=(id:StudioAction)=>specialTask(id)||adaptiveTask(id)

type Source={version?:string,voice?:VoiceCheck,audioOrigin?:AudioOrigin,blocked?:string,duration:number,file?:unknown,range?:unknown}
export type Route={engine:Engine,mode:GenerationKind,inspect?:boolean}
export function musicRoute(id:StudioAction,choice:ModeChoice,source?:Source,status?:{configured:boolean,mureka?:{configured:boolean}}):Route{
    // Studio transcribes locally and sends a piano sketch to the direct arrangement API.
    if(id==='backing'&&choice==='mureka')return {engine:'mureka',mode:'stem'}
    if(id==='hum'&&choice==='lyria')return {engine:'lyria',mode:'arrange'}
    if(id==='lyrics'&&(choice==='lyria'||choice==='flowtu'&&source?.version))return {engine:'lyria',mode:'replace'}
    if(specialTask(id)){
        if(choice!=='flowtu')throw Error('工作台状态已变化，请重新确认。')
        return {engine:'mureka',mode:smartTasks[id][2]}
    }
    if(choice!=='flowtu')return {engine:choice,mode:id}
    const native:Route={mode:id,engine:'lyria'}
    if(id==='song-gen'&&status&&!status.configured&&status.mureka?.configured)return {engine:'mureka',mode:id}
    if(!adaptiveTask(id)||!source||source.version||source.blocked)return native
    const vocal=source.voice==='vocals'||source.audioOrigin?.endsWith('-voice')
    if(vocal)return {engine:'mureka',mode:id==='arrange'?'edit':id}
    // No network probe or failed paid request is used to decide where to send audio.
    if(source.voice===undefined&&source.range&&source.duration>=2.999&&source.duration<=307.001)return {...native,inspect:true}
    if(source.voice==='unknown'&&!source.audioOrigin?.endsWith('-instrument')) {
        // An ambiguous recording must not be sent as an instrumental-only Lyria upload.
        return {engine:'mureka',mode:id==='arrange'?'edit':id}
    }
    if(id!=='extend'&&status&&!status.configured&&status.mureka?.configured)
        return {engine:'mureka',mode:id==='arrange'?'edit':id}
    return native
}

// Match direct creation requests only. Never turn questions, project controls,
// negations, transcription, stem extraction or MIDI requests into paid music jobs.
export function creativeRequest(s:string):boolean{
    if(/[?？]|怎么|如何|解释|介绍|教程|有什么|能做什么|是否|为何|哪些|收费|费用|价格|不续写|不扩写|不生成|取消|先不|别做|不希望|先不要|\b(?:explain|describe|tutorial|what|when|costs?|pricing|can you|could you|would you|is it|help me understand|sólo explica)\b/i.test(s))return false
    if(/不想|不需要|别再|不要|去掉|移除|停止|取消|关闭|静音|暂停|不做|先别|请勿|禁止|调整|关掉|试听|能否|能不能|是什么|多少钱|能做|告诉我|支持吗|^(?:为什么|为啥)|吗[。！!]?$/i.test(s))return false
    if(/\b(?:how|whether|why|without creating|don’t|stop|remove|cancel|never|please don't|no quiero|não quero|sem criar|no hagas|pas de|que es|what is|what about|price)\b|しない|しなく|ですか|하지 마|하지마|인가요/i.test(s))return false
    if(!s||/^(?:(?:请|帮我|麻烦|请问)\s*)*(?:不要|别|不想|不用|不需要|不必|无需|怎么|如何|可不可以|能不能)|[?？]\s*$|\b(?:can i|how (?:do|can|to)|don't|do not|no need|does|why)\b|(?:不要|不需要|无需|不想|不用|别)(?:再|给我|帮我)?(?:生成|续写|扩写|改词|配|把|做|加)/i.test(s))return false
    if(/midi|转写|转谱|提取|分析|分离|拆轨|拆分|分轨|识别|音准|校准|音量|静音|撤[消销]|删除|导出|节拍器|播放|移动|复制|移调|调高|调低|音高|调速|删除|剪切|剪掉|裁剪|重命名|改名|修音|修正|\b(?:move|copy|cut|pitch|trim|rename|split|quantize)\b|\b(?:detect|separate|extract|transcribe|analy[sz]e|mute|delete|undo|export|play|volume)\b/i.test(s))return false
    return true
}
// Match song-length requests without treating a tempo stretch or a question as a purchase.
export const asksForLongerSong=(s:string)=>creativeRequest(s)&&
    !/不(?:要|用|必)?(?:延长|加长)|前奏|插入|变速|减速|拉伸|淡入|淡出|音符|混响|延音|尾音/.test(s)&&
    /(?:延长|加长|延展)(?:歌曲|音乐|这首|这个|这段|曲子|乐曲|整首|时长|长度|音频|原曲|选区|片段|到|至|\s*\d|$)|(?:歌曲|音乐|这首歌|音频|选区|片段|曲子|时长|长度)(?:再|往后|向后)?(?:延长|加长|延展)|向后延长/.test(s)
export function smartIntent(raw:string,occupied=false):StudioAction|undefined{
    const s=splitSongBrief(raw.slice(0,2000)).text
    if(!creativeRequest(s))return
    if(asksForLongerSong(s))return 'extend'
    if(/(?:改写|修改|改|换|重写|替换)(?:一下|掉|这段|这句|选区|部分|的|新){0,3}(?:歌词|词)|\b(?:edit|replace|change|rewrite) (?:the |these )?lyrics\b|歌詞を(?:変更|書き換)|가사\s*수정|(?:editar|cambiar|trocar|alterar) (?:la |a )?letra/i.test(s))return 'lyrics'
    if(/(?:配|做|生成|加|补|编|写|来)(?:上|段|条|一下|一段|一个|一条|点|一版|个|一首|新的|的|首|\s){0,4}伴奏|人声配伴奏|(?:做|写|生成).{0,8}伴奏轨|\b(?:(?:make|generate|add|write|create|produce|compose).{0,27}(?:accompaniment|backing track)|accompany (?:this|my|the))\b|伴奏を(?:付|つ|作)|반주(?:를)?\s*(?:추가|만들)|(?:crear|criar|adicionar|añadir) (?:un |um )?acompa[ñn]/i.test(s))return 'backing'
    if(/\bremix\b|重新混编|混音改编|重新编曲|重新编配|\brearrange\b|リミックス|리믹스/i.test(s))return /remix|重新混编|混音改编|リミックス|리믹스/i.test(s)?'remix':'arrange'
    const hum=/哼唱|哼歌|哼(?:的|一段|出|个)?(?:曲|旋律|调)|\b(?:hummed|hum|humming|tarare[oa]\w*|cantarol\w*)\b|鼻歌|ハミング|허밍/i.test(s)
    const song=/成歌|(?:完整|整首|一首|整曲)(?:的|原创|流行|新)?(?:歌|曲)|(?:做成|扩成|变成|发展成|写成|变为).{0,10}(?:歌|整曲)|\b(?:full|complete|whole|into a) song\b|can(?:ción|ção) completa|一曲|곡으로/i.test(s)
    if(song&&(hum||occupied&&/选区|这段|它|录音|旋律|这句|这条|\b(?:this|selection|my melody|recording)\b|この|이\s*멜로디|esta (?:melod[ií]a|graba|grava)/i.test(s)))return 'hum'
    if(/插入|前奏|\b(?:insert|prepend)\b/i.test(s))return
    if(/续写|扩写|往后接|接着写|续一段|向后延长|尾部续|\b(?:extend|append|continue (?:this|the|my|from)|extiende|estenda|prolongue)\b|続きを(?:作|書)|이어\s*(?:줘|서|쓰기)/i.test(s))
        return hum&&!/结尾|末尾|尾部|接着|\b(?:tail|end)\b/i.test(s)?'hum':'extend'
    if(hum&&(/成歌|配器|编曲|写歌|创作|做歌|\b(?:turn|make|create|song|genera|cria|crea)\b|作曲|만들/.test(s)||/^(?:哼唱|哼唱成歌|hum to song)$/i.test(s)))return 'hum'
    return
}

// Never sing a production instruction. Only an explicit lyrics field or a
// marked lyric section is treated as user-supplied lyrics.
export function splitSongBrief(raw:string){
    const s=raw.trim()
    const marker=/(?:歌词|歌詞|가사|lyrics|letra)\s*[:：]\s*|(?=\[(?:verse|chorus|pre-chorus|bridge|intro|outro|主歌|副歌|前奏|桥段)(?:\s*\d+)?\])/i.exec(s)
    if(!marker)return {text:s,lyrics:''}
    return {text:s.slice(0,marker.index).trim(),lyrics:s.slice(marker.index+marker[0].length).trim()}
}

// The legacy Studio server reads only prompt. The new endpoint also accepts
// lyrics and instrumental. Keep one copy of the verse in the model prompt.
export function lyriaSongText(text:string,words:string,instrumental:boolean){
    const brief=splitSongBrief(text)
    const lyrics=instrumental?'':words.trim()||brief.lyrics
    const instruction=instrumental?'Instrumental only. No vocals.':
        lyrics?'Sing these lyrics verbatim in their original language. Do not sing instructions or section labels.':''
    const prompt=[brief.text,instruction,lyrics?'Lyrics:\n'+lyrics:''].filter(Boolean).join('\n')
    if(prompt.length>12000)throw Error('提示词超过当前输入上限。')
    return {prompt,lyrics,instrumental}
}

// A playhead position is a local insertion point, never a source or a model
// constraint. Send a length only when the creator explicitly requested one.
export function lyriaSongRequest(input:MusicInput){
    if(input.contextual!==false)return input
    const {kind,prompt,lyrics,instrumental,hifi,history,duration}=input
    return {kind,prompt,lyrics,instrumental,hifi,history,contextual:false,...duration>0?{duration}:{}}
}
