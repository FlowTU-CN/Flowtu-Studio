import {asksForLongerSong,splitSongBrief} from './smart-music.ts'

export const actions={
    'song-gen':['原创歌曲','写明风格、结构和歌词，或指定纯器乐。仅发送文字与工程参数。'],
    stem:['添加并提取声部','先加入新声部，再将它提取到独立音轨。Lyria 调用 2 次，按次计费。只需完整混音时，请选「添加声部」。'],
    sample:['循环采样','生成一段可循环的乐器采样。'],
    inspire:['参考创作','沿用节奏与拍号，写出新的旋律和编配。生成后检测重拍，对齐小节线。空工程会采用参考速度。'],
    'add-part':['添加声部','在原曲上加入乐器、人声或和声，返回完整混音。混音新轨默认静音，避免与原声叠响。'],
    extend:['上下文扩写','使用选中音频的结尾向后续写，按工程节拍与和弦衔接。默认接在选区末尾。'],
    replace:['局部重绘','在轨道上选择需要改写的区域，自动参考前后句。也可以上传器乐文件并设置起止时间。'],
    arrange:['重新编曲','保留旋律与和声，按描述重新编配。'],
    edit:['自由编辑','可插入前奏、删改段落、移调变速，或改写可续编歌曲的歌词。'],
    separate:['按乐器分轨','选择要提取的声部，结果会按原位置加入新轨。'],
    isolate:['提取声部','从已有录音中提取指定声部，保留原来的演奏。'],
    remove:['移除声部','去掉所选乐器，保留其余声部。'],
    swap:['替换乐器','先选要替换的乐器，再描述新的音色或演奏方式。']
} as const
export type GenerationKind=keyof typeof actions
export type HistoryMode='off'|'cloud'|'signed'

const textStem=['生成单声部','根据文字、节拍与和弦生成独立声部，不上传音频。'] as const
export function lyriaAction(kind:GenerationKind,hasReference:boolean):readonly [string,string]{
    return kind==='stem'&&!hasReference?textStem:actions[kind]
}

const intents: [GenerationKind,RegExp][]=[
    ['stem',/添加并提取声部|生成单声部|\badd\s*(?:&|and)\s*isolate\b/i],
    ['separate',/(?:提取|分离|只保留|单独导出)(?!.*(?:和弦|MIDI|节拍|速度)).{0,12}(?:人声|主唱|歌声)|\b(?:isolate|extract|separate) (?:the )?vocals?\b/i],
    ['separate',/分轨|拆轨|拆分(?:音轨|声部|乐器)|按乐器拆分|分离(?:各|多|所有|乐器|音轨|声部)|\b(?:stem separation|(?:split|separate)(?: .{0,24})? (?:tracks?|stems?|instruments))\b/i],
    // Inserting a bridge or prepending an intro can also mention extending
    // the duration. Those operations need the full edit, never a tail cut.
    ['edit',/插入(?:一段)?(?:前奏|间奏|过门|桥段)|(?:加|补|写|添)(?:一段|个)?前奏|\b(?:prepend|insert (?:an? |the )?(?:new )?(?:[\d.-]+[ -]second )?(?:intro|bridge|break))\b/i],
    ['extend',/续写|扩写|续编|续作|接着写|延长(?:这|到|一|音|原|\s*\d)|向后(?:扩展|延伸)|(?:接|从|在).{0,8}(?:片尾|末尾|结尾).{0,6}(?:接|写|续|加)|(?:加|补|写|添)(?:一段|个)?尾奏|\b(?:extend|append|continue (?:this|the|my|from)|extiende|extender|alarga|estender|estenda|prolongar|prolongue)\b|続きを(?:作|書)|曲を延長|이어\s*(?:줘|서|쓰기)|곡을\s*연장/i],
    ['replace',/局部(?:重绘|修改|改写|重写)|重绘|改写选区|替换(?:选区|这段|第?\s*\d)|\b(?:inpaint|replace (?:this section|the passage|\d))\b/i],
    ['isolate',/(?:提取|分离|单独导出|只保留)(?!.*(?:和弦|MIDI|节拍|速度))|\bisolate\b/i],
    ['remove',/(?:移除|去掉|消除|去除|去)(?:掉|这段|所有|里面|音频|的|\s)*(?:人声|主唱|和声|伴奏|鼓|钢琴|贝斯|吉他|弦乐|乐器)|\bremove (?:the )?(?:vocals?|drums?|guitar|bass|piano)\b/i],
    ['swap',/替换(?:乐器|音色|声部|主唱|钢琴|吉他|鼓|贝斯)|(?:把|将).{1,16}换成|\bswap\b/i],
    ['arrange',/重新编曲|改编成|重新编配|重编曲|\brearrange\b/i],
    ['inspire',/(?:参考|借鉴|沿用).{0,20}(?:风格|律动|创作|另写|新歌)|\binspired by\b/i],
    ['add-part',/添加声部|叠加(?:声部|乐器)|(?:加|配|添).{0,14}(?:完整混音|一起返回)/i],
    ['edit',/改写歌词|改歌词|唱成|翻唱|删掉(?:前奏|间奏|过门|桥段)|(?:这段音频|这首歌).{0,8}(?:变速|移调|转调)|\b(?:translate and sing|replace the lyrics)\b/i],
    ['song-gen',/(?:写|做|生成|创作|来)(?:一|两)?首(?:歌|新歌|原创|完整|曲)|生成整曲|完整歌曲|\b(?:write|generate|create) (?:an? )?(?:original )?song\b/i],
    ['sample',/生成.{0,12}(?:采样|循环)|\b(?:make|generate|create) (?:a )?(?:loop|sample)\b/i],
    ['stem',/(?:只返回|只生成|只需要|只要)(?:新增|新的|一条|新加|独立).{0,12}(?:音轨|声部|独奏|干声)|生成.{0,12}(?:独奏轨|干声轨)|\b(?:generate|compose) (?:a )?(?:new |solo |dry )?stem\b/i]
]

