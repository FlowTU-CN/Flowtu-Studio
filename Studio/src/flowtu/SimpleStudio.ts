import {canvasFiles,canvasSource} from './canvas-draft'
import {installSoundEffects} from './StudioSoundEffects'
import {installStudioPicture} from './StudioPicture'
import type {PictureSource} from './StudioFilmstrip'
import {createSampledInstrument} from './StudioInstruments'
import {displayNames,markSystemTrack} from './NightFerryLabels'
import {assignStudioTint} from './StudioPalette'
import {setWorkbenchVisible} from './workbench-visibility'
import {meterFader,paintStudioMeters} from './StudioMeters'
import {installUnity} from './StudioUnity'
import {coveringClip} from './StudioArea'
import {setTimelineSelection,stepTimelineHistory} from './timeline-selection'
import './studio-finish.css'
import {Terminator,UUID} from '@opendaw/lib-std'
import type {StudioAction} from './smart-music'
import {recordBars,recordPunch} from './record-preferences'
import {playbackAction} from './playback-keys'
import {AudioRegionBoxAdapter,InstrumentFactories,TrackType} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {createStudioCollaboration} from './StudioCollaboration'
import {installStudioRail,setPartTool} from './StudioRail'
import {lyriaAction} from './lyria-actions'
import {renderMidiSelection,midiReference} from './WorkbenchAudio'
import {importMedia} from './media-import'
import {workspace,glyph} from './WorkbenchShell'
import {createWorkbenchMenu} from './WorkbenchMenu'
import {createWorkbenchPanels} from './WorkbenchPanels'
import {createMixMaster} from './MixMaster'
import {createGeneration} from './Generation'
import type {GenerationKind} from './generation-audio'
import {createSimpleComposer} from './SimpleComposer'
import {pickupInfo} from './StudioConductor'
import {createSimpleTimeline} from './SimpleTimeline'
import {createSimpleInspector} from './SimpleInspector'
import {nightCopy,nightLink,type NightVersion} from './NightFerryDemo'
import {studioLanguage} from './studio-language'
import {installWorkbenchLanguage} from './WorkbenchLanguage'
import {caption} from './workbench-copy'
import {simpleRecorder} from './SimpleRecorder'
import {liteTracks} from './lite-track-edit'
import {takeRegion} from './scoring-model'
import {getExplicitTimelineSelection,followSelectedClips} from './timeline-selection'
import {projectExtent} from './work-area'
import {enableSimpleLoop,disableSimpleLoop} from './simple-loop'
import {seekTimeline,timelinePosition} from './timeline-seek'
import type {SimpleSelection} from './simple-types'
import {timeSettings,subscribeTimeSettings} from './time-settings'
import {createStudioClock} from './StudioClock'
import './simple-studio.css'
import './workbench-glass.css'
import './studio-tracks.css'
import './studio-compact.css'
import './studio-clock.css'
import './studio-meters.css'
import './studio-brand.css'
import {installStudioAudit} from './StudioAudit'
import {createStudioAgent} from './StudioAgent'
import type {EditorView,FilmMemory} from './film-memory'
import {preferredMusic,type Music} from './StudioModels'
import {murekaModes,workbenchEntry} from './studio-creation'
import {editStudioNotes} from './StudioNotes'

type API={
    trigger:(name:string)=>void; status:HTMLElement; video:HTMLVideoElement
    picture:()=>PictureSource & {fps?:string,file?:File,variable?:boolean,filmId:string,notes:FilmMemory}|undefined; filmChanged:(flush:boolean)=>void; isDetached:()=>boolean; dock:()=>void
    hasVideo:()=>boolean; importVideo:()=>void; openVideoWindow:()=>void
    drop:(files:File[],seconds:number,trackId?:string)=>void; importClips:()=>void
    newProject:()=>void,canLoadDemo:()=>boolean
}
const pad=(v:number,n=2)=>String(v).padStart(n,'0')
const generative=['hum','lyrics','remix','backing','separate','stem','sample','isolate','swap','arrange','replace','extend','remove','song-gen','inspire','add-part','edit']
const auxiliary=['transcription','mastering','activity','tools','settings','library','guide','notes','voice','amp','voice-training','amp-training','community-template','remote']

