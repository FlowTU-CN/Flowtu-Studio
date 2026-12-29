import {analysisEndpoint, hasAnalysisHost} from './studio-transport.mjs'
import {chooseHarmonyEngine,checkHarmonyAccess,rateLimitMessage,withHarmonyDeadline,type HarmonyEngine} from './harmony-service'
import {PPQN} from '@opendaw/lib-dsp'
import {referenceRate,referenceWav} from './analysis/reference-wav'
import {showScorePanel} from './analysis/score-panel'
import {harmonyDisplay,showHarmonyReport,type HarmonyReport} from './analysis/harmony-display'
import {AudioRegionBoxAdapter,MetaData,TrackType} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {analyzeStudioHarmony} from './StudioHarmony'
import {fillMissing,harmonyOutcome,harmonySources,missingHarmony,normalizeHarmony,platformHarmony,type HarmonyResult,type HarmonyScope} from './TimelineHarmony'
import {type ChordPoint,chordTrackKey,mergeChords,readChordTrack} from './StudioChordTrack'
import {keyName,songKeyId} from './StudioConductor'
import {collabRevision} from './CollabProject'
import {autoMatchInstrument,insertVoices,transcribedVoices,type Transcription} from './StudioInstruments'
import {readMidi} from './media-import'
import {liteTracks} from './lite-track-edit'
import {renderAsset} from './take-audition'
import type {SimpleSelection} from './simple-types'
import type {BeginGeneration} from './GenerationPulse'
import {labels,mountTempoCalibration,requestAnalysis} from './analysis/runtime.js'

const actions=new Map([
    ['score-pdf','生成五线谱'],
    ['edit-tempo-grid','音频节奏校准'],
    ['analyze-chords','分析和声'],['analyze-all-chords','分析全曲和声'],['calibrate-tempo','校准速度'],
    ['split-instruments','按乐器拆分'],['dettato','音频转多乐器 MIDI'],['match-instruments','自动匹配音色']
])
type Options={selection:()=>SimpleSelection;select:(area:SimpleSelection)=>void;canEdit?:()=>boolean;tell:(msg:string)=>void;begin:BeginGeneration;
    dock:()=>HTMLElement|null;seek:(seconds:number)=>void
    action?:(action:string)=>void;refresh:()=>void;onTempoApplied:()=>void;onChordsApplied:()=>void}
type Row=ReturnType<typeof liteTracks>[number]
type Trace=Parameters<typeof requestAnalysis>[3]
type Source={area:SimpleSelection,rows:Row[],start:number,end:number}
type AudioClip={trackId:string,clipId:string,start:number,end:number}
// A marked time range can cross multiple clips on a lane. Infer the lane only
// when unambiguous, and never substitute a whole clip for a marked interval.
export function separationTarget(sel:SimpleSelection,audio:AudioClip[]):SimpleSelection|undefined{
    if(sel.placement)return
    const available=audio.filter(c=>!sel.trackId||c.trackId===sel.trackId)
    if(sel.end>sel.start){
        const matches=available.filter(c=>(!sel.clipId||c.clipId===sel.clipId)&&c.start<sel.end&&c.end>sel.start)
        const lane=matches[0]?.trackId
        if(lane&&matches.every(c=>c.trackId===lane))return {...sel,trackId:lane}
        return
    }
    return sel.clipId?available.find(c=>c.clipId===sel.clipId):available.length===1?available[0]:undefined
}

