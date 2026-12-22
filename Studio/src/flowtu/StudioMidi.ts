import {markSystemTrack} from './NightFerryLabels'
import {caption} from './workbench-copy'
import {PPQN, type AudioData} from '@opendaw/lib-dsp'
import {UUID} from '@opendaw/lib-std'
import {AudioRegionBoxAdapter, type InstrumentFactory} from '@opendaw/studio-adapters'
import type {AudioUnitBox} from '@opendaw/studio-boxes'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import type {Note, Tone} from './commands'
import type {SimpleSelection} from './simple-types'
import type {PitchInput,PitchSpan} from './StudioMidiPitch'
import {parseStudioPattern, studioPattern, studioVariation} from './StudioMidiPatterns'
import {isDrumPrompt, stripDrumPrompt, studioDrums} from './StudioMidiDrums'
import {arrangeMidi, cleanMidiPrompt, harmonyRequest} from './StudioMidiArrangement'
import {analyzeStudioHarmony, type StudioHarmony} from './StudioHarmony'
import {pickupInfo} from './StudioConductor'
import {liteTracks} from './lite-track-edit'
export {isStudioMidiRevision, reviseStudioMidi} from './StudioMidiRevision'
import {assignStudioTint} from './StudioPalette'
import {takeRegion} from './scoring-model'
import {renderAsset} from './take-audition'
import {timelinePosition} from './timeline-seek'
import {setMidiTrackName} from './track-name'
import {setUnitTone, toneFactory} from './track-sound'
import {createSampledInstrument,sampledTone} from './StudioInstruments'
import {instrumentPreset,loadInstrument,type FluidPreset} from './StudioSoundfonts'

export type StudioMidiModel = {notes: Note[]; tone?: Tone; bars?: number}
export type StudioMidiResult = {selection: SimpleSelection; noteCount: number; message: string}
const names: Record<Tone, string> = {
    keys: '电钢琴', bass: '贝斯', pad: '氛围铺底', pluck: '拨弦', lead: '合成主音', bell: '钟琴'
}
const Q = PPQN.Quarter
const barEnd = (project: Project, start: number) => start + project.timelineBoxAdapter.signatureTrack.barLengthAt(start)