export function detectLyriaAction(prompt:string):GenerationKind|undefined{
    const {text}=splitSongBrief(prompt)
    if(asksForLongerSong(text))return 'extend'
    return intents.find(([kind,pattern])=>pattern.test(text)||kind==='add-part'&&addsVocal(text))?.[0]
}

// A source instrument is not the requested output. Preserve explicit extraction,
// replacement and removal verbs, and never parse stage directions in sung text.
const vocalName=/人声|男声|女声|童声|歌声|主唱|伴唱|合唱|歌手|演唱|ボーカル|歌唱|보컬|\b(?:vocals?|singer|singing|choir|voz|voces|vozes|vocais)\b/i
const excludesVoice=[
    /(?:别|不要|不需(?:要)?|无需|不想|不用|没有|无|不含|禁止|请勿|不)(?:给我|帮我|再|有|加上?|添加|加入|唱歌|带|任何|的|男|女|\s){0,6}(?:人声|演唱|歌声|主唱|伴唱|合唱|男声|女声|和声|歌词)/,
    /\b(?:no|without|exclude|don['’]t|do not|never|sin|sem)(?:\s+(?:want|any|add|a|new|female|male|lead|backing|sung)){0,5}\s+(?:vocals?|singer|singing|voices?|choir|lyrics|voz|voces|vozes|vocais)\b/i,
    /(?:ボーカル|歌声)(?:は|を)?(?:なし|無し|抜き|不要|追加しない)|보컬(?:을|은)?\s*(?:없이|제외|추가하지)/
]
const newVoice=[
    /(?:添加|叠加|加入|加上?|配上?|补上?|新增|录制)(?:一段|一条|一层|一个|个|点|新的?|温暖|温柔|空灵|轻柔|柔和|低沉|男女|中文|英文|的|\s){0,6}(?:人声|主唱|歌手|伴唱|男声|女声|童声|歌声|合唱)|(?:添加|叠加|加入|加上?)和声(?!轨|走向|关系|分析)/,
    /\b(?:add|layer|overlay|record)(?:\s+(?:a|an|some|new|soft|warm|gentle|airy|sung|humming|male|female|lead|backing|background|harmony|vocal)){0,6}\s+(?:vocals?|singer|choir|singing|voice|backing harmon(?:y|ies))\b/i,
    /\b(?:añad[ei]r?|agrega|adicion(?:e|ar|a))\s+(?:(?:una?|uma?)\s+)?(?:voz|voces|vozes|vocais)\b/i,
    /(?:ボーカル|歌声)を(?:追加|加え|入れ)|보컬(?:을)?\s*(?:추가|넣)/
]
const voiceIsReference=/(?:保留|保持|参考|跟随).{0,8}(?:人声|主唱|男声|女声|歌声|伴唱)|(?:人声|主唱|男声|女声)(?:轨|旋律|部分)?(?:配|加|写|做|编|留出)|\b(?:keep|preserve|accompany|accompaniment|backing track|behind|under|to)\b.{0,18}\b(?:vocals?|singer|voice)\b/i
function addsVocal(text:string){
    if(excludesVoice.some(re=>re.test(text))||/[?？]|能不能|怎么|为什么|吗$|\b(?:how|why|can i|is it possible|midi)\b/i.test(text))return false
    return newVoice.some(re=>re.test(text))
}

const instrumentPatterns=[
    ['Drums',/鼓组|架子鼓|鼓点|鼓|\bdrums?\b|\bbeats?\b/i],['Bass',/贝斯|低音提琴|\bbass\b/i],
    ['Guitar',/吉他|\bguitar\b/i],['Keys',/钢琴|键盘|电钢|piano|\bkeys\b|keyboard/i],
    ['Strings',/弦乐|弦组|[大小中]提琴|strings|violin|cello/i],['Synth',/合成器|synth/i],
    ['Brass',/铜管|小号|长号|brass|trumpet/i],['Woodwinds',/木管|长笛|短笛|woodwinds|flute/i],
    ['Percussion',/打击乐|percussion/i],['Vocals',new RegExp(vocalName.source+'|和声(?!轨|走向|关系|分析)','i')]
] as const
export function requestsVocalPart(prompt:string):boolean{
    const {text,lyrics}=splitSongBrief(prompt)
    if(addsVocal(text))return true
    if(excludesVoice.some(re=>re.test(text))||voiceIsReference.test(text)||
        /纯器乐|纯音乐|纯伴奏|提取|移除|去掉|分离|分轨|\binstrumental only\b|\b(?:isolate|remove|extract|separate)\b/i.test(text))return false
    if(lyrics)return true
    return vocalName.test(text)&&!instrumentPatterns.some(([id,re])=>id!=='Vocals'&&re.test(text))
}

export function requestedParts(prompt:string){
    const {text}=splitSongBrief(prompt)
    if(requestsVocalPart(prompt))return ['Vocals']
    return instrumentPatterns.filter(([id])=>id!=='Vocals'||!excludesVoice.some(re=>re.test(text))&&!voiceIsReference.test(text))
        .map(([label,pattern])=>({label,at:text.search(pattern)}))
        .filter(item=>item.at>=0).sort((a,b)=>a.at-b.at).map(item=>item.label)
}
// Mureka V2 distinguishes piano from keyboard, and flute from other winds.
export function requestedSplitParts(prompt:string,provider:string):string[]{
    const patterns:readonly (readonly [string,RegExp])[]=provider!=='Mureka'?instrumentPatterns:[
        ...instrumentPatterns.filter(([name])=>!['Keys','Woodwinds','Brass'].includes(name)),
        ['Keys',/键盘|电钢|electric piano|\bkeys\b|keyboard/i],['Piano',/(?<!电)钢琴|(?<!electric )piano/i],
        ['Flute',/长笛|flute/i],['Brass',/木管|铜管|小号|长号|brass|trumpet|woodwinds/i],
        ['FX',/音效|\b(?:fx|effects)\b/i],['Other',/其他(?:乐器|声部)|\bothers?\b/i]
    ]
    return patterns.map(([label,pattern])=>({label,at:prompt.search(pattern)}))
        .filter(item=>item.at>=0).sort((a,b)=>a.at-b.at).map(item=>item.label)
}
export function requestedSeconds(prompt:string,kind:GenerationKind,sourceSeconds?:number){
    // A target total includes the reference. An amount to add never does.
    // In "extend this 15 second clip to 60 seconds" prefer the explicit target.
    if(kind==='extend'){
        const matches=[...prompt.matchAll(/(到|至|总长(?:度)?(?:为)?|\b(?:to|by|another|hasta|até))?\s*(\d+(?:\.\d+)?)\s*-?(分[钟鐘]?|minutes?\b|minutos?\b|min\b|분|秒|seconds?\b|segundos?\b|sec\b|s\b|초)/gi)]
        const target=matches.find(m=>m[1]&&/^(?:到|至|总长|to|hasta|até)/i.test(m[1]))
        const match=target??matches.find(m=>m[1])??matches[0]
        if(!match)return
        const minutes=/^(?:分|min|분)/i.test(match[3])
        const rest=prompt.slice(match.index+match[0].length)
        const remainder=minutes&&rest.match(/^\s*(?:and |y |e )?(\d+(?:\.\d+)?)\s*(?:秒|seconds?\b|segundos?\b|sec\b|s\b|초)/i)
        const seconds=Number(match[2])*(minutes?60:1)+(remainder?Number(remainder[1]):0)
        if(target)return sourceSeconds===undefined?undefined:Math.max(0,seconds-sourceSeconds)
        return seconds
    }
    const match=prompt.match(/(到|至|\bto)?\s*(\d+(?:\.\d+)?)\s*(秒|分钟|seconds?\b|minutes?\b|s\b)/i)
    if(!match)return
    const seconds=Number(match[2])*(/分钟|minutes?/i.test(match[3])?60:1)
    return seconds
}

type Window={start:number,end:number}
type Input={kind:GenerationKind,start:number,duration:number}
type Source={position?:number,duration:number,range?:Window,cutAt?:number}
// A timeline clip is both a position and a source. An uploaded file has no DAW
// position. Its edited result is anchored directly to the target selection.
export function planPlacement(input:Input,area:Window,source?:Source,relative=false){
    const ranged=area.end>area.start
    const {kind,duration}=input
    // Only a reference from the current selection may advance the destination
    // past that selection. A stale toggle or an upload retains its old anchor.
    const append=ranged&&kind==='extend'&&relative&&source?.position!==undefined&&
        source.range?.start===area.start&&source.range?.end===area.end
    const attached=append||(!ranged&&relative&&source?.position!==undefined)
    const layer=!!source&&['stem','add-part','isolate','remove','swap'].includes(kind)
    const offset=kind==='extend'?source!.duration:kind==='replace'?input.start:layer?source.cutAt??0:0
    const begin=append?area.end:attached?source!.position!+offset:area.start
    const length=layer?source.duration-offset:source&&!['extend','replace','inspire','sample'].includes(kind)?source.duration:duration
    const target=!attached&&ranged?Math.min(length,area.end-area.start):length
    return {begin,end:begin+target,offset,target}
}

export function actualWindow(placement:ReturnType<typeof planPlacement>,duration:number,fullSong=false){
    const {offset}=placement
    const target=fullSong?duration-offset:placement.target
    if(duration-offset<.05)throw Error('生成结果未覆盖请求区间。已保留原始音频，请先在生成记录中试听。')
    return {offset,target:Math.min(target,duration-offset),trim:offset>0||duration>target}
}

// Edit verbs on an occupied lane take precedence over "bass"/"chords" as
// instrument keywords. A request for accompaniment still creates a new part.
export function selectionAction(text:string,occupiedAudio:boolean,midi:boolean,revision:boolean):GenerationKind|undefined{
    const explicit=detectLyriaAction(text)
    if(explicit||midi||!occupiedAudio)return explicit
    if(/(?:分析|识别|转写|新建|再配|加一|另写|配一|伴奏|配和声|分析和弦|多少|如何|怎么|[?？])/.test(text))return
    if(revision||/(?:重来|重做这|重弹|重奏|重录|重写|重编|重新(?:生成|弹|演奏)|(?:弹|演奏|唱|打)得|再来一版|改(?:一下|写|成|动|这|一改)|修改|调整|润色|优化|换(?:个|一下|一种)|变得|变成|让.{0,10}更|(?:更|再).{0,8}(?:点|些)|(?:柔和|简[单洁]|明亮|清脆|稀疏|干净|温暖|有律动|有力|突出|轻快|丰富|激烈|轻柔)(?:点|些|一点|一些)|\b(?:redo|rewrite|replay|regenerate|modify|change|edit|make it|make this)\b)/i.test(text))return 'replace'
    return undefined
}

// Only a complete source may grow. A signed phrase can carry the rest of the
// original song as context; never paste those neighbouring sections as a tail.
export function editHasTail(kind:GenerationKind,decoded:number,target:number,offset:number,sourceSeconds?:number){
    return kind==='edit'&&offset===0&&!!sourceSeconds&&Math.abs(sourceSeconds-target)<=.08&&decoded>target+.25
}
