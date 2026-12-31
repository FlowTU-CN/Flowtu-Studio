import {requestedParts} from './lyria-actions.ts'
import {murekaParts} from './mureka-workbench.ts'
import {murekaModes,namedMusic,slotAction,unsupportedMureka} from './studio-creation.ts'
import {creativeRequest,specialTask,splitSongBrief,type ModeChoice,type StudioAction} from './smart-music.ts'

// 仅识别完整的单条命令。听音、混音、复听等复合请求仍然交给制作人判断。
const command=/^(?:请|麻烦|帮我|给我|请帮我|麻烦你)?(?:用|使用)?(Mureka|Lyria)?(?:帮我|给我)?(.+?)[。！!]?$/i
export function olaShortcut(text:string):StudioAction|undefined {
    const match=command.exec(text.replace(/\s+/g,''))
    const task=match?.[2]
    if(!task)return
    if(/^(?:局部改词|修改(?:选区|这段|局部)?歌词|替换(?:选区|这段|局部)?歌词)$/.test(task))return 'lyrics'
    if(/^(?:按乐器)?(?:分轨|分离|拆分|提取)(?:一下)?(?:鼓组?|人声|主唱|贝斯|钢琴|吉他|伴奏|乐器|音轨|声部|各声部)?$/.test(task))return 'separate'
    if(match?.[1]?.toLowerCase()==='mureka'&&
        /^(?:新增|添加|加|生成)(?:一个|一条|一段|个|条)?(?:贝斯|低音贝司|贝司|鼓组?|钢琴|吉他|键盘|弦乐|合成器|打击乐|人声|bass)(?:声部|独奏轨|轨道|音轨|轨)?$/i.test(task))
        return 'stem'
    return undefined
}

// OLA 的模型和草稿只用于当前任务。Mureka 的 replace 代表改词，Lyria 的同名操作代表重绘。
export function olaWorkbench(text:string,kind:StudioAction,music:ModeChoice,selected:boolean) {
    let action=kind
    const provider=namedMusic(text)
    if(provider==='suno')throw Error('Suno 暂不可用，请选择其他音乐模型。')
    music=provider??music
    const words=splitSongBrief(text).lyrics
    const lyrics=kind==='lyrics'||kind==='replace'&&(music==='mureka'||/改词|歌词|lyrics/i.test(text))
    if(lyrics)action=music==='mureka'?'replace':'lyrics'
    else if(music==='mureka'){
        action=kind==='isolate'?'separate':slotAction(kind,music)??kind
        if(action!=='backing'&&!murekaModes.includes(action))throw Error(unsupportedMureka)
    }else if(specialTask(kind)&&kind!=='hum'){
        if(provider==='lyria')throw Error('当前模型暂不支持这项操作。')
        music='flowtu'
    }
    const parts=specialTask(action)||lyrics||action==='separate'?[]:requestedParts(text.replace(/(?:低音)?贝司/g,'贝斯'))
    const direct=music==='mureka'&&action==='stem'&&selected&&parts.length===1&&
        creativeRequest(text)&&murekaParts.some(id=>id===parts[0])&&!/混音|复听|再调整|\b(?:mix|review)\b/i.test(text)
    // 只有显式歌词可以写进替换歌词框，不能把“帮我局部改词”唱出来。
    const prompt=lyrics?(action==='replace'?words:words?'歌词：'+words:''):text
    return {action,music,parts,direct,prompt}
}