type MidiOptions = {transcription?: 'melody'|'hum'; preset?: FluidPreset; vocalHarmony?: boolean; insideEdit?:boolean; configure?:(box:AudioUnitBox,id:string)=>void}
function insert(project: Project, start: number, end: number, notes: Note[], tone: Tone, warm: boolean,
                source: Pick<SimpleSelection,'clipId'|'trackId'>, {transcription,preset,vocalHarmony,insideEdit,configure}: MidiOptions = {}): StudioMidiResult {
    if (project.isRecording()) throw Error('请先结束录音。')
    if (typeof tone !== 'string' || !Object.hasOwn(names, tone) || !Array.isArray(notes) || notes.length > 2048)
        throw Error('MIDI 音色无效，或返回的音符过多。')
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > 0x7fffffff)
        throw Error('请重新选择有效的 MIDI 范围。')
    // Validate model output before entering the native transaction. The only model-controlled
    // fields written to the project are bounded note values and one of the built-in patches.
    const events = notes.flatMap(n => {
        if (!n || !Number.isInteger(n.pitch) || n.pitch < 0 || n.pitch > 127 ||
            !Number.isFinite(n.beat) || n.beat < 0 || !Number.isFinite(n.length) || n.length <= 0 ||
            !Number.isFinite(n.velocity) || n.velocity <= 0 || n.velocity > 1) throw Error('收到无效 MIDI 音符，未修改工程。')
        const position = Math.round(n.beat * Q)
        const duration = Math.min(end - start - position, Math.round(n.length * Q))
        return duration > 0 ? [{position, duration, velocity: n.velocity, pitch: n.pitch}] : []
    })
    if (!events.length) throw Error(transcription ? '没有检测到稳定音高。请选择清晰的单旋律片段。' : '指定范围内没有有效音符。')
    const anchor = source.clipId && takeRegion(project,source.clipId)
    // A completely empty lane has no region to anchor to.
    if (source.clipId && !anchor) throw Error('所选片段已改变，请重新选择。')
    if (source.trackId && anchor && !liteTracks(project).some(row=>row.id===source.trackId&&row.clips.some(c=>c.id===source.clipId)))
        throw Error('工程或选区已变化，请核对后再创建。')
    const origin = anchor ? anchor.trackBoxAdapter.unwrapOrNull()?.audioUnit :
        source.trackId ? liteTracks(project).find(row=>row.id===source.trackId)?.unit.box : undefined
    if(source.trackId&&!origin)throw Error('目标轨道已移除，请重新选择。')
    const hum = transcription === 'hum'
    const label = hum ? '哼唱钢琴' : transcription ? '旋律转写' : vocalHarmony ? '和声' : preset?.bank===128 ? '鼓组' :
        preset?.program===0 ? '钢琴' : preset?.program===4 ? names.keys : preset?.program===33 ? names.bass :
            preset?.name ?? names[tone]
    const titleKey=label+' · MIDI'
    const name=caption(titleKey)
    const write = () => {
        const factory: InstrumentFactory<void> = toneFactory(tone)
        const product = preset ? createSampledInstrument(project,preset,name) :
            project.api.createInstrument(factory, {name})
        const unit = product.audioUnitBox
        if (origin) project.api.placeAudioUnit(unit, origin.index.getValue() + 1)
        if (hum) unit.mute.setValue(true)
        unit.volume.setValue(preset?.bank===128 ? -8 : -15)
        if (!preset) setUnitTone(project, unit, tone, warm, false)
        const trackTitle=product.instrumentBox.label.getValue()
        setMidiTrackName(unit, vocalHarmony?name:trackTitle)
        markSystemTrack(project,UUID.toString(product.trackBox.address.uuid),titleKey,trackTitle)
        assignStudioTint(project, unit)
        const owner = project.api.createNoteRegion({trackBox: product.trackBox, position: start, duration: end - start, name})
        markSystemTrack(project,UUID.toString(owner.address.uuid),titleKey,name)
        for (const event of events) project.api.createNoteEvent({owner, ...event})
        // Selecting the result is part of the same edit. A separate native
        // selection after commit would consume the first Undo by itself.
        configure?.(unit,UUID.toString(product.trackBox.address.uuid))
        if(!insideEdit||configure){
            project.regionSelection.deselectAll()
            project.selection.select(owner)
        }
        const length = project.timelineBox.durationInPulses
        if (end > length.getValue()) length.setValue(end)
        return {
            selection: {clipId: UUID.toString(owner.address.uuid), trackId: UUID.toString(product.trackBox.address.uuid),
                start: project.tempoMap.ppqnToSeconds(start), end: project.tempoMap.ppqnToSeconds(end)},
            noteCount: events.length,
            message: label + '已加入新 MIDI 轨，共 ' + events.length + ' 个音符。' +
                (hum ? '钢琴轨已静音。取消静音即可试听。' : transcription ? '仅提取单旋律，原音频已保留。' : '')
        }
    }
    if(insideEdit){
        if(!project.boxGraph.inTransaction())throw Error('工程或选区已变化，请核对后再创建。')
        return write()
    }
    return project.editing.modify(write,true).unwrap()
}

function anchorClip(project:Project, selection:SimpleSelection) {
    if(selection.clipId||!selection.trackId)return selection.clipId
    const row=liteTracks(project).find(r=>r.id===selection.trackId)
    return (row?.clips.find(c=>c.start<selection.end&&c.end>selection.start)??row?.clips[0])?.id
}

function plan(project: Project, selection: SimpleSelection, prompt: string, model?: StudioMidiModel) {
    const clip = selection.clipId ? takeRegion(project, selection.clipId) : undefined
    if (selection.clipId && !clip) throw Error('所选片段已改变，请重新选择。')
    const ranged = selection.end > selection.start
    const cursor = Math.round(ranged ? project.tempoMap.secondsToPPQN(selection.start) :
        clip?.position ?? (selection.start > 0 ? project.tempoMap.secondsToPPQN(selection.start) : timelinePosition(project)))
    // A count-in before the first downbeat is not bar one. Respect explicit clip/range edges.
    const start = ranged || clip ? cursor : Math.max(cursor,pickupInfo(project).first)
    // A range defines both edges, including partial bars. A text/model bar count is
    // a fallback only when starting from the playhead without a selection.
    const local = model === undefined ? parseStudioPattern(project, prompt, start, ranged) : undefined
    const explicit = ranged ? undefined : model?.bars ?? (local?.timed ? local.command.bars : undefined)
    if (explicit !== undefined && (!Number.isInteger(explicit) || explicit < 1 || explicit > 32))
        throw Error('一次可生成 1 至 32 小节的 MIDI。')
    const until = explicit ? undefined : ranged ? project.tempoMap.secondsToPPQN(selection.end) : clip?.complete
    const bars = [start]
    while (until !== undefined ? bars.at(-1)! < Math.round(until) : bars.length <= (explicit ?? 4)) {
        if (bars.length > 32) throw Error('一次可生成最多 32 小节，请框选更短的一段。')
        bars.push(barEnd(project, bars.at(-1)!))
    }
    const end = Math.round(until ?? bars.at(-1)!)
    return {local, start, end, bars}
}

