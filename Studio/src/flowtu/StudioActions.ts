import type {Project} from '@opendaw/studio-core'
import {liteTracks} from './lite-track-edit'
import type {StudioHarmony} from './StudioHarmony'

/** Compact musical data only. No track names, project labels, PCM or file paths. */
export function scoreContext(h:StudioHarmony,performanceClock=false,redraw=false) {
    const n=(v:number)=>Number(v.toFixed(2))
    const factor=performanceClock?h.bpm/h.projectBpm:1
    const symbols=h.chords.filter(c=>/^[A-G][a-zA-Z0-9#♭♯/()+-]{0,14}$/.test(c.name))
        .slice(0,28).map(c=>n(c.beat*factor)+'='+c.name).join(' ')
    const contour=h.melody.slice(0,h.surroundings&&!performanceClock?14:36).map(m=>[n(m.beat*factor),m.pitch,n(m.length*factor)].join('/')).join(' ')
    return [
        performanceClock?`Meter ${h.meter}, use ${n(h.bpm)} BPM.`:`Meter ${h.meter}, project tempo ${n(h.projectBpm)} BPM.`,
        !performanceClock&&h.confidence.bpm>.35&&`Estimated performance tempo ${n(h.bpm)} BPM.`,
        h.confidence.key>.25&&`Likely key ${h.key}.`,
        h.tracks.length&&'Existing parts: '+h.tracks.slice(0,16).join(', ')+'.',
        symbols&&'Chords by quarter beat from selection start: '+symbols+'.',
        h.surroundings,
        contour&&'Reference phrase (quarter beat/MIDI pitch/duration): '+contour+'.',
        !redraw&&(symbols||contour)&&'Align to these changes and phrase gaps. Complement the existing lead without doubling it.'
    ].filter(Boolean).join(' ').slice(0,performanceClock?2350:1450)
}

const normalize=(s:string)=>s.normalize('NFKC').replace(/\s+/g,'').replaceAll('−','-').toLowerCase()
const muteSolo=/unmute|unsolo|静音|独奏|solo|mute/g
const dbVerb=/调低|调高|降低|提高|增加|减少|调到|调至|设为|设到|设成/g
const noAction='未改变音轨。要执行操作，请直接指定轨道和动作。'
const ambiguous='请明确指定一条音轨，例如「静音第 2 轨」「第 1 轨降低 3 dB」或「取消全部独奏」。'
const trackNumber=/^(?:第?([0-9一二两三四五六七八九十]+)(?:号|条)?(?:音轨|轨道|轨|通道)|(?:音轨|轨道|轨|通道|track)([0-9一二两三四五六七八九十]+))$/

function ordinal(token:string){
    if(/^\d+$/.test(token))return Number(token)
    if(!/^(?:[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])$/.test(token))return 0
    const digit=(s:string)=>'零一二三四五六七八九'.indexOf(s.replace('两','二'))
    const [high,low]=token.split('十')
    return low===undefined?digit(high):(high?digit(high):1)*10+(low?digit(low):0)
}

function targetUnits(p:Project,text:string,selected:string|undefined){
    const rows=liteTracks(p)
    // Resolve one complete target phrase. Never infer "all" or "first" from a substring.
    const query=text.replace(/^(?:把|将|给)/,'').replace(/(?:的?音量|的?声音)?的?$/,'')
    const all=/^(?:全轨|全工程|全部|所有|全体|all)(?:的?(?:音轨|轨道|轨|通道|tracks?))?$/.test(query)
    const number=trackNumber.exec(query)
    const current=/^(?:当前|选中|选择|这条|此|这个|该)(?:的)?(?:音轨|轨道|轨|通道)?$/.test(query)
    let targets=rows
    if(!all){
        if(number){
            const n=ordinal(number[1]??number[2])
            if(!Number.isSafeInteger(n)||n<1||n>rows.length)throw Error('找不到这个轨号。工程当前有 '+rows.length+' 条轨道。')
            targets=rows.slice(n-1,n)
        }else if(!query||current){
            targets=rows.filter(row=>row.id===selected)
        }else{
            const name=query.replace(/(?:音轨|轨道|轨|通道)$/,'')
            if(!name||/全部|所有|第.+轨|除外|之外|[，,、+&]/.test(name))throw Error(ambiguous)
            const key=(s:string)=>normalize(s).replace(/贝司|bass/g,'贝斯')
            const exact=rows.filter(row=>key(row.label)===key(query))
            const stripped=rows.filter(row=>key(row.label)===key(name))
            targets=exact.length?exact:stripped.length?stripped:rows.filter(row=>key(row.label).includes(key(name)))
        }
    }
    const units=[...new Set(targets.map(r=>r.unit.box))]
    if(!units.length||(!all&&units.length!==1))throw Error(ambiguous)
    return units
}

const actions:Record<string,string>={'播放':'play','暂停':'play','停止':'play','停止播放':'play','回到开头':'start','回到起点':'start','回到结尾':'end',
        '撤销':'undo','撤回':'undo','重做':'redo','打开混音器':'show-mix','打开调音台':'show-mix','打开素材库':'library','适配时间线':'fit','放大时间线':'zoom','缩小时间线':'shrink'}
const commandText=(raw:string)=>normalize(raw).replace(/^(?:请帮我|麻烦帮我|帮我|请|麻烦)/,'').replace(/[。!]+$/,'')
export const isWorkbenchCommand=(raw:string)=>Object.hasOwn(actions,commandText(raw))

/** Interpret a single direct request. Statements, negations, unscoped targets and compound
 * instructions must not turn into a different command by dropping unrecognized words. */
export function studioAction(p:Project,raw:string,selected:string|undefined,run:(s:string)=>void,playing:boolean){
    const text=commandText(raw)
    if(Object.hasOwn(actions,text)){
        const id=actions[text]
        if(id!=='play'||playing!==(text==='播放'))run(id)
        return '工作台 · '+text
    }
    if(/生成|创作|编曲|伴奏|歌词|写一段|加一段|配一段|独奏曲|midi|solo(?:guitar|piano|bass)/.test(text))return
    const switches=text.match(muteSolo)??[],volume=text.match(dbVerb)??[]
    if(!switches.length&&(!volume.length||!/(?:db|分贝)/.test(text)))return
    if(/不|别|勿|禁止|无需|不用|先别|怎么|为何|如何|是否|为什么|假如|如果|例如|[吗呢?]|do(?:n't|not)|don’t|never|except/.test(text))return noAction
    if(switches.length+volume.length!==1||/[,，、;；。]|然后|并且|同时|除了/.test(text))
        throw Error('一次只能调整一个目标。'+ambiguous)
    const verb=switches[0]??volume[0]
    if(!verb)return
    if(switches.length){
        const [left,right]=text.split(verb)
        const cancel=/取消|解除|关闭/
        const off=verb.startsWith('un')||cancel.test(left)
        const prefix=left.replace(/^(?:取消|解除|关闭)|(?:取消|解除|关闭)$/,'')
        if(prefix&&right||cancel.test(prefix+right)||/(?:db|分贝)/.test(text))throw Error(ambiguous)
        const units=targetUnits(p,prefix||right,selected)
        const field=/静音|mute/.test(verb)?'mute':'solo'
        if(units.every(u=>u[field].getValue()===!off))return '音轨已处于指定状态。'
        p.editing.modify(()=>{for(const unit of units)unit[field].setValue(!off)},true)
        return '已调整 '+units.length+' 条音轨 · '+text+' · 可撤销'
    }
    const amount=text.match(/([+-]?\d+(?:\.\d+)?)(?:db|分贝)$/)
    if(!amount)throw Error('请在最后写明音量，例如「第 2 轨降低 3 dB」。')
    const [left,right]=text.slice(0,amount.index).split(verb)
    if(right===undefined||left&&right&&right!=='音量')throw Error(ambiguous)
    const units=targetUnits(p,left||right,selected)
    const absolute=/调到|调至|设为|设到|设成/.test(verb)
    const db=Number(amount[1])
    if(!Number.isFinite(db)||Math.abs(db)>96||absolute&&db>6||!absolute&&db<0)
        throw Error('相对调整请用正数。指定音量时范围为 −96 至 +6 dB。')
    const delta=/低|减少/.test(verb)?-db:db
    const levels=units.map(unit=>absolute?db:Math.max(-96,Math.min(6,Math.max(-96,unit.volume.getValue())+delta)))
    if(units.every((u,i)=>u.volume.getValue()===levels[i]))return '音量已处于指定值或达到调节边界。'
    p.editing.modify(()=>units.forEach((u,i)=>u.volume.setValue(levels[i])),true)
    return '已调整 '+units.length+' 条音轨 · '+text+' · 可撤销'
}
