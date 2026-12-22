import {LoopableRegion, PPQN} from '@opendaw/lib-dsp'
import {UUID} from '@opendaw/lib-std'
import {AudioUnitBoxAdapter, NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {Note} from './commands'
import type {StudioMidiModel, StudioMidiResult} from './StudioMidi'
import {takeRegion} from './scoring-model'
import {replaceInside} from './range-replacement-edit'

const changes = {
    sparse:/简单|简化|简洁|简约|精简|清爽|稀疏|疏一点|留白|少(?:点|些|一点)|减少音符|太密|太复杂|太花|simpl(?:er|ify)|sparse|fewer|less busy/i,
    dense:/复杂|丰富|密一点|密集|多一点|多加|多些|加花|denser|busier|more notes/i,
    up:/升高|升[一1]个?八度|高一点|高八度|高[一1]个?八度|上移|octave up|higher/i,
    down:/降低音高|降[一1]个?八度|低一点|低八度|低[一1]个?八度|下移|octave down|lower/i,
    short:/短一点|短些|短促|断奏|shorter|staccato/i,
    long:/长一点|延长音|长些|连奏|连贯|legato|longer/i,
    softer:/轻一点|轻一些|弱一点|弱一些|轻柔一点|柔和一点|轻些|小点声|softer|quieter/i,
    harder:/重一点|重一些|强一点|强一些|有力一点|louder|stronger/i,
    groove:/更有律动|切分一点|摇摆一点|更摇摆|更有节奏|更有动感|more swing|groovier/i
}

export function isStudioMidiRevision(text: string) {
    // "不新建轨道" applies to insertion, not to the requested revision.
    const command=text.replace(/(?:不要|不用|无需|别|不需要|不)\s*(?:再|另)?(?:新建|新增|新开|另建|另开|增加)(?:一条)?(?:新)?(?:音轨|轨道|轨)?/g,'')
    if (/不要|不用|无需|别|取消|如何|怎么|[吗？?]|不想|不需要|新建|新增|另[加写建开]|另外|再(?:加|配|来|写|生成)一|^帮我(?:配|写|加|生成)|生成一段|配一段|写一段|new track/i.test(command)) return false
    const explicit=/(?:修改|改写|调整|简化|精简|重写|改一下).{0,16}(?:这段|选中|选区|刚才|上次|原轨|原来|midi|音符)|(?:选中|刚才|上次|原轨|原来|这段).{0,16}(?:修改|改写|调整|简化|精简|改成|改为|重写|改一下)/i.test(command)
    if (explicit) return true
    return !/\d+\s*(?:小节|bars?)|生成|加一段|来一段/i.test(command)&&Object.values(changes).some(re=>re.test(command))
}

export function performanceNotes(region: NoteRegionBoxAdapter, start: number, end: number, max=4096) {
    const events=region.optCollection.unwrapOrNull()?.events.asArray() ?? []
    const notes:Note[]=[]
    if (!events.length || region.loopDuration <= 0) return notes
    const from=Math.max(region.position,start), to=Math.min(region.complete,end)
    if (to<=from || events.length * Math.ceil((to-from)/region.loopDuration)>65536) return notes
    for(const loop of LoopableRegion.locateLoops(region,from,to)) {
        for(const event of events) {
            const onset=Math.max(loop.resultStart,loop.rawStart+event.position)
            const off=Math.min(loop.resultEnd,loop.rawStart+event.complete)
            if(off<=onset || event.velocity<=0 || !event.chance)continue
            notes.push({beat:(onset-start)/PPQN.Quarter,length:(off-onset)/PPQN.Quarter,
                pitch:event.pitch, velocity:event.velocity})
            if(notes.length>=max)return notes
        }
    }
    return notes
}

function revise(notes:Note[], prompt:string, beats:number) {
    if(!isStudioMidiRevision(prompt)||!Object.values(changes).some(re=>re.test(prompt)))throw Error('试试「简单一点」「更丰富一点」「升一个八度」或「轻一点」。')
    const match=(key:keyof typeof changes)=>changes[key].test(prompt)
    const onsets=[...new Set(notes.map(n=>n.beat))].sort((a,b)=>a-b)
    if(match('sparse')) {
        if(onsets.length>1) {
            const kept=new Set(onsets.filter((_,i)=>i%2===0))
            notes=notes.filter(n=>kept.has(n.beat))
        } else if(notes.length>1)notes=notes.sort((a,b)=>a.pitch-b.pitch).slice(0,Math.ceil(notes.length/2))
        else throw Error('这一段只剩一个音符了，可以试试「延长音符」或「轻一点」。')
    } else if(match('dense')) {
        notes=notes.flatMap(n=>{
            const next=onsets.find(b=>b>n.beat) ?? beats
            const space=next-n.beat
            if(space<.125)return [n]
            const step=Math.min(.5,space*.5)
            return [{...n,length:Math.min(step*.88,n.length)},
                {...n,beat:n.beat+step,length:Math.min(step*.7,n.length),velocity:n.velocity*.78}]
        })
    }
    const shift=match('up')?12:match('down')?-12:0
    const scale=match('softer')?.72:match('harder')?1.22:1
    return notes.map(n=>{
        const pitch=n.pitch+shift, velocity=Math.min(1,n.velocity*scale)
        const delay=match('groove')&&n.beat%2!==0?Math.min(.14,n.length*.4):0
        const next=onsets.find(b=>b>n.beat) ?? beats
        const length=match('short')?n.length*.65:match('long')?Math.max(n.length,(next-n.beat)*.98):n.length
        return {pitch,velocity,beat:n.beat+delay,length:length-delay}
    })
}

function readTarget(project:Project,clipId:string,area?:StudioMidiResult['selection']) {
    const clip=takeRegion(project,clipId)
    if(!(clip instanceof NoteRegionBoxAdapter))throw Error('找不到上次的 MIDI，请先选择要修改的 MIDI 片段。')
    if(project.isRecording())throw Error('请先结束录音。')
    const track=clip.trackBoxAdapter.unwrap()
    if(project.audioUnitFreeze.isFrozen(project.boxAdapters.adapterFor(track.audioUnit,AudioUnitBoxAdapter)))throw Error('请先解冻这条轨道。')
    const scoped=area&&area.end>area.start
    if(scoped&&(area.placement||area.clipId&&area.clipId!==clipId||
        area.trackId&&area.trackId!==UUID.toString(track.uuid)))
        throw Error('工程或选区已变化，请核对后再创建。')
    const start=scoped?Math.max(clip.position,Math.round(project.tempoMap.secondsToPPQN(area.start))):clip.position
    const end=scoped?Math.min(clip.complete,Math.round(project.tempoMap.secondsToPPQN(area.end))):clip.complete
    const beats=(end-start)/PPQN.Quarter
    const live=performanceNotes(clip,start,end)
    if(!live.length||live.length>2048)throw Error('请选择包含 1 至 2048 个可播放音符的 MIDI 片段。')
    return {clip,track,start,end,beats,live}
}

/** Keep project identifiers local. Check the source again after the model round trip. */
export function prepareMidiRevision(project:Project,clipId:string,area:StudioMidiResult['selection']) {
    const target=readTarget(project,clipId,area)
    const {start,end,live,beats,track}=target
    const selection={clipId,trackId:UUID.toString(track.uuid),start:project.tempoMap.ppqnToSeconds(start),
        end:project.tempoMap.ppqnToSeconds(end)}
    const rounded=(v:number)=>Number(v.toFixed(3))
    const entries=live.map(n=>[rounded(n.beat),n.pitch,rounded(n.length),rounded(n.velocity)].join('/'))
    return {selection,guide(budget:number){
        const header='\nRevise these existing MIDI notes in place. Return the whole revised part within '+rounded(beats)+
            ' quarter beats. Original beat/pitch/length/velocity ('+live.length+' notes, sampled if long): '
        if(header.length+entries.join(' ').length<=budget)return header+entries.join(' ')
        const count=Math.floor((budget-header.length)/Math.max(...entries.map(s=>s.length+1)))
        if(count<1)throw Error('请缩短指令，为原轨音符留出空间。')
        return header+Array.from({length:count},(_,i)=>entries[Math.floor(i*entries.length/count)]).join(' ')
    },apply(model:StudioMidiModel){
        const now=readTarget(project,clipId,selection)
        if(now.track!==track||now.start!==start||now.end!==end||JSON.stringify(now.live)!==JSON.stringify(live))
            throw Error('等待模型时 MIDI 片段已变化，请重新选择后再试。')
        return reviseStudioMidi(project,clipId,'',model,selection)
    }}
}

/** Only the named region changes. replaceInside also detaches mirrored event collections. */
export function reviseStudioMidi(project: Project, clipId: string, prompt: string, model?: StudioMidiModel, area?:StudioMidiResult['selection']):StudioMidiResult {
    const {clip,track,start,end,beats,live}=readTarget(project,clipId,area)
    const notes=model?.notes ?? revise(live,prompt,beats)
    if(!Array.isArray(notes)||!notes.length||notes.length>2048||notes.some(n=> !n ||
        !Number.isInteger(n.pitch)||n.pitch<0||n.pitch>127 || !Number.isFinite(n.velocity)||!(n.velocity>0&&n.velocity<=1)||
        !Number.isFinite(n.beat)||n.beat<0||Math.round(n.beat*PPQN.Quarter)>=end-start||
        !Number.isFinite(n.length)||n.length<=0||n.beat+n.length>beats+1e-5))
        throw Error('这些音符超出片段或 MIDI 范围，原片段未改动。')
    const middle=replaceInside(project,clipId,{start,end},{notes},clip.label)
    return {selection:{clipId:middle, trackId:UUID.toString(track.uuid),start:project.tempoMap.ppqnToSeconds(start),
        end:project.tempoMap.ppqnToSeconds(end)},noteCount:notes.length,
        message:'已在原轨更新「'+clip.label+'」 · '+live.length+' → '+notes.length+' 个音符。可撤销。'}
}