function selectedRows(p:Project,selection:SimpleSelection){
    const {trackId,clipId}=selection
    const selected=selection.end>selection.start
    const all=liteTracks(p)
    const solo=all.some(r=>r.unit.box.solo.getValue())
    return all.filter(r=>trackId?r.id===trackId:r.track.enabled.getValue()&&!r.unit.box.mute.getValue()&&(!solo||r.unit.box.solo.getValue()))
        .map(r=>({...r,clips:r.clips.filter(c=>(clipId?c.id===clipId:!c.region.mute)&&
            (!selected||c.end>selection.start&&c.start<selection.end))})).filter(r=>r.clips.length)
}
function source(p:Project,selection:SimpleSelection,oneTrack:boolean,maxSeconds=600):Source{
    const {clipId}=selection
    const selected=selection.end>selection.start
    let rows=selectedRows(p,selection)
    if(oneTrack){
        rows=rows.filter(r=>r.track.type===TrackType.Audio)
        if(selection.placement||rows.length!==1)throw Error('请先选中一段音频，或选择一条音频轨。')
    }
    // A lane selection is a hard boundary, even when only other lanes contain music.
    const clips=rows.flatMap(r=>r.clips)
    if(!clips.length)throw Error(oneTrack?'请先选中一段音频，或选择一条音频轨。':'此范围内没有可分析的音乐，请选择音频或 MIDI 片段。')
    const start=selected?Math.round(p.tempoMap.secondsToPPQN(selection.start)):Math.round(Math.min(...clips.map(c=>c.region.position)))
    const end=selected?Math.round(p.tempoMap.secondsToPPQN(selection.end)):Math.round(Math.max(...clips.map(c=>c.region.complete)))
    const area={trackId:rows.length===1?rows[0].id:undefined,clipId,start:p.tempoMap.ppqnToSeconds(start),end:p.tempoMap.ppqnToSeconds(end)}
    if(!Number.isFinite(area.end-area.start)||start<0||end<=start||oneTrack&&area.end-area.start>maxSeconds)
        throw Error('请选择一段不超过 10 分钟的音乐。')
    return {area,start,end,rows}
}

// 音效编辑只渲染明确选中的一条音频轨，不把项目混音或其他轨交给供应商。
export function effectSource(p:Project,selection:SimpleSelection){
    if(!selection.trackId||selection.end<=selection.start||selection.placement)throw Error('请先在单条音频轨上选中 0.1 至 30 秒。')
    const input=source(p,selection,true)
    const length=input.area.end-input.area.start
    if(length<.09999||length>30.00001)throw Error('编辑或参考的源音频仅支持 0.1 至 30 秒。')
    const parts=input.rows[0].clips.map(c=>c.id)
    return {area:input.area,parts,end:input.end,wav:(signal:AbortSignal)=>referenceWav(1,signal,async()=>
        (await renderAsset(p,parts[0],referenceRate,signal,parts,{start:input.start,end:input.end},true)).frames)}
}

async function renderReference(p:Project,input:Source,signal:AbortSignal,trace:Trace){
    const {start,end,rows}=input
    return referenceWav(rows.length,signal,async i=>{
        trace.step('render',rows.length>1?(i+1)+' / '+rows.length+' 轨':'')
        const ids=rows[i].clips.map(c=>c.id)
        return (await renderAsset(p,ids[0],referenceRate,signal,ids,{start,end},true)).frames
    })
}

const hasAudio=(input:Source)=>input.rows.some(r=>r.track.type===TrackType.Audio)
function scopeInfo({area,rows}:Source,scope:HarmonyScope){
    const audio=rows.filter(row=>row.track.type===TrackType.Audio).length
    return {scope,start:area.start,end:area.end,audio,midi:rows.length-audio,
        clips:rows.reduce((total,row)=>total+row.clips.length,0),tracks:rows.map(row=>row.label)}
}
function ensembleSource(p:Project,{area,rows,start,end}:Source):Source|undefined{
    if(rows.length!==1)return
    // A muted or non-soloed lead cannot be supplemented by an unrelated mix.
    const range={start:area.start,end:area.end}
    const mix=selectedRows(p,range)
    const lead=mix.find(row=>row.id===rows[0].id)
    if(mix.length>1&&lead&&(!area.clipId||lead.clips.some(c=>c.id===area.clipId)))
        return {area:range,rows:mix,start,end}
    return undefined
}
const tooLongForLocal=(input:Source)=>input.area.end-input.area.start>300.001
const localLimit='本地分析最长支持 5 分钟，请缩短选区。'
const harmonyStages:Record<string,string>={
    render:'正在读取选区音频',request:'正在请求平台和声分析',starting:'正在启动平台和声分析',chords:'正在识别和弦'
}

