import type {FilmAnalysis} from './StudioFilmAnalysis'

export type Effect={name:string,prompt:string,startMs:number,durationMs:number,role?:'base_audio'|'reference_audio',audioKey?:string}
export type Draft={name:string,prompt:string,offset:number,length:number,enabled:boolean,ambient?:boolean}
export type EffectItem=Effect & {eventId:string,batchId:string,status:string,actualMs:number,reason?:string}
const bedDirection='只生成持续环境底声，不要突出动作、对白和音乐。'
export const millis=(sec:number)=>Math.round(sec*1000)
export const effectSeconds=(events:Effect[])=>events.reduce((sum,e)=>sum+Math.ceil(e.durationMs/1000),0)

// 分镜已是相对选区的时间，长视频分段偏移已经在 analyzeFilm 中处理。
export function suggestedEffects(parts:FilmAnalysis[],duration:number):Draft[]{
    const result:Draft[]=[]
    const bed=[...new Set(parts.map(p=>p.soundscape?.trim()).filter(Boolean))].join('。')
    if(bed)result.push({name:'环境底声',prompt:bed,offset:0,length:duration,enabled:true,ambient:true})
    // 有动作列表时使用独立起止时间。旧分镜仅用来填草稿，不与动作重复生成。
    const events=parts.flatMap(p=>p.events??p.cues.map(c=>({name:'',start:c.start,end:c.end,prompt:c.sfx})))
    for(const cue of events){
        const offset=Math.max(0,millis(cue.start)),length=Math.min(millis(cue.end),millis(duration))-offset
        if(!cue.prompt?.trim()||!Number.isFinite(length)||length<100)continue
        result.push({name:cue.name||'拟音 '+String(result.length+1).padStart(2,'0'),prompt:cue.prompt.trim(),offset:offset/1000,length:length/1000,enabled:result.length<12})
    }
    return result
}

// 选区和播放头仅在打开时读取一次。用户确认的事件清单才会转为任务。
export function planEffects(drafts:Draft[],origin:number,limit?:number,split=false,edit=false):Effect[]{
    const chosen=drafts.filter(d=>d.enabled)
    if(!chosen.length||chosen.length>12)throw Error('每批请选择 1 至 12 个声音。')
    const events=chosen.map(d=>{
        const offset=millis(d.offset),durationMs=millis(d.length),startMs=millis(origin)+offset
        if(!Number.isSafeInteger(startMs)||!Number.isSafeInteger(durationMs)||offset<0||durationMs<100||durationMs>300000||
           limit!==undefined&&offset+durationMs>millis(limit))throw Error('请检查起点和时长，单段需 0.1 至 300 秒，且不能超出选区。')
        if(!d.prompt.trim()||!d.name.trim())throw Error('请填写每一项的名称和声音描述。')
        const direction=edit?'':split?(d.ambient?bedDirection:'只生成描述的动作拟音，从开头起音，保留尾音，不要环境底声、对白和音乐。'):'只生成音效，不要对白和音乐。'
        const prompt=d.prompt.trim()+(direction?'\n'+direction:'')
        if([...prompt].length>10000)throw Error('描述太长，请精简至 9900 字以内。')
        return {name:d.name.trim(),prompt,startMs,durationMs}
    })
    if(effectSeconds(events)>600)throw Error('本批音效合计不能超过 600 秒，请减少勾选。')
    return events
}

export type EffectLane={kind:'ambient'|'foley',label:string,trackId?:string}
export type EffectAssignment={item:EffectItem,lane:EffectLane}

// 仅在本地安排轨道，不向服务端增加请求字段。历史记录也保留了生成时附加的环境声指令。
export function effectKind(event:Effect):EffectLane['kind']{
    return event.prompt.endsWith('\n'+bedDirection)?'ambient':'foley'
}

// 每个事件预留独立新轨。按时间排列，事件同名、首尾相接或乱序完成都不会合轨。
export function assignEffects(items:readonly EffectItem[]){
    const sorted=[...items].sort((a,b)=>a.startMs-b.startMs||b.durationMs-a.durationMs)
    const assignments=new Map<string,EffectAssignment>()
    for(const item of sorted){
        const lane:EffectLane={kind:effectKind(item),label:item.name}
        assignments.set(item.eventId,{item,lane})
    }
    return assignments
}