/** Model note times are in quarter-note beats relative to the target. Never change tempo, overwrite a track or apply arbitrary commands. */
export function createStudioMidi(project: Project, selection: SimpleSelection, prompt: string, model?: StudioMidiModel, variation = 0, harmony?:StudioHarmony, configure?:MidiOptions['configure']) {
    const {local, start, end, bars} = plan(project, selection, harmony?cleanMidiPrompt(prompt):prompt, model)
    const notes = local ? studioVariation(project, selection.clipId, local.command, start, end, variation) ??
        (harmony ? arrangeMidi(local.command,harmony,start,end,bars,variation) : undefined) ??
        studioPattern(project, local.command, bars, variation) : model?.notes
    if (!notes) throw Error('模型没有返回 MIDI 音符。')
    const tone=local?.command.tone ?? model?.tone ?? 'keys'
    return insert(project, start, end, notes, tone, !!local?.command.warm, selection, {
        insideEdit:!!configure, configure,
        preset:configure&&model?.tone==='keys'&&isDrumPrompt(prompt)?instrumentPreset({program:0,isDrum:true}):
            sampledTone(harmony?cleanMidiPrompt(prompt):prompt,tone),
        vocalHarmony:!!harmony&&harmonyRequest(prompt)
    })
}

export async function createStudioMidiFromPrompt(service: StudioService, selection: SimpleSelection, prompt: string,
                                                 model?: StudioMidiModel, variation = 0, signal?: AbortSignal, harmony?: StudioHarmony, current?: () => boolean) {
    signal?.throwIfAborted()
    if (!service.hasProfile) throw Error('请先打开工程。')
    const project = service.project
    if (!isDrumPrompt(prompt) || model && model.tone!=='keys') {
        if (!harmony && !model && selection.end>selection.start && /配|伴奏|伴唱|和声|accompan|harmoni[sz]e/i.test(prompt))
            harmony=await analyzeStudioHarmony(service,selection,signal)
        signal?.throwIfAborted()
        if(!service.hasProfile||service.project!==project)throw Error('工程已切换，请重新选择。')
        if(current && !current())throw Error('工程或选区已变化，请核对后再创建。')
        return createStudioMidi(project, selection, prompt, model, variation, harmony)
    }
    // Freeze the insertion point before loading. Abort on document edits, but allow the transport to advance.
    const {start, end, bars} = plan(project, selection, stripDrumPrompt(prompt), model)
    const anchor = anchorClip(project,selection)
    let changed = false
    const observer = project.editing.subscribe(() => {changed = true})
    try {
        const program=/808|trap/i.test(prompt)?25:/brush|鼓刷/i.test(prompt)?40:/jazz|爵士/i.test(prompt)?32:
            /rock|摇滚/i.test(prompt)?16:/electronic|电子/i.test(prompt)?24:0
        const kit = instrumentPreset({program,isDrum:true})
        await loadInstrument(project,kit.font)
        signal?.throwIfAborted()
        if (!service.hasProfile || service.project !== project || changed || (anchor && !takeRegion(project, anchor)))
            throw Error('工程或片段已变化，请重新生成鼓组。')
        if(current && !current())throw Error('工程或选区已变化，请核对后再创建。')
        return insert(project, start, end, model?.notes ?? studioDrums(prompt, bars, variation), 'keys', false, selection, {preset:kit})
    } finally {observer.terminate()}
}