async function detectChords(service:StudioService,p:Project,input:Source,signal:AbortSignal,trace:Trace,
                            scope:HarmonyScope,engine:HarmonyEngine,check:()=>void):Promise<HarmonyResult>{
    const {start,end,area,rows}=input
    check()
    if(engine!=='platform'){
        if(tooLongForLocal(input))throw Error(localLimit)
        trace.step(engine==='local-midi'?'本地 MIDI 分析':'本地基础分析','StudioHarmony')
        const result=await analyzeStudioHarmony(service,area,signal,true)
        check()
        const at=(beat:number)=>start+Math.round(beat*PPQN.Quarter)
        const detected=normalizeHarmony(result.chords.map(({name,beat},i)=>({
            name,at:at(beat),end:i+1<result.chords.length?at(result.chords[i+1].beat):end
        })),start,end)
        const key=result.confidence.key?keyName(result.key):''
        const origin={engine:rows.some(r=>r.track.type===TrackType.Audio)?'local-audio':'local-midi',scope} as const
        return {detected,key,chordOrigin:detected.length?origin:undefined,keyOrigin:key?origin:undefined}
    }
    let wav:ArrayBuffer|undefined=await renderReference(p,input,signal,trace)
    check()
    const result=await withHarmonyDeadline(signal,'analysis',(child,onData)=>{
        const response=requestAnalysis<unknown>(analysisEndpoint+'chord-analysis',wav!,child,trace,onData)
        wav=undefined
        return response
    })
    check()
    return platformHarmony(result,input,t=>p.tempoMap.secondsToPPQN(t),scope)
}