export function installSimpleStudio(service:StudioService,api:API){
    setWorkbenchVisible(true)
    let pickupBars=0
    const root=document.createElement('main')
    root.className='ft-simple';root.ariaLabel='FlowTU Studio'
    root.innerHTML=workspace
    document.body.append(root)
    const get=<T extends HTMLElement=HTMLElement>(s:string)=>root.querySelector<T>(s)!
    const ctrl=(name:string)=>get<HTMLButtonElement>('[data-do="'+name+'"]')
    const life=new Terminator(), projectLife=life.own(new Terminator()), controller=new AbortController()
    installStudioRail(root,controller.signal)
    const audit=installStudioAudit(root,controller.signal)
    const toast=get('.fs-toast'), name=get<HTMLInputElement>('.fs-name')
    const master=get<HTMLInputElement>('.fs-master input'),bars=get('.wb-bars')
    const updateClock=createStudioClock(get('.fs-clock'))
    bars.setAttribute('aria-live','off')
    const blank=get('.fs-empty'),side=get('.fs-side'),detail=get('.wb-detail'),dock=get('.fs-dock')
    let active='',lastMessage:(s:string)=>void=()=>{}
    let timer=0, project:Project|undefined, selection:SimpleSelection={start:0,end:0}
    let endPulse=0,queued=0,loading=false,disposed=false,frame=0
    const durationLabel=get('.wb-length'),readout=get('.fs-master output')
    const undo=ctrl('undo'),redo=ctrl('redo'),loopToggle=ctrl('loop')
    const display=(el:HTMLElement,text:string)=>{if(el.textContent!==text)el.textContent=text}
    readout.ariaLabel='主输出电平 · dBFS'
    readout.title='主输出峰值 · dBFS'
    readout.setAttribute('aria-live','off')
    readout.textContent='−∞'
    function hideComposer(){
        if(!dock.hidden){dock.hidden=true;composer.hide()}
    }
    const tell=(s:string)=>{
        if(disposed || !s)return
        lastMessage(s);clearTimeout(timer);toast.textContent=s;toast.hidden=false
        timer=window.setTimeout(()=>toast.hidden=true,3400)
    }
    let collab:ReturnType<typeof createStudioCollaboration>|undefined
    const canEdit=()=>collab?.canEdit()??true
    let previousMinimum:number|undefined
    const dialogueTracks=new Set<string>()
    // A newly inserted lane owns the selection until undo removes the lane.
    // Restore the original time slice even if the engine re-selects a whole clip.
    const insertedAreas=new Map<string,SimpleSelection>()
    function releaseRecordingRange(){
        if(previousMinimum===undefined)return
        service.timeline.overviewMinimum.setValue(previousMinimum)
        previousMinimum=undefined
    }
    const recorder=simpleRecorder(service,tell,(on,range)=>{
        collab?.recording(on)
        ctrl('rec').setAttribute('aria-pressed',String(on))
        const mic=ctrl('rec')
        mic.dataset.phase=!on?'idle':recorder.preview?'recording':'preroll'
        mic.title=mic.ariaLabel=caption(on?recorder.preview?'结束录音':'取消录音预备':'麦克风录音')
        if(!on||recorder.preview)delete mic.dataset.remaining
        timeline.setRecording(recorder.preview,on,range)
        if(!on)releaseRecordingRange()
        playback();schedule()
    },canEdit)
    const recording=()=>{if(!recorder.active)return false;tell('请先结束录音。');return true}
    // The global transport can stop the engine but does not own our microphone.
    // Finish this take first, including during the silent part of a count-in.
    window.addEventListener('keydown',e=>{
        if(!recorder.active||e.defaultPrevented||document.querySelector('dialog[open]'))return
        if(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[data-flowtu-menu]'))return
        const action=playbackAction(e)
        if(action!=='toggle'&&action!=='stop')return
        e.preventDefault()
        e.stopImmediatePropagation()
        if(!e.repeat)void recorder.toggle()
    },{capture:true,signal:controller.signal})
    let music:Music=preferredMusic(),hasReference=false
    const partTool=(kind:GenerationKind)=>music==='mureka'?undefined:lyriaAction(kind,hasReference)
    const updateStem=(button:HTMLButtonElement)=>setPartTool(button,partTool('stem'))
    function updatePartTools(){
        const tools=':is(.wb-rail,.fs-empty,.wb-menu)'
        root.querySelectorAll<HTMLButtonElement>(tools+' [data-do="stem"]').forEach(updateStem)
        root.querySelectorAll<HTMLButtonElement>(tools+' [data-do="sample"]').forEach(button=>{
            button.hidden=music==='mureka'
        })
    }
    updatePartTools()
    const popup=createWorkbenchMenu(root,service,tell,controller.signal,updatePartTools)
    const select=(s:SimpleSelection)=>{
        if(disposed || !project)return
        const follow=(s.clipId!==selection.clipId||s.trackId!==selection.trackId)&&!!(grid()||piano())
        selection=s
        if(follow)queueMicrotask(()=>{
            if(disposed||selection!==s||!project||!(grid()||piano()))return
            closeEditor()
            const header=s.trackId&&s.start===s.end&&liteTracks(project).some(r=>r.id===s.trackId&&r.clips.length)
            if((s.clipId||header)&&canEdit()&&!recorder.active){
                try{timeline.editSelected(s)}catch(e){tell(e instanceof Error?e.message:'无法切换片段')}
            }
        })
        if(!s.clipId&&s.end===s.start)followSelectedClips(project)
        if(s.clipId){
            const clip=takeRegion(project,s.clipId)
            if(clip && !project.regionSelection.selected().includes(clip)){
                project.regionSelection.deselectAll();project.regionSelection.select(clip)
                project.timelineFocus.focusRegion(clip);followSelectedClips(project)
            }
        }
        schedule()
    }
    const shared={select,tell,currentArea:()=>selection}
    const timeline=createSimpleTimeline(service,{...shared,drop:api.drop,canEdit:()=>canEdit()&&!recorder.active,add:()=>popup.open('add',get('.ft-st-add')),action:(name,target)=>run(name,undefined,target)})
    const inspector=createSimpleInspector(service,shared),composer=createSimpleComposer(service,shared)
    let lastPanel:StudioAction='song-gen'
    const panels=createWorkbenchPanels(get('.wb-panel'),service,{...shared,run,music:()=>music,partTool,canPublish:()=>!collab?.active&&!recorder.active&&canEdit()})
    lastMessage=panels.log
    const generation=createGeneration(service,{...shared,music:()=>music,needsMusicChoice:()=>agent.needsMusicChoice,chooseMusic:id=>agent.chooseMusic(id),adjustArea:timeline.adjustArea,canEdit,recording:()=>recorder.active,models:()=>agent.openModels(),reveal:timeline.reveal,begin:timeline.beginGeneration,close:()=>drawer(''),drop:api.drop,key:popup.key})
    function splitClip(){
        if(!selection.clipId)throw Error('请先选择要分轨的音频。')
        drawer('separate')
        generation.fromSelection()
    }
    const tools=get('.fs-track-actions')
    const piano=()=>root.querySelector<HTMLDialogElement>('dialog.fp-docked[open]')
    const grid=()=>root.querySelector<HTMLElement>('.fs-main > .ft-grid-dialog')
    function closeEditor(){
        piano()?.close()
        timeline.closeGrid()
    }
    function editNotes(){
        if(!project||!selection.clipId||piano()?.dataset.clip===selection.clipId)return
        closeEditor();mix(false);hideComposer()
        editStudioNotes(root,project,selection.clipId)
    }
    function dockState(){
        ctrl('track-edit').setAttribute('aria-pressed',String(!!(piano()||grid())))
        const fx=mixer.element.classList.contains('mm-inserts')
        ctrl('track-mix').setAttribute('aria-pressed',String(!mixer.element.hidden&&!fx))
        ctrl('track-fx').setAttribute('aria-pressed',String(!mixer.element.hidden&&fx))
    }
    let printing=false
    async function printMidi(){
        const p=project,area={...selection}
        if(!p||printing)return
        const input=midiReference(p,area)
        if(!input)return tell('请选择当前轨道上的 MIDI 片段或选区。')
        printing=true
        const position=Math.round(p.tempoMap.secondsToPPQN(area.start))
        let stale=false
        const watch=p.editing.subscribe(()=>{stale=true})
        const valid=()=>!disposed&&!stale&&project===p&&canEdit()&&!recorder.active
        try{
            tell('正在本地渲染 MIDI…')
            const file=await renderMidiSelection(p,area,input.name,controller.signal)
            if(!valid())throw Error('工程已变更，请重新选择 MIDI。')
            await importMedia(service,file,{kind:'new',below:area.trackId,valid,muted:true},position)
            tell('已在下方加入音频轨，默认静音以免双声。原 MIDI 可继续编辑。')
        }catch(e){if(project===p&&!disposed)tell(e instanceof Error?e.message:'MIDI 渲染失败')}
        finally{watch.terminate();printing=false}
    }
    const effects=installSoundEffects(service,root,{
        area:()=>selection,canEdit:()=>!disposed&&!loading&&canEdit()&&!recorder.active,
        position:()=>project?project.tempoMap.ppqnToSeconds(timelinePosition(project)):0,
        picture:()=>api.picture()?.url,begin:timeline.beginGeneration,beginEffects:timeline.beginEffects,tell,changed:schedule
    },controller.signal)
    const agent=createStudioAgent(service,{
        effects:prompt=>effects.open(prompt),
        chat:open=>{
            if(open)drawer('agent')
            else if(active==='agent'){drawer('');ctrl('agent').focus({preventScroll:true})}
        },
        ...shared,run,canEdit,recording,key:popup.key,begin:timeline.beginGeneration,reveal:timeline.reveal,
        select:s=>{
            const p=project
            if(!p||disposed)return
            const origin=selection
            select(s)
            if(!s.trackId||s.end<=s.start)return
            const target=liteTracks(p).find(r=>r.id===s.trackId)
            if(!target)return
            if(s.trackId!==origin.trackId&&!insertedAreas.has(s.trackId))insertedAreas.set(s.trackId,{...origin})
            setTimelineSelection(p,{start:p.tempoMap.secondsToPPQN(s.start),end:p.tempoMap.secondsToPPQN(s.end)},target.track)
        },
        musicChanged:id=>{
            if(music===id)return
            music=id
            updatePartTools()
            lastPanel='song-gen'
            generation.musicChanged()
            refreshWorkbenchRail()
            if(active==='tools'||active==='settings')panels.show(active)
        },
        scoreLock:generation.scoreLock,
        separation:async choice=>{
            generation.refresh(selection)
            await generation.refreshStatus()
            return generation.getSeparationOptions(choice)
        },
        history:()=>{drawer(lastPanel,true);generation.history()},
        settings:async(kind,prompt,parts,choice,olaMusic)=>{
            if(olaMusic&&generation.working)throw Error('请先等当前任务结束。')
            drawer(kind,workbench(kind),olaMusic)
            if(olaMusic||prompt||parts.length||choice)await generation.prepareAction(kind,prompt,prompt,parts,undefined,choice)
            if(active===kind)generation.settings()
        },
        prepare:async(range,prompt,kind,request,parts,direct)=>{
            if(generative.includes(active))drawer('')
            generation.refresh(range)
            await generation.prepareAction(kind,prompt,request,parts,direct)
        },
        edit:editNotes
    })
    get('.fs-main').append(agent.element)
    side.append(agent.box)
    const picture=installStudioPicture(root,{
        effects:effects.open,filmChanged:api.filmChanged,
        video:api.video,picture:api.picture,openFile:()=>run('video'),popout:()=>run('popout'),
        isDetached:api.isDetached,dock:api.dock,drop:file=>api.drop([file],0),tell,
        canEdit:()=>canEdit()&&!recorder.active,models:()=>agent.openModels(),
        area:()=>selection,changed:schedule,play:()=>run('play'),
        position:()=>project?project.tempoMap.ppqnToSeconds(timelinePosition(project)):0,
        seek:seconds=>{
            if(!project||recorder.active)return
            if(service.engine.isPlaying.getValue())service.engine.stop()
            seekTimeline(project,Math.round(project.tempoMap.secondsToPPQN(seconds)))
            paint()
        },
        generate:async(span,fx,prompt,music,signal,current)=>{
            const p=project
            if(!p||!current())throw Error('工作台状态已变化，请重新确认。')
            if(generative.includes(active))drawer('')
            // A video cue is a generation target, never a user-created time selection.
            generation.refresh(selection)
            await generation.prepareAction(fx?'sample':'song-gen',prompt,'',[fx?'FX':'Instrumental'],{
                signal,music,pictureSpan:{start:span.start,end:span.end},pictureTitle:fx?'Video SFX':'Video scoring',scoreLock:false,current:()=>p===project&&current()
            })
        }
    },controller.signal)
    collab=createStudioCollaboration(root,service,{timeline,tell,refresh:schedule,lock:()=>{
        timeline.cancelHarmony()
        picture.cancel();agent.abort();generation.cancel();recorder.interrupt();popup.close()
        drawer('');mix(false);hideComposer()
        for(const dialog of root.querySelectorAll<HTMLDialogElement>('dialog[open]:not(.ft-room)'))dialog.close()
    }})
    const mixer=createMixMaster(service,{tell,select,close:()=>mix(false),export:()=>popup.open('share',ctrl('share'))})
    const toolObserver=new MutationObserver(dockState)
    toolObserver.observe(get('.fs-main'),{childList:true})
    toolObserver.observe(mixer.element,{attributes:true,attributeFilter:['class','hidden']})
    mixer.element.hidden=true;generation.element.hidden=true
    get('.fs-grid').append(timeline.element);detail.append(inspector.element);dock.append(composer.element)
    side.append(generation.element);get('.fs-main').append(mixer.element)
    function mix(on:boolean){
        mixer.element.hidden=!on
        root.querySelectorAll('[data-do=mix]').forEach(b=>b.setAttribute('aria-pressed',String(on)))
        if(on){closeEditor();hideComposer();mixer.refresh(selection)}
        schedule()
    }
    const workbenchButton=get<HTMLButtonElement>('.wb-rail [data-do=music-workbench]')
    const workbench=(id:string)=>generative.includes(id)&&!['stem','separate','sample'].includes(id)
    function refreshWorkbenchRail(){
        if(!generative.includes(active)||generation.operation===active)return
        // Once a dedicated shortcut changes operation, it is the general workbench.
        active=generation.operation
        root.querySelectorAll('.wb-rail button').forEach(b=>b.setAttribute('aria-pressed',String(b===workbenchButton)))
    }
    generation.element.addEventListener('change',refreshWorkbenchRail,{signal:controller.signal})
    function drawer(id:string,main=workbench(id),olaMusic?:Music){
        if(generative.includes(active)&&workbenchButton.getAttribute('aria-pressed')==='true')
            lastPanel=generation.operation
        if(active==='inspector'&&id!=='inspector')inspector.hide()
        active=id
        panels.hide()
        const external=generative.includes(id)
        if(!external)generation.hide()
        generation.element.hidden=!external
        detail.hidden=id!=='inspector'
        side.hidden=!id
        agent.setChat(id==='agent')
        if(external){generation.refresh(selection);generation.openPanel(id as StudioAction,olaMusic)}
        if(id==='inspector')inspector.refresh(selection)
        if(auxiliary.includes(id)){panels.refresh(selection);panels.show(id)}
        root.querySelectorAll<HTMLElement>('.wb-rail button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.do===(main?'music-workbench':id))))
    }
    root.addEventListener('keydown',e=>{
        if(e.key==='Escape'){
            if(!popup.menu.hidden)popup.close()
            else if(piano()||grid())closeEditor()
            else if(!dock.hidden)hideComposer()
            else if(active)drawer('')
            else if(!mixer.element.hidden)mix(false)
            e.stopPropagation()
        }else if(e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable=true]'))e.stopPropagation()
    },{signal:controller.signal})
    function schedule(){
        if(disposed||queued)return
        // One view pass for the complete edit, including any selection changes it caused.
        queued=requestAnimationFrame(()=>{queued=0;if(!disposed)refresh()})
    }
    function refresh(){
        const p=project
        if(!p || !service.hasProfile || p!==service.project)return
        endPulse=projectExtent(p).end
        const rows=liteTracks(p)
        const removed=selection.trackId&&!rows.some(r=>r.id===selection.trackId)?insertedAreas.get(selection.trackId):undefined
        if(removed){
            const source=rows.find(r=>r.id===removed.trackId)
            selection={...removed}
            if(removed.end>removed.start)setTimelineSelection(p,{
                start:Math.round(p.tempoMap.secondsToPPQN(removed.start)),
                end:Math.round(p.tempoMap.secondsToPPQN(removed.end))
            },source?.track)
        }
        const selected=p.regionSelection.selected()
        const id=selected.length===1 ? UUID.toString(selected[0].uuid) : undefined
        const row=id ? rows.find(r=>r.clips.some(clip=>clip.id===id)):undefined
        const clip=row?.clips.find(clip=>clip.id===id)
        const explicit=getExplicitTimelineSelection(p)
        const target=explicit?.track?rows.find(r=>r.track===explicit.track):undefined
        if(target&&explicit&&explicit.end>explicit.start){
            const start=p.tempoMap.ppqnToSeconds(explicit.start),end=p.tempoMap.ppqnToSeconds(explicit.end)
            const covered=coveringClip(p,target.clips,start,end,selection.trackId===target.id?selection.clipId:id)
            selection={trackId:target.id,clipId:covered?.id,start,end}
        }else if(row && clip){
            const start=explicit?p.tempoMap.ppqnToSeconds(explicit.start):clip.start
            const end=explicit?p.tempoMap.ppqnToSeconds(explicit.end):clip.end
            selection={clipId:clip.id,trackId:row.id,start,end}
        }else if(explicit && explicit.end>explicit.start && (!selection.trackId||rows.some(r=>r.id===selection.trackId))){
            selection={trackId:selection.trackId,placement:selection.placement,
                start:p.tempoMap.ppqnToSeconds(explicit.start),end:p.tempoMap.ppqnToSeconds(explicit.end)}
        }else if(selection.clipId || selection.end>selection.start || (selection.trackId && !rows.some(r=>r.id===selection.trackId))){
            const here=p.tempoMap.ppqnToSeconds(timelinePosition(p))
            selection={start:here,end:here}
        }
        const meta=service.profile.meta
        const label=displayNames(p)
        const projectName=meta.name==='Flowtu Session'?caption('未命名工程'):label('project',meta.name)
        if(document.activeElement!==name&&name.value!==projectName)name.value=projectName
        popup.refresh()
        const length=Math.ceil(Number(p.tempoMap.ppqnToSeconds(endPulse).toFixed(3)))
        pickupBars=pickupInfo(p).bars
        const count=endPulse>0?Math.max(0,p.timelineBoxAdapter.signatureTrack.toParts(Math.max(0,endPulse-1)).bars+1-pickupBars):0
        display(durationLabel,Math.floor(length/60)+':'+pad(length%60)+' · '+caption(count+' 小节'))
        const out=p.rootBoxAdapter.audioUnits.adapters().find(u=>u.isOutput)
        if(out){
            const db=out.box.volume.getValue()
            if(master.valueAsNumber!==db)master.value=String(db)
            const gain=db<=-96?'−∞':(db>0?'+':'')+db.toFixed(1)
            const title=caption('主音量 '+gain+' dB')+' · '+(/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl')+' + '+caption('单击归零')
            if(master.getAttribute('aria-valuetext')!==gain+' dB')master.setAttribute('aria-valuetext',gain+' dB')
            if(master.dataset.gain!==gain){
                master.dataset.gain=gain
                master.closest('.fs-master')?.setAttribute('data-gain',gain+' dB')
            }
            if(master.title!==title)master.title=title
        }
        master.disabled=!out||!canEdit()
        undo.disabled=!p.editing.canUndo();redo.disabled=!p.editing.canRedo()
        const looping=p.timelineBox.loopArea.enabled.getValue()
        if(loopToggle.getAttribute('aria-pressed')!==String(looping)){
            loopToggle.setAttribute('aria-pressed',String(looping))
            loopToggle.title=looping?'关闭循环，恢复导出范围':'循环选区或全曲'
        }
        blank.hidden=loading || !!recorder.preview || selection.end>selection.start || !!rows.length || api.hasVideo() || !mixer.element.hidden
        timeline.setPicture(picture.refresh())

        timeline.refresh(selection,rows,endPulse)
        const current=target??row??rows.find(r=>r.id===selection.trackId)
        tools.hidden=!current||!canEdit()||recorder.active
        if(current){
            const name=tools.querySelector(':scope > span')!
            const text=label(current.id,current.label)
            if(name.textContent!==text)name.textContent=text
            ctrl('track-edit').disabled=!current.clips.length
        }
        dockState()
        if(!recorder.active){
            const title=selection.end>selection.start&&recordPunch()?'选区录音（In / Out）':'麦克风录音'
            ctrl('rec').title=ctrl('rec').ariaLabel=caption(title)
        }
        const clipName=current?.clips.find(c=>c.id===selection.clipId)?.region.box.label.getValue()
        const material=selection.end>selection.start&&!selection.placement&&current?.clips.find(c=>c.start<selection.end&&c.end>selection.start&&
            (selection.clipId?c.id===selection.clipId:!c.region.mute))
        if(hasReference!==!!material){hasReference=!!material;updatePartTools()}
        const files=canvasFiles.get(p)
        const source=files && selected.length<=1 ? canvasSource(rows,selection,c=>{
            const file=c.region instanceof AudioRegionBoxAdapter && c.region.optFile.unwrapOrNull()
            return file ? files.get(UUID.toString(file.uuid)) : undefined
        }) : undefined
        agent.refresh(p,selection,clipName?label(selection.clipId,clipName):current?label(current.id,current.label):undefined,current?timeline.tint(current):'',
            hasReference,!!material&&material.region instanceof AudioRegionBoxAdapter,source?.prompt)
        // Hidden inspectors can traverse the entire project to find cuts, takes and fades.
        if(!detail.hidden)inspector.refresh(selection)
        if(!dock.hidden)composer.refresh(selection)
        if(!mixer.element.hidden)mixer.refresh(selection)
        generation.refresh(selection,!generation.element.hidden&&workbenchButton.getAttribute('aria-pressed')==='true',source??null)
        if(!generation.element.hidden)refreshWorkbenchRail()
        if(auxiliary.includes(active))panels.refresh(selection)
        paint()
    }
    function bind(){
        const next=service.hasProfile?service.project:undefined
        if(project!==next){
            if(recorder.active)recorder.interrupt()
            insertedAreas.clear();dialogueTracks.clear();picture.reset()
            projectLife.terminate();project=next;selection={start:0,end:0};popup.close();drawer('')
            lastPanel='song-gen'
            root.querySelector<HTMLDialogElement>('dialog.ft-piano')?.close()
            hasReference=false;updatePartTools()
            agent.refresh(next,selection)
            // Even closed panels must terminate pending jobs when the document is replaced.
            generation.refresh(selection)
            composer.refresh(selection)
            if(next){
                const output=next.rootBoxAdapter.audioUnits.adapters().find(u=>u.isOutput)
                if(output)projectLife.own(meterFader(next,output,master,readout))
                projectLife.ownAll(next.editing.subscribe(schedule),next.tempoMap.subscribe(schedule),next.timelineBoxAdapter.signatureTrack.subscribe(schedule),
                    next.regionSelection.subscribe({onSelected:schedule,onDeselected:schedule}))
            }
        }
        collab?.projectChanged()
        schedule()
    }
    function paint(){
        if(!project||!service.hasProfile||service.project!==project)return
        const remaining=recorder.remaining
        if(remaining!==undefined&&ctrl('rec').dataset.remaining!==String(remaining))ctrl('rec').dataset.remaining=String(remaining)
        const live=recorder.preview?.position()
        const pos=live===undefined?timelinePosition(project):Math.round(project.tempoMap.secondsToPPQN(live))
        const seconds=live??project.tempoMap.ppqnToSeconds(pos)
        // Extend the view for long takes without editing project duration or export locators.
        if(live!==undefined && pos>=service.timeline.range.maxUnits-1){
            const minimum=service.timeline.overviewMinimum
            previousMinimum??=minimum.getValue()
            minimum.setValue(Math.ceil(project.tempoMap.secondsToPPQN(live+60)))
            schedule()
        }
        const parts=project.timelineBoxAdapter.signatureTrack.toParts(pos)
        const position=pad(Math.max(0,parts.bars+1-pickupBars),3)+' '+pad(parts.beats+1)
        if(position!==bars.textContent)bars.textContent=position
        const playing=service.engine.isPlaying.getValue()
        updateClock(seconds,playing||live!==undefined,timeSettings)
        paintStudioMeters(project,playing)
        picture.tick(seconds,playing)
        timeline.tick(seconds,popup.paint(pos))
    }
    function playback(){
        const on=service.engine.isPlaying.getValue()||recorder.active
        ctrl('play').innerHTML=glyph(on?'pause':'play')
        ctrl('play').setAttribute('aria-pressed',String(on))
        cancelAnimationFrame(frame)
        const loop=()=>{paint();if(!disposed && (service.engine.isPlaying.getValue()||recorder.active))frame=requestAnimationFrame(loop)}
        loop()
    }
    async function example(requested?:NightVersion){
        if(!project || loading || recording())return
        const version=requested??'arrange',language=studioLanguage(),copy=nightCopy[language]
        if(liteTracks(project).length || api.hasVideo() || !api.canLoadDemo()){
            if(requested)return tell(copy.changed)
            window.open(nightLink(language,version),'_blank','noopener');return
        }
        const original=project
        const intact=()=>!disposed&&project===original&&!recorder.active&&!collab?.active&&!api.hasVideo()&&api.canLoadDemo()
        loading=true;root.classList.add('fs-loading');schedule()
        try{
            root.dataset.nightLoading=copy.loading
            const {openNightFerry}=await import('./NightFerry')
            if(!intact())throw Error(copy.changed)
            await openNightFerry(service,controller.signal,(ready,total)=>{
                root.dataset.nightLoading=copy.loading+' '+ready+' / '+total
            },version,language,intact)
            tell(version==='console'?copy.consoleReady:version==='producer'?copy.producerReady:version==='arrange'?copy.ready:version==='lock'?'已选第 8 小节末两拍。空格从第 7 小节试听，互换前两轨的 M 可对比。':'夜航 · 已选第 5–8 小节，空格试听。听原曲或扩写时，先点 M 取消静音，再点 S 独奏。')
        }
        catch(error){if(!disposed)tell(String(error))}
        finally{loading=false;delete root.dataset.nightLoading;root.classList.remove('fs-loading');schedule()}
    }
    name.onchange=()=>{if(service.hasProfile&&name.value.trim())service.profile.updateMetaData('name',name.value.trim());schedule()}
    name.onblur=schedule
    name.onkeydown=e=>{
        e.stopPropagation()
        if(e.key==='Enter')name.blur()
        if(e.key==='Escape'){
            // Restore exactly what was displayed, so cancelling doesn't commit
            // a translated placeholder or demo title to the project.
            name.value=displayNames(project)('project',service.profile.meta.name)
            name.blur()
        }
    }
    master.oninput=()=>{
        const out=project?.rootBoxAdapter.audioUnits.adapters().find(u=>u.isOutput)
        if(out&&canEdit())project?.editing.modify(()=>out.box.volume.setValue(master.valueAsNumber),false)
    }
    master.onchange=()=>project?.editing.mark()
    const resetMaster=()=>{
        const p=project,out=p?.rootBoxAdapter.audioUnits.adapters().find(u=>u.isOutput)
        if(!p||!out||!canEdit())return
        if(out.box.volume.getValue()!==0)p.editing.modify(()=>out.box.volume.setValue(0),true)
        master.value='0'
        schedule()
    }
    installUnity(master,resetMaster)
    master.ondblclick=resetMaster
    function run(action:string,anchor?:HTMLElement,targetTrack?:string){
        if(!project || !service.hasProfile)return
        if(action==='portal'){popup.close();api.trigger(action);return}
        if(action==='audit'){popup.close();audit.toggle();return}
        if(action==='collaborate'&&(!recorder.active||collab?.active)){popup.close();collab?.show();return}
        if(!canEdit()&&!['play','start','zoom','shrink','fit'].includes(action))return
        if(collab?.active&&['example','new','open','import-project'].includes(action))return tell('请在协作面板中退出后再切换工程。')
        if(recorder.active && !['rec','play','inspector','zoom','shrink','fit'].includes(action)){recording();return}
        const p=project,engine=service.engine
        if(['more','share','project','mode','song-settings','metro-settings'].includes(action)){
            popup.open(action,anchor??get('.fs-bar [data-do=more]'));return
        }
        popup.close()
        if(action==='sound-effects'){effects.open('');return}
        if(action==='models'){agent.openModels();return}
        if(action.startsWith('area-')){timeline.adjustArea(Number(action.slice(5)));return}
        if(action==='agent'){
            if(anchor?.closest('.wb-rail'))drawer(active==='agent'?'':'agent')
            else {mix(false);hideComposer();agent.show()}
            return
        }
        if(action==='music-workbench'){
            const opened=workbenchButton.getAttribute('aria-pressed')==='true'
            if(opened)drawer('')
            else drawer(workbenchEntry(lastPanel,hasReference),true)
            return
        }
        if(auxiliary.includes(action)||generative.includes(action)){
            if(music==='mureka'&&action!=='backing'&&generative.includes(action)&&!murekaModes.includes(action as GenerationKind)){
                tell('此操作仅支持 Lyria，请在音乐工作台切换。');return
            }
            const shown=anchor?.closest('.wb-rail')?anchor.getAttribute('aria-pressed')==='true':active===action
            drawer(shown?'':action);return
        }
        if(timeline.analysisAction(action))return
        switch(action){
            case 'prepare-grid':piano()?.close();hideComposer();mix(false);return
            case 'track-edit':
                if(grid()||piano())closeEditor()
                else timeline.editSelected(selection)
                return
            case 'track-fx':
                if(!selection.trackId)return
                if(!mixer.element.hidden&&mixer.element.classList.contains('mm-inserts'))mix(false)
                else {mix(true);mixer.showFX(selection.trackId)}
                return
            case 'track-mix':
                if(!mixer.element.hidden&&mixer.element.classList.contains('mm-inserts'))mixer.closeFX()
                else mix(mixer.element.hidden)
                return
            case 'print-midi':void printMidi();return
            case 'clip-midi':void agent.transcribe({...selection});return
            case 'clip-stems':splitClip();return
            case 'agent-replace':
                hideComposer();mix(false);drawer('');agent.preset('replace','');return
            case 'agent-stem':hideComposer();mix(false);agent.preset('audio','生成一段有律动的伴奏，和选区的节奏、和声贴合');return
            case 'agent-midi':hideComposer();mix(false);agent.preset('midi','生成一段切分节奏的 MIDI 电钢琴变奏');return
            case 'edit-notes':editNotes();return
            case 'studio':closeEditor();if(picture.open&&!api.isDetached())picture.toggle(false);drawer('');mix(false);hideComposer();break
            case 'close':drawer('');break
            case 'metro':{
                const metro=engine.preferences.settings.metronome
                metro.enabled=!metro.enabled;break
            }
            case 'show-mix':mix(true);break
            case 'mix':mix(mixer.element.hidden);break
            case 'fx':case 'master-fx':mix(true);mixer.showFX(action==='master-fx'?undefined:targetTrack??selection.trackId);break
            case 'composer':
                if(!dock.hidden)hideComposer()
                else {closeEditor();dock.hidden=false;mix(false);composer.refresh(selection);composer.element.querySelector('input')?.focus()}
                break
            case 'audio':case 'midi':case 'voiceover':case 'guitar':case 'bass':case 'vocals':{
                const dialogue=action==='voiceover'
                const area={...selection},ranged=area.end>area.start
                if(dialogue&&!ranged)return tell('先在时间线上选择配音范围。')
                const anchor=liteTracks(p).find(row=>row.id===area.trackId)?.unit.box
                const labelKey=({audio:'音频轨',midi:'MIDI',guitar:'Guitar',bass:'Bass',vocals:'Vocals',voiceover:'配音'})[action]!
                const label=caption(labelKey)
                const instrument=p.editing.modify(()=>{
                    const product=action==='midi'?createSampledInstrument(p):p.api.createInstrument(InstrumentFactories.Tape,{name:label})
                    if(action==='midi')product.audioUnitBox.volume.setValue(-15)
                    else markSystemTrack(p,UUID.toString(product.trackBox.address.uuid),labelKey,product.instrumentBox.label.getValue())
                    assignStudioTint(p,product.audioUnitBox)
                    if(anchor)p.api.placeAudioUnit(product.audioUnitBox,anchor.index.getValue()+1)
                    p.regionSelection.deselectAll()
                    return product
                },true)
                const trackId=UUID.toString(instrument.unwrap().trackBox.address.uuid)
                const row=liteTracks(p).find(r=>r.id===trackId)
                insertedAreas.set(trackId,area)
                if(ranged&&row){
                    const start=Math.round(p.tempoMap.secondsToPPQN(area.start)),end=Math.round(p.tempoMap.secondsToPPQN(area.end))
                    setTimelineSelection(p,{start,end},row.track)
                    if(dialogue)seekTimeline(p,start)
                }
                select({trackId,start:area.start,end:area.end})
                requestAnimationFrame(()=>{if(p===project&&!disposed)timeline.reveal(trackId)})
                if(dialogue&&row){
                    // Native capture arming immediately opens a stream. Prepare
                    // the destination only and wait for the actual record click.
                    dialogueTracks.add(trackId)
                    drawer('')
                    tell('配音轨已就绪，按录音键开始。')
                    break
                }
                if(action!=='midi'&&action!=='audio')tell(label+' 音轨已添加。点击 R 选择录音轨，再点击顶部录音。')
                break
            }
            case 'start':seekTimeline(p,0);break
            case 'end':seekTimeline(p,projectExtent(p).end);break
            case 'play':
                if(recorder.active){void recorder.toggle();break}
                if(engine.isPlaying.getValue())engine.stop()
                else {
                    void service.audioContext.resume()
                    const last=projectExtent(p).end
                    if(last<=0){tell('先导入音频、录一段或生成 MIDI。');return}
                    const loop=p.timelineBox.loopArea, here=timelinePosition(p)
                    if(loop.enabled.getValue() && (here<loop.from.getValue() || here>=loop.to.getValue()))seekTimeline(p,loop.from.getValue())
                    else if(here>=last)seekTimeline(p,0)
                    engine.play()
                }
                break
            case 'loop':{
                const loop=p.timelineBox.loopArea
                if(loop.enabled.getValue())disableSimpleLoop(p)
                else{
                    const span=selection.end>selection.start?{start:Math.round(p.tempoMap.secondsToPPQN(selection.start)),end:Math.round(p.tempoMap.secondsToPPQN(selection.end))}:projectExtent(p)
                    if(span.end<=span.start)return tell('请先添加音乐或选择范围。')
                    enableSimpleLoop(p,span);seekTimeline(p,span.start)
                }
                break
            }
            case 'rec':{
                const {trackId,start,end}=selection
                if(recorder.active){void recorder.toggle();break}
                const dialogue=!!trackId&&dialogueTracks.has(trackId)
                if(dialogue&&!(end>start))return tell('先在时间线上选择配音范围。')
                const audio=trackId&&liteTracks(p).find(row=>row.id===trackId&&row.track.type===TrackType.Audio)
                const punch=(dialogue||recordPunch())&&end>start?{trackId:audio?trackId:undefined,start,end,dialogue,
                    valid:()=>selection.trackId===trackId&&selection.start===start&&selection.end===end}:undefined
                void recorder.toggle(punch,recordBars())
                break
            }
            case 'inspector':drawer('inspector');break
            case 'undo':case 'redo':stepTimelineHistory(p,action);break
            case 'new':api.newProject();return
            case 'import':case 'song':api.importClips();return
            case 'example':void example();return
            case 'picture':
                if(!picture.open){mix(false);hideComposer();drawer('')}
                picture.toggle();return
            case 'video':api.importVideo();return
            case 'popout':api.openVideoWindow();return
            case 'fit':case 'zoom':case 'shrink':timeline.zoom(action==='fit'?0:action==='zoom'?1.4:1/1.4);return
            default:api.trigger(action);return
        }
        paint();schedule()
    }
    root.onclick=event=>{
        const button=(event.target as Element).closest<HTMLElement>('[data-do]')
        if(!button)return
        try{run(button.dataset.do!,popup.menu.contains(button)?undefined:button)}catch(e){tell(String(e))}
    }
    blank.ondragover=e=>{if(e.dataTransfer?.types.includes('Files')){e.preventDefault();e.stopPropagation()}}
    blank.ondrop=e=>{
        if(!e.dataTransfer?.files.length)return
        e.preventDefault();e.stopPropagation()
        api.drop(Array.from(e.dataTransfer.files),0)
    }
    const status=new MutationObserver(()=>{
        const msg=api.status.textContent??''
        tell(msg.startsWith('Video ready · No audio track added')?'已载入画面。未检测到可用的原声，可单独导入音频。':msg)
        schedule()
    })
    status.observe(api.status,{childList:true,characterData:true,subtree:true})
    api.video.addEventListener('loadedmetadata',schedule);api.video.addEventListener('emptied',schedule)
    life.ownAll(service.projectProfileService.subscribe(bind),service.engine.isPlaying.subscribe(playback),service.engine.position.subscribe(()=>{
        if(!service.engine.isPlaying.getValue()){paint();return}
        if(project && service.hasProfile && service.project===project && endPulse>0 &&
            timelinePosition(project)>=endPulse && !project.timelineBox.loopArea.enabled.getValue() && !recorder.active){
            service.engine.stop()
            seekTimeline(project,endPulse)
        }
    }))
    const unsubscribeTime=subscribeTimeSettings(()=>paint())
    installWorkbenchLanguage(root,controller.signal,schedule)
    bind();playback()
    return {example,recording,
        fitTransferred(){refresh();run('fit')},
        portalState(){
            const session=collab!.portalState()
            return {...session,blocked:session.blocked||disposed||loading,
                recording:recorder.active||service.project.engine.isRecording.getValue(),
                working:generation.working||agent.working||picture.working||effects.busy}
        },
        portalPending(pending:boolean){
            const button=ctrl('portal')
            button.disabled=pending
            button.setAttribute('aria-busy',String(pending))
        },
        canSave:()=>!disposed&&!loading&&!recorder.active&&canEdit(),
        canImportTemplate:()=>!disposed&&!loading&&!recorder.active&&!collab?.active&&canEdit(),
        canAutosave:()=>!disposed&&!loading&&!recorder.active&&!!collab?.canAutosave(),
        autosaveStatus(state:string,message:string){
            durationLabel.dataset.autosave=state
            durationLabel.title=message
        },
        analyzeVideo(){refresh();void picture.analyze(true)},
        captureView():EditorView|undefined{
            if(!project||project!==service.project)return
            const range=service.timeline.range
            return {position:timelinePosition(project),left:range.unitMin,right:range.unitMax,selection:{...selection},...picture.view()}
        },
        restoreView(view:EditorView){
            const p=project
            if(!p||p!==service.project)return
            const range=service.timeline.range
            const s=view.selection
            const row=s.trackId?liteTracks(p).find(r=>r.id===s.trackId):undefined
            selection={...s,trackId:row?.id,clipId:row?.clips.find(c=>c.id===s.clipId)?.id}
            if(selection.clipId)select(selection)
            if(s.end>s.start){
                const start=Math.round(p.tempoMap.secondsToPPQN(s.start)),end=Math.round(p.tempoMap.secondsToPPQN(s.end))
                if(start>=0&&end>start&&end<=0x7fffffff)setTimelineSelection(p,{start,end},row?.track)
            }
            seekTimeline(p,Math.min(range.maxUnits,Math.round(view.position)))
            refresh()
            picture.restore(view)
            if(view.right>view.left&&view.left<range.maxUnits)range.showUnitInterval(view.left,Math.min(range.maxUnits,view.right))
            schedule()
        },
        videoChanged:picture.detached,toggleVideo:()=>run('picture'),togglePlayback:()=>run('play'),openMusic:(kind:'separate'|'inspire')=>drawer(kind),dispose(){
        toolObserver.disconnect();closeEditor()
        disposed=true;cancelAnimationFrame(queued);unsubscribeTime();controller.abort();life.terminate();cancelAnimationFrame(frame);clearTimeout(timer)
        releaseRecordingRange()
        status.disconnect()
        api.video.removeEventListener('loadedmetadata',schedule);api.video.removeEventListener('emptied',schedule)
        collab?.dispose();agent.dispose();recorder.dispose();panels.dispose();generation.dispose();mixer.dispose();timeline.dispose();inspector.dispose();composer.dispose();root.remove()
    }}
}