export async function detectStudioPitch(audio: PitchInput | AudioData, signal: AbortSignal) {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./StudioMidiPitch.worker.ts', import.meta.url), {type: 'module'})
    let abort: (() => void) | undefined
    try {
        return await new Promise<PitchSpan[]>((resolve, reject) => {
            worker.onmessage = event => resolve(event.data)
            worker.onerror = () => reject(Error('本机音高分析失败，请重试。'))
            abort = () => reject(signal.reason)
            signal.addEventListener('abort', abort, {once: true})
            // Shared AudioData and ordinary AudioBuffer channels both stay attached.
            worker.postMessage({frames: audio.frames, sampleRate: audio.sampleRate})
        })
    } finally {
        if (abort) signal.removeEventListener('abort', abort)
        worker.terminate()
    }
}

/** Convert both edges of each note through the absolute tempo map. Rounding
 * endpoints before subtracting keeps adjacent notes monophonic across ramps. */
export function studioMelody(project:Project, area:SimpleSelection, spans:PitchSpan[], transcription:'melody'|'hum'){
    const tick=(time:number)=>Math.round(project.tempoMap.secondsToPPQN(time))
    const start=tick(area.start),end=tick(area.end)
    const relative=(seconds:number)=>Math.max(0,tick(area.start+seconds)-start)
    const notes=spans.map(({pitch,velocity,from,until})=>{
        const onset=relative(from)
        return {pitch,velocity,beat:onset/Q,length:(relative(until)-onset)/Q}
    })
    const preset=instrumentPreset({program:0,isDrum:false})
    const current=()=>start===tick(area.start)&&end===tick(area.end)&&spans.every(({from,until},i)=>{
        const onset=relative(from)
        return notes[i].beat===onset/Q && notes[i].length===(relative(until)-onset)/Q
    })
    return {start,end,preset,current,write:(target:Project,insideEdit=false)=>
        insert(target,start,end,notes,'keys',true,area,{transcription,preset,insideEdit})}
}

export async function audioToStudioMidi(service: StudioService, clipId: string, signal?: AbortSignal, area?:SimpleSelection, current?:()=>boolean) {
    if (!service.hasProfile) throw Error('请先打开工程。')
    const project = service.project
    const clip = takeRegion(project, clipId)
    if (!(clip instanceof AudioRegionBoxAdapter)) throw Error('请选择一个音频片段。')
    const scoped=area&&area.end>area.start
    if(scoped&&(area.placement||area.clipId&&area.clipId!==clipId||
        area.trackId&&!liteTracks(project).some(r=>r.id===area.trackId&&r.clips.some(c=>c.id===clipId))))
        throw Error('工程或选区已变化，请核对后再创建。')
    const start=Math.round(scoped?Math.max(clip.position,project.tempoMap.secondsToPPQN(area.start)):clip.position)
    const end=Math.round(scoped?Math.min(clip.complete,project.tempoMap.secondsToPPQN(area.end)):clip.complete)
    let max = start
    for (let i = 0; i < 64 && max < end; i++) max = barEnd(project, max)
    const seconds = project.tempoMap.intervalToSeconds(start, end)
    if (end > max || seconds > 300.001) throw Error('一次可转写最多 64 小节、5 分钟。请先切分片段。')
    if (seconds < .1) throw Error('片段过短，请选择至少 0.1 秒的单旋律。')
    if (project.isRecording()) throw Error('请先结束录音。')
    const timeout = AbortSignal.timeout(120000)
    const cancel = signal ? AbortSignal.any([timeout, signal]) : timeout
    let changed = false
    const watch = () => {changed = true}
    const region = clip.subscribeChange(watch), tempo = project.tempoMap.subscribe(watch)
    changed = false // VaryingTempoMap catches up immediately on subscription.
    try {
        // The isolated, dry bounce respects source offsets, loops, trims and stretch.
        cancel.throwIfAborted()
        const audio = await renderAsset(project, clipId, 48000, cancel, [clipId], {start, end}, true)
        const spans = await detectStudioPitch(audio, cancel)
        cancel.throwIfAborted()
        if (!service.hasProfile || service.project !== project || changed || takeRegion(project, clipId) !== clip)
            throw Error('工程、速度或片段已变化，请重新转换。')
        if(current && !current())throw Error('工程或选区已变化，请核对后再创建。')
        return studioMelody(project,{clipId,trackId:area?.trackId,start:project.tempoMap.ppqnToSeconds(start),
            end:project.tempoMap.ppqnToSeconds(end)},spans,'melody').write(project)
    } finally {
        region.terminate()
        tempo.terminate()
    }
}
