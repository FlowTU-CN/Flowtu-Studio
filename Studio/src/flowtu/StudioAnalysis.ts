import {analysisEndpoint, platformFetch} from './studio-transport.mjs'
import {PPQN,WavFile} from '@opendaw/lib-dsp'
import {AudioRegionBoxAdapter,MetaData,TrackType} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {analyzeStudioHarmony} from './StudioHarmony'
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
    ['analyze-chords','分析和声'],['analyze-all-chords','分析全曲和声'],['calibrate-tempo','校准速度'],
    ['split-instruments','按乐器拆分'],['dettato','音频转多乐器 MIDI'],['match-instruments','自动匹配音色']
])
type Options={selection:()=>SimpleSelection;select:(area:SimpleSelection)=>void;canEdit?:()=>boolean;tell:(msg:string)=>void;begin:BeginGeneration;
    action?:(action:string)=>void;refresh:()=>void;onTempoApplied:()=>void;onChordsApplied:()=>void}
type ChordResult={tonality?:{root?:string,mode?:string};chords:{label:string,start:number,end:number}[]}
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

// A separately built, password-protected personal instance can use the host Mac's workers.
const hasAnalysisHost=()=>['127.0.0.1','localhost','[::1]'].includes(location.hostname)||
    (location.origin==='https://test0629.flowtu.cn'||import.meta.env.VITE_STUDIO_PRIVATE_ANALYSIS==='1'&&location.protocol==='https:')

function source(p:Project,selection:SimpleSelection,oneTrack:boolean):Source{
    const {trackId,clipId}=selection
    const selected=selection.end>selection.start
    const all=liteTracks(p)
    const solo=all.some(r=>r.unit.box.solo.getValue())
    let rows=all.filter(r=>trackId?r.id===trackId:r.track.enabled.getValue()&&!r.unit.box.mute.getValue()&&(!solo||r.unit.box.solo.getValue()))
        .map(r=>({...r,clips:r.clips.filter(c=>(clipId?c.id===clipId:!c.region.mute)&&
            (!selected||c.end>selection.start&&c.start<selection.end))})).filter(r=>r.clips.length)
    if(oneTrack){
        rows=rows.filter(r=>r.track.type===TrackType.Audio)
        if(selection.placement||rows.length!==1)throw Error('请先选中一段音频，或选择一条音频轨。')
    }
    // An empty work area still has a time range. Chords can be measured from
    // the arrangement, whereas stem and transcription commands need a source.
    if(!oneTrack&&!rows.length&&trackId&&!clipId&&selected)return source(p,{start:selection.start,end:selection.end},false)
    const clips=rows.flatMap(r=>r.clips)
    if(!clips.length)throw Error(oneTrack?'请先选中一段音频，或选择一条音频轨。':'此范围内没有可分析的音乐，请选择音频或 MIDI 片段。')
    const start=selected?Math.round(p.tempoMap.secondsToPPQN(selection.start)):Math.round(Math.min(...clips.map(c=>c.region.position)))
    const end=selected?Math.round(p.tempoMap.secondsToPPQN(selection.end)):Math.round(Math.max(...clips.map(c=>c.region.complete)))
    const area={trackId:rows.length===1?rows[0].id:undefined,clipId,start:p.tempoMap.ppqnToSeconds(start),end:p.tempoMap.ppqnToSeconds(end)}
    if(end<=start||area.end-area.start>600)throw Error('请选择一段不超过 10 分钟的音乐。')
    return {area,start,end,rows}
}

async function renderReference(p:Project,input:Source,signal:AbortSignal,trace:Trace){
    const {start,end,rows}=input
    const samples=Math.ceil(p.tempoMap.intervalToSeconds(start,end)*44100)
    // Preserve the two channels for the models' anti-phase fallback. Folding to mono
    // here could erase the entire selected performance before the model sees it.
    const mix=[new Float32Array(samples),new Float32Array(samples)]
    for(const [i,row] of rows.entries()){
        signal.throwIfAborted()
        trace.step('render',rows.length>1?(i+1)+' / '+rows.length+' 轨':'')
        const ids=row.clips.map(c=>c.id)
        const audio=await renderAsset(p,ids[0],44100,signal,ids,{start,end},true)
        for(let index=0;index<mix.length;index++){
            const channel=audio.frames[index]??audio.frames[0],out=mix[index]
            const n=Math.min(channel.length,out.length)
            for(let k=0;k<n;k++)out[k]+=channel[k]/rows.length
        }
    }
    return WavFile.encodeInts16({sampleRate:44100,length:samples,numberOfChannels:2,getChannelData:index=>mix[index]})
}