export function createStudioAnalysis(service:StudioService,options:Options){
    let closeCurrent:(()=>void)|undefined
    let clipDock:{id:string,follow?:(time:number,playing:boolean)=>void}|undefined
    let dockHeight=0
    let lastReport:{project:Project,report:HarmonyReport}|undefined
    let harmony:{project:Project,action:string,validate:()=>void,interrupt:()=>void}|undefined
    let retryAt=0
    const limit=(until:number)=>{retryAt=until}
    const dispose=()=>{closeCurrent?.();lastReport=undefined}
    const hasReport=()=>!!lastReport&&service.hasProfile&&lastReport.project===service.project
    const showReport=()=>{
        if(closeCurrent||!lastReport||!hasReport())return
        closeCurrent=showHarmonyReport(lastReport.report,()=>{closeCurrent=undefined})
    }
    function run(action:string,sel=options.selection(),clipOffset=0){
        const title=actions.get(action)
        if(!title)return false
        const chords=action.endsWith('chords')
        const dock=action==='edit-tempo-grid'?options.dock():null
        if(dock&&clipDock&&clipDock.id===sel.clipId)return true
        if(!service.hasProfile||options.canEdit?.()===false){options.tell('请在可编辑且未录音时打开分析工具。');return true}
        if(chords&&harmony?.project===service.project&&harmony.action===action)return true
        if(chords&&service.project.engine.isRecording.getValue()){options.tell('请在可编辑且未录音时打开分析工具。');return true}
        closeCurrent?.()
        const p=service.project
        sel={...sel}
        const revision=collabRevision(p)
        const canEdit=()=>service.hasProfile&&service.project===p&&options.canEdit?.()!==false&&!p.engine.isRecording.getValue()&&revision===collabRevision(p)
        const controller=new AbortController(),{signal}=controller
        let changed=false,locked=false,writing=false
        const cleanup:Array<()=>void>=[]
        const invalidated='工程、录音状态或权限已变化，请重新分析。'
        const check=()=>{
            signal.throwIfAborted()
            if(chords&&!modal?.open){close();signal.throwIfAborted()}
            if(!canEdit()||changed)throw Error(invalidated)
        }
        const modal=dock?undefined:document.createElement('dialog')
        const dialog=modal??document.createElement('section')
        dialog.className='ft-tempo-dialog'
        if(action==='edit-tempo-grid')dialog.classList.add('ft-grid-dialog')
        if(chords)dialog.classList.add('ft-harmony-dialog')
        dialog.setAttribute('aria-label',title)
        dialog.innerHTML='<header><h2></h2><button type="button" aria-label="关闭" title="关闭">×</button></header><p class="ft-stages" role="status"></p><div class="ft-analysis-content"></div><div class="ft-analysis-choices"></div>'
        dialog.querySelector('h2')!.textContent=title
        const button=dialog.querySelector('button')!,stage=dialog.querySelector<HTMLElement>('.ft-stages')!
        const panel=dialog.querySelector<HTMLElement>('.ft-analysis-content')!,choices=dialog.querySelector<HTMLElement>('.ft-analysis-choices')!
        const display=chords?harmonyDisplay(stage):undefined
        if(display)cleanup.push(display.pause)
        const close=()=>{
            if(signal.aborted)return
            if(closeCurrent===close){closeCurrent=undefined;harmony=undefined;clipDock=undefined}
            controller.abort()
            for(const fn of cleanup)fn()
            modal?.close()
            dialog.remove()
        }
        closeCurrent=close
        button.onclick=close
        if(modal){
            if(chords)modal.onclose=close
            modal.oncancel=e=>{e.preventDefault();if(!locked)close()}
            document.body.append(modal)
            modal.showModal()
        }else if(dock){
            clipDock={id:sel.clipId!}
            const grip=dialog.querySelector('header')!
            grip.title='上下拖动调整高度'
            if(dockHeight)dialog.style.height=dockHeight+'px'
            grip.onpointerdown=e=>{
                if(e.button||button.contains(e.target as Node))return
                const bottom=dialog.getBoundingClientRect().bottom
                grip.setPointerCapture(e.pointerId)
                grip.onpointermove=move=>{
                    dockHeight=Math.max(220,Math.min(bottom-move.clientY,dock.clientHeight*.7))
                    dialog.style.height=dockHeight+'px'
                }
                grip.onlostpointercapture=()=>grip.onpointermove=null
            }
            dock.append(dialog)
        }
        const interrupt=()=>{
            if(signal.aborted||writing)return
            close()
            options.tell(invalidated)
        }
        const watch=p.editing.subscribe(()=>{
            changed=true
            if(dock)queueMicrotask(()=>{
                if(!signal.aborted&&(!canEdit()||!liteTracks(p).some(r=>r.clips.some(c=>c.id===sel.clipId))))close()
            })
            if(chords)interrupt()
        })
        cleanup.push(()=>watch.terminate())
        if(chords){
            harmony={project:p,action,interrupt,validate:()=>{if(!canEdit()||changed)interrupt()}}
            const recording=p.engine.isRecording.subscribe(v=>{if(v.getValue())interrupt()})
            cleanup.push(()=>recording.terminate())
        }
        let stopPulse:(()=>void)|undefined
        const finish=()=>{display?.pause();stage.textContent='';stage.setAttribute('aria-busy','false')}
        const trace:Trace={step(key,detail,windows){
            if(signal.aborted)return
            display?.step(windows)
            stage.setAttribute('aria-busy','true')
            const percent=display&&windows?Math.floor(100*windows.completed/windows.total)+'%':undefined
            stage.textContent=[(chords?harmonyStages[key]:undefined)??labels[key]??key,detail,percent].filter(Boolean).join(' · ')
        },finish,stop:finish}
        const error=(e:unknown)=>{
            if(signal.aborted)return
            if(chords){
                display?.note('')
                stopPulse?.()
                stopPulse=undefined
                panel.replaceChildren()
                if(!canEdit()||changed){interrupt();return}
            }
            finish()
            choices.replaceChildren()
            stage.textContent=e instanceof Error?e.message:'分析失败，请重试。'
        }
        const done=(msg:string)=>{if(!signal.aborted){close();options.refresh();options.tell(msg)}}
        const choice=(label:string,fn:()=>void|Promise<void>)=>{
            const b=document.createElement('button')
            b.type='button';b.textContent=label
            b.onclick=()=>{
                if(signal.aborted||b.disabled)return
                if(chords)for(const control of choices.querySelectorAll('button'))control.disabled=true
                else b.disabled=true
                void Promise.resolve().then(()=>{if(!signal.aborted)return fn()}).catch(error)
            }
            choices.append(b)
            return b
        }
        function ask<T extends string>(message:string,buttons:[string,T][]){
            check()
            finish()
            stage.textContent=message
            return new Promise<T>((resolve,reject)=>{
                const abort=()=>reject(signal.reason)
                signal.addEventListener('abort',abort,{once:true})
                for(const [label,value] of buttons)choice(label,()=>{
                    signal.removeEventListener('abort',abort)
                    choices.replaceChildren()
                    panel.replaceChildren()
                    resolve(value)
                })
                choice('取消',close)
            })
        }
        const start=async()=>{
            if(action==='score-pdf'){
                if(!sel.trackId||sel.placement)throw Error('请在音频轨上选择制谱范围。')
                // Score duration is limited by the current upload and model capabilities.
                const input=source(p,sel,true,Infinity)
                const scope=sel.clipId?'音频片段':sel.end>sel.start?'选中区域':'整条音轨'
                await showScorePanel({
                    name:input.rows[0].label,scope,area:input.area,panel,choices,stage,trace,signal,choice,close,
                    render:async()=>{
                        check()
                        const wav=await renderReference(p,input,signal,trace)
                        check()
                        return wav
                    }
                })
                return
            }
            if(action==='match-instruments'){
                const rows=liteTracks(p).filter(r=>r.track.type===TrackType.Notes)
                const row=rows.find(r=>r.id===sel.trackId||r.clips.some(c=>c.id===sel.clipId))??(!sel.trackId&&!sel.clipId&&rows.length===1?rows[0]:undefined)
                if(!row)throw Error('请选择要匹配音色的 MIDI 轨道。')
                if(p.audioUnitFreeze.isFrozen(row.unit))throw Error('请先解冻这条 MIDI 轨道。')
                trace.step('匹配音色',row.label)
                const name=await autoMatchInstrument(p,row.unit.box,row.label,check)
                done('已匹配 '+name+' · 可撤销')
                return
            }
            if(action==='split-instruments'){
                stage.textContent='选择输出类型'
                panel.textContent='可将音频转写为独立 MIDI 声部，或分离为可混音的音频轨。将多声部 MIDI 文件拖到空白时间线也能自动拆轨并匹配音色。'
                choice('多乐器 MIDI · Dettato',()=>{close();run('dettato',sel)}).className='ft-tempo-primary'
                choice('音频分轨',()=>{
                    check()
                    const audio=liteTracks(p).filter(r=>r.track.type===TrackType.Audio)
                        .flatMap(r=>r.clips.map(c=>({clipId:c.id,trackId:r.id,start:c.start,end:c.end})))
                    const target=separationTarget(sel,audio)
                    if(target)options.select(target)
                    options.action?.(target?.clipId?'clip-stems':'separate')
                    close()
                })
                const file=document.createElement('input')
                file.type='file';file.accept='.mid,.midi,.smf,audio/midi';file.hidden=true
                panel.append(file)
                const split=choice('拆分 MIDI 文件…',()=>{split.disabled=false;file.click()})
                file.onchange=()=>{
                    const midi=file.files?.[0]
                    if(!midi)return
                    choices.replaceChildren()
                    void (async()=>{
                        check()
                        if(midi.size>16*1024*1024)throw Error('请选择小于 16 MB 的 MIDI 文件。')
                        trace.step('unpack','按轨道、通道和音色拆分')
                        const notes=readMidi(await midi.arrayBuffer(),midi.name.replace(/\.[^.]+$/,''))
                        check()
                        const anchor=liteTracks(p).find(r=>r.id===sel.trackId)?.unit.box
                        const pos=Math.max(0,Math.round(p.tempoMap.secondsToPPQN(sel.start)))
                        const duration=sel.end>sel.start?Math.round(p.tempoMap.secondsToPPQN(sel.end))-pos:notes.duration
                        const voices=notes.voices.map(voice=>({...voice,notes:voice.notes.flatMap(note=>
                            note.position>=duration?[]:[{...note,duration:Math.min(note.duration,duration-note.position)}])})).filter(v=>v.notes.length)
                        if(!voices.length)throw Error('指定范围内没有有效音符。')
                        await insertVoices(service,p,voices,pos,duration,anchor,check)
                        done('已导入 '+voices.length+' 个 MIDI 声部 · 可撤销')
                    })().catch(error)
                }
                return
            }
            const input=source(p,action==='analyze-all-chords'?{start:0,end:0}:sel,!chords)
            const {rows,start,end,area}=input
            if(action==='dettato'&&!hasAnalysisHost())throw Error('此功能需要本机 Studio 分析引擎。请在安装了分析组件的电脑上打开本机版本。')
            if(action==='calibrate-tempo'||action==='edit-tempo-grid'){
                const regions=rows[0].clips.flatMap(c=>c.region instanceof AudioRegionBoxAdapter?[c.region]:[])
                // A short melodic stem often stresses offbeats. Match only drums covering
                // the same span. They aid detection, never get stretched or added to playback.
                const left=Math.min(...rows[0].clips.map(c=>c.start)),right=Math.max(...rows[0].clips.map(c=>c.end))
                const drums=/鼓|打击|drum|percussion|kick/i
                const guide=!drums.test(rows[0].label)&&right-left<=120?liteTracks(p).find(r=>
                    r.id!==rows[0].id&&drums.test(r.label)&&r.track.enabled.getValue()&&!r.unit.box.mute.getValue()&&
                    r.clips.some(c=>c.start<=left+.02&&c.end>=left&&!c.region.mute)&&
                    r.clips.some(c=>c.end>=right-.02&&c.start<right&&!c.region.mute)):undefined
                const name=regions[0]?.box.label.getValue() || rows[0].label
                if(dock)dialog.querySelector('h2')!.textContent='音频编辑  /  '+name
                else stage.before(Object.assign(document.createElement('p'),{className:'ft-tempo-source',textContent:rows[0].label+' · '+regions.length+' 个完整片段'}))
                await mountTempoCalibration(service,{region:sel.clipId?regions[0]:undefined,regions},panel,{
                    editor:dock?{name,offset:clipOffset,seek:options.seek,tell:options.tell,
                        bind:fn=>{if(clipDock&&!signal.aborted)clipDock.follow=fn},
                        reload:offset=>requestAnimationFrame(()=>{
                            if(signal.aborted)return
                            const row=liteTracks(p).find(r=>r.clips.some(c=>c.id===sel.clipId))
                            const clip=row?.clips.find(c=>c.id===sel.clipId)
                            close()
                            if(row&&clip)run(action,{trackId:row.id,clipId:clip.id,start:clip.start,end:clip.end},offset)
                        })}:undefined,
                    guide:guide?.clips.filter(c=>c.start<right&&c.end>left&&!c.region.mute).map(c=>c.id),
                    nativeHost:hasAnalysisHost(),onApplied:options.onTempoApplied,
                    onDispose:fn=>cleanup.push(fn),onHide:fn=>cleanup.unshift(fn),canEdit:()=>canEdit()&&(!!dock||!changed),trace,lock:v=>{locked=v;button.disabled=v}
                })
                return
            }
            const whole=action==='analyze-all-chords'||!sel.trackId&&!sel.clipId&&sel.end<=sel.start
            const scope=whole?'全曲':'选区'
            if(display){
                display.show(scopeInfo(input,scope))
                if(area.end-area.start>600)throw Error('请选择一段不超过 10 分钟的音乐。')
                if(tooLongForLocal(input)){
                    if(!hasAudio(input)||!hasAnalysisHost())throw Error(localLimit)
                    display.note('超过本地 5 分钟上限，仅支持平台分析。')
                }
            }
            const pulse=options.begin(area,title)
            stopPulse=pulse
            cleanup.push(()=>stopPulse?.())
            if(display){
                const stop=()=>{stopPulse?.();stopPulse=undefined}
                const engine=await chooseHarmonyEngine({
                    audio:hasAudio(input),host:hasAnalysisHost(),signal,check,limit,
                    checking(){
                        if(retryAt>Date.now())throw Error(rateLimitMessage(retryAt))
                        trace.step('正在检查平台和声服务')
                    },
                    unavailable(reason,retry){
                        display.note('')
                        const buttons:[string,'retry'|'local'][]=[]
                        if(retry)buttons.push(['重新检查','retry'])
                        if(tooLongForLocal(input))panel.textContent=localLimit
                        else buttons.push(['本地基础分析（仅识别大小三和弦）','local'])
                        return ask(reason,buttons)
                    }
                })
                const detect=(target:Source,scope:HarmonyScope)=>detectChords(service,p,target,signal,trace,scope,engine,check)
                const mix=ensembleSource(p,input)
                const supplement=mix&&!(engine==='local-midi'&&hasAudio(mix))?mix:undefined
                display.note(engine!=='platform'?'仅在本机分析，不上传音频。':supplement?
                    '若缺少和弦或调号，将额外上传同一时段的合奏音频。':'将上传此范围的音频进行平台分析。')
                let result:HarmonyResult
                try{
                    result=await detect(input,scope)
                }catch(e){
                    check()
                    if(engine!=='platform')throw e
                    checkHarmonyAccess(e,limit)
                    const reason=e instanceof SyntaxError?'平台返回的数据格式异常。':
                        e instanceof TypeError?'网络连接或数据传输中断。':
                        e instanceof Error?e.message:'平台和声分析失败。'
                    throw Error('本次分析未取得有效结果，已保留原和弦轨。'+reason)
                }
                check()
                const missing=missingHarmony(result)
                let warning=''
                if(missing&&supplement){
                    display.show(scopeInfo(supplement,'同段合奏'))
                    display.note(engine==='platform'?'正在使用同段合奏补充'+missing+'，将额外上传一次混音。':
                        '正在本机使用同段合奏补充'+missing+'。')
                    try{
                        trace.step('正在分析同段合奏')
                        const ensemble=await detect(supplement,'同段合奏')
                        check()
                        result=fillMissing(result,ensemble)
                        if(missingHarmony(result))warning='同段合奏未识别出有效的'+missing+'。'
                    }catch(e){
                        check()
                        checkHarmonyAccess(e,limit)
                        warning='同段合奏分析失败，缺少'+missing+'。'
                        if(e instanceof Error&&e.name==='TimeoutError')warning+='\n'+e.message
                    }
                    if(warning){
                        check()
                        stop()
                        display.note('')
                        panel.textContent=harmonySources(result)
                        await ask(warning,[[missing==='调号'?'仅应用已识别的和弦':'仅应用已识别的调号','keep']])
                        check()
                    }
                }
                const {detected,key}=result
                check()
                display.note('')
                const summary=display.summary()
                if(!detected.length&&!key)throw Error('未检测到稳定和弦或调号，原和弦轨已保留。')
                const previous=readChordTrack(p)
                const {points,written,protectedCount}=mergeChords(previous,detected,start,end)
                const write=(next:ChordPoint[]|undefined,count:number,replace=false)=>{
                    check()
                    const outcome=harmonyOutcome(result,previous,next,count,replace?0:protectedCount,
                        keyName(MetaData.read(p.rootBox,songKeyId)),replace)
                    if(outcome.writeChords||outcome.writeKey){
                        writing=true
                        try{
                            p.editing.modify(()=>{
                                if(outcome.writeChords)MetaData.store(p.rootBox,next!,chordTrackKey)
                                if(outcome.writeKey)MetaData.store(p.rootBox,key,songKeyId)
                            },true)
                            options.onChordsApplied()
                        }finally{writing=false}
                    }
                    lastReport={project:p,report:{...summary,message:outcome.message,
                        detected:detected.map(c=>c.name).join(' → '),warning}}
                    done(outcome.message)
                }
                if(!detected.length){write(undefined,0);return}
                if(written){write(points,written);return}
                finish();stop()
                stage.textContent='当前范围已有手动和弦，已保留。'
                panel.textContent=detected.map(c=>c.name).join(' → ')+'\n'+harmonySources(result)
                if(key)choice('保留和弦，仅应用调号 '+key,()=>write(undefined,0))
                choice('使用分析结果替换此范围',()=>{
                    const result=mergeChords(previous,detected,start,end,true)
                    if(!result.written)throw Error('没有可用的和弦结果。')
                    write(result.points,result.written,true)
                })
                choice('取消',close)
                return
            }
            const wav=await renderReference(p,input,signal,trace)
            const result=await requestAnalysis<{tracks:Transcription[]}>(analysisEndpoint+'dettato',wav,signal,trace)
            check()
            trace.step('unpack','匹配音色')
            const voices=transcribedVoices(p,start,end,result.tracks)
            await insertVoices(service,p,voices,start,end-start,rows[0].unit.box,check)
            done('已添加 '+voices.length+' 条 MIDI 乐器轨并匹配音色 · 可撤销')
        }
        void start().catch(error)
        return true
    }
    return {run,dispose,hasReport,showReport,validateHarmony:()=>harmony?.validate(),cancelHarmony:()=>harmony?.interrupt(),
        follow:(time:number,playing:boolean)=>clipDock?.follow?.(time,playing),
        closeClip:()=>{if(clipDock)closeCurrent?.()}}
}