async function detectChords(service:StudioService,p:Project,input:Source,signal:AbortSignal,trace:Trace){
    const {start,end,area,rows}=input
    let native=false
    if(hasAnalysisHost()&&rows.some(r=>r.track.type===TrackType.Audio)){
        const status=await platformFetch(analysisEndpoint+'status',{signal,cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null)
        signal.throwIfAborted()
        native=status?.['chord-analysis']===true
    }
    if(!native){
        trace.step('chords','Studio · 本地分析')
        const result=await analyzeStudioHarmony(service,area,signal,true)
        const at=(beat:number)=>start+Math.round(beat*PPQN.Quarter)
        const detected=result.chords.map(({name,beat},i)=>({name,at:at(beat),end:i+1<result.chords.length?at(result.chords[i+1].beat):end}))
        return {detected,key:result.confidence.key?result.key:'',model:'Studio'}
    }
    const wav=await renderReference(p,input,signal,trace)
    const result=await requestAnalysis<ChordResult>(analysisEndpoint+'chord-analysis',wav,signal,trace)
    const at=(t:number)=>Math.round(p.tempoMap.secondsToPPQN(area.start+t))
    const detected:ChordPoint[]=result.chords.flatMap(c=>c.label&&c.label!=='N'&&c.label!=='X'&&Number.isFinite(c.start)&&Number.isFinite(c.end)
        ?[{name:c.label,at:at(c.start),end:at(c.end)}]:[])
    const t=result.tonality
    const key=t?.root?t.root+(t.mode==='minor'?'m':''):''
    return {detected,key,model:'ChordFormer'}
}

export function createStudioAnalysis(service:StudioService,options:Options){
    let closeCurrent:(()=>void)|undefined
    const dispose=()=>closeCurrent?.()
    function run(action:string,sel=options.selection()){
        const title=actions.get(action)
        if(!title)return false
        if(!service.hasProfile||options.canEdit?.()===false){options.tell('请在可编辑且未录音时打开分析工具。');return true}
        dispose()
        const p=service.project
        const revision=collabRevision(p)
        const canEdit=()=>service.hasProfile&&service.project===p&&options.canEdit?.()!==false&&!p.engine.isRecording.getValue()&&revision===collabRevision(p)
        const controller=new AbortController(),{signal}=controller
        let changed=false,locked=false
        const watch=p.editing.subscribe(()=>{changed=true})
        const cleanup=[()=>watch.terminate()]
        const check=()=>{
            signal.throwIfAborted()
            if(!canEdit()||changed)throw Error('工程、录音状态或权限已变化，请重新分析。')
        }
        const dialog=document.createElement('dialog')
        dialog.className='ft-tempo-dialog'
        dialog.setAttribute('aria-label',title)
        dialog.innerHTML='<header><h2></h2><button type="button" aria-label="关闭" title="关闭">×</button></header><p class="ft-stages" role="status"></p><div class="ft-analysis-content"></div><div class="ft-analysis-choices"></div>'
        dialog.querySelector('h2')!.textContent=title
        const button=dialog.querySelector('button')!,stage=dialog.querySelector<HTMLElement>('.ft-stages')!
        const panel=dialog.querySelector<HTMLElement>('.ft-analysis-content')!,choices=dialog.querySelector<HTMLElement>('.ft-analysis-choices')!
        const close=()=>{
            if(signal.aborted)return
            controller.abort()
            for(const fn of cleanup)fn()
            dialog.close()
            dialog.remove()
            closeCurrent=undefined
        }
        closeCurrent=close
        button.onclick=close
        dialog.oncancel=e=>{e.preventDefault();if(!locked)close()}
        document.body.append(dialog)
        dialog.showModal()
        const finish=()=>{stage.textContent='';stage.setAttribute('aria-busy','false')}
        const trace:Trace={step(key,detail){
            stage.setAttribute('aria-busy','true')
            stage.textContent=[labels[key]??key,detail].filter(Boolean).join(' · ')
        },finish,stop:finish}
        const error=(e:unknown)=>{
            if(signal.aborted)return
            finish()
            choices.replaceChildren()
            stage.textContent=e instanceof Error?e.message:'分析失败，请重试。'
        }
        const done=(msg:string)=>{close();options.refresh();options.tell(msg)}
        const choice=(label:string,fn:()=>void|Promise<void>)=>{
            const b=document.createElement('button')
            b.type='button';b.textContent=label
            b.onclick=()=>{b.disabled=true;void Promise.resolve().then(fn).catch(error)}
            choices.append(b)
            return b
        }
        const start=async()=>{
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
            const chords=action.endsWith('chords')
            const input=source(p,action==='analyze-all-chords'?{start:0,end:0}:sel,!chords)
            const {rows,start,end,area}=input
            if(action==='dettato'&&!hasAnalysisHost())throw Error('此功能需要本机 Studio 分析引擎。请在安装了分析组件的电脑上打开本机版本。')
            if(action==='calibrate-tempo'){
                const regions=rows[0].clips.flatMap(c=>c.region instanceof AudioRegionBoxAdapter?[c.region]:[])
                // A short melodic stem often stresses offbeats. Match only drums covering
                // the same span. They aid detection, never get stretched or added to playback.
                const left=Math.min(...rows[0].clips.map(c=>c.start)),right=Math.max(...rows[0].clips.map(c=>c.end))
                const drums=/鼓|打击|drum|percussion|kick/i
                const guide=!drums.test(rows[0].label)&&right-left<=120?liteTracks(p).find(r=>
                    r.id!==rows[0].id&&drums.test(r.label)&&r.track.enabled.getValue()&&!r.unit.box.mute.getValue()&&
                    r.clips.some(c=>c.start<=left+.02&&c.end>=left&&!c.region.mute)&&
                    r.clips.some(c=>c.end>=right-.02&&c.start<right&&!c.region.mute)):undefined
                stage.before(Object.assign(document.createElement('p'),{className:'ft-tempo-source',textContent:rows[0].label+' · '+regions.length+' 个完整片段'}))
                await mountTempoCalibration(service,{region:sel.clipId?regions[0]:undefined,regions},panel,{
                    guide:guide?.clips.filter(c=>c.start<right&&c.end>left&&!c.region.mute).map(c=>c.id),
                    nativeHost:hasAnalysisHost(),onApplied:options.onTempoApplied,
                    onDispose:fn=>cleanup.push(fn),onHide:fn=>cleanup.unshift(fn),canEdit:()=>canEdit()&&!changed,trace,lock:v=>{locked=v;button.disabled=v}
                })
                return
            }
            const pulse=options.begin(area,title)
            cleanup.push(pulse)
            if(chords){
                let result=await detectChords(service,p,input,signal,trace)
                check()
                if((!result.detected.length||!keyName(result.key))&&rows.length===1){
                    const mix=source(p,{start:area.start,end:area.end},false)
                    if(mix.rows.length>1){
                        trace.step('chords','同段合奏')
                        const ensemble=await detectChords(service,p,mix,signal,trace)
                        if(ensemble.detected.length||ensemble.key)result={
                            detected:result.detected.length?result.detected:ensemble.detected,
                            key:result.key||ensemble.key,model:ensemble.model+' · 参考合奏'
                        }
                    }
                }
                const {detected,key:rawKey,model}=result
                const key=keyName(rawKey)
                check()
                if(!detected.length&&!key)throw Error('未检测到稳定和弦或调号，原和弦轨已保留。')
                const previous=readChordTrack(p)
                const {points,written,protectedCount}=mergeChords(previous,detected,start,end)
                const write=(next?:ChordPoint[])=>{
                    check()
                    p.editing.modify(()=>{
                        if(next)MetaData.store(p.rootBox,next,chordTrackKey)
                        if(key)MetaData.store(p.rootBox,key,songKeyId)
                    },true)
                    options.onChordsApplied()
                }
                if(!detected.length){write();done('估计调性 '+key+' · 未检测到稳定和弦，原和弦轨已保留。');return}
                const msg=[model,key&&'估计调性 '+key,'已写入 '+written+' 段和弦',protectedCount&&'保留 '+protectedCount+' 段手改和弦','可撤销'].filter(Boolean).join(' · ')
                if(written){write(points);done(msg);return}
                finish();pulse()
                stage.textContent='当前范围已有手动和弦，已保留。'
                panel.textContent=detected.map(c=>c.name).join(' → ')
                if(key)choice('保留和弦，仅应用调号 '+key,()=>{write();done('已更新调号 '+key+' · 可撤销')})
                choice('使用分析结果替换此范围',()=>{
                    const result=mergeChords(previous,detected,start,end,true)
                    if(!result.written)throw Error('没有可用的和弦结果。')
                    write(result.points)
                    done('已替换 '+result.written+' 段和弦 · 可撤销')
                })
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
    return {run,dispose}
}
