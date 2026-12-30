import {TempoRange} from '../tempo-range.js'
import {effectPulses} from './sfx-pulses'
import {chooseTrackSound} from './TrackSoundMenu'
import {installTrackTitle} from './TrackTitle'
import {clearTrackLabel,displayNames} from './NightFerryLabels'
import {automaticTint,studioSwatches,studioTintMap} from './StudioPalette'
import {setTrackColor} from './track-color'
import {installUnity} from './StudioUnity'
import {folderOrigin} from './folder-tree'
import {glyph} from './WorkbenchShell'
import {meterFader} from './StudioMeters'
import {Terminator,UUID} from '@opendaw/lib-std'
import {PPQN,TimeBase} from '@opendaw/lib-dsp'
import {AudioRegionBoxAdapter, AudioUnitBoxAdapter, MetaData, TrackType, Validator} from '@opendaw/studio-adapters'
import {setMeterPoint} from '../ui/timeline/tracks/primary/conductor-points'
import {CaptureAudio, RegionsClipboard, type Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {DragAndDrop} from '../ui/DragAndDrop'
import {WheelScaling} from '../ui/timeline/WheelScaling'
import {clipDragSnap,locatorSnap} from '../ui/timeline/AudioClipSnap'
import {RegionsShortcuts} from '../ui/shortcuts/RegionsShortcuts'
import {GlobalShortcuts} from '../ui/shortcuts/GlobalShortcuts'
import {bindTimelinePinch} from './TrackpadZoom'
import {clipGestures,clipTools} from './StudioClipGestures'
import {nudgeAudioClip,nudgeSeconds} from './StudioClipNudge'
import {clipToolState} from './StudioClipTools'
import type {ClipTool} from './StudioClipTools'
import {caption} from './workbench-copy'
import {editingTool,toolHints,type EditingTool} from './editing-state'
import {keyProfile,onKeyProfileChange,profileSplit,splitKeyLabel,toolForKey,toolKeyLabel} from './tool-shortcuts'
import {navigateWithProfile} from './profile-navigation'
import {drawLiteFade,fadeShape,type FadePart} from './lite-clip-paint'
import {assertAudioEditorRegion} from './editor-audio-actions'
import {crossfades,cutWithCrossfade,syncCrossfades} from './crossfades'
import {deleteScoringRegion} from './scoring-model'
import {duplicateRegions} from './duplicate-regions'
import {liteTracks, liteTrimBoundary, reorderLiteTrack, transferLiteClip, trimLiteClip, type TrimEdge} from './lite-track-edit'
import {applyLiteToolbarEdit, editLiteRange, type LiteClipAction} from './lite-clip-edit'
import {checkPasteTracks, copyTrackRange} from './range-clipboard'
import {getEditingClipboard, setEditingClipboard} from './editing-clipboard'
import {playbackLanes} from './playback-lanes'
import {deleteTracksWithMedia} from './track-delete'
import {timelinePopover, type Choice} from './simple-timeline-popover'
import {automationLane} from './simple-timeline-automation'
import {placeAssetParts} from './scoring-assets'
import {seekTimeline, timelinePosition} from './timeline-seek'
import {clearAudioRange, followSelectedClips, getAudioRange, getExplicitTimelineSelection, loopTimelineSelection, setTimelineSelection} from './timeline-selection'
import {studioLanguage,tr} from './studio-language'
import {projectExtent} from './work-area'
import type {SimpleSelection,Placement} from './simple-types'
import {barSpan,areaBars,clickTarget,coveringClip,resizeArea} from './StudioArea'
import './studio-area.css'
import {getWaveMode,setWaveMode,subscribeWaveMode,type WaveMode} from './StudioWaveform'
import {recordingChoices} from './WorkbenchRecording'
import {recordingLayer,type RecordingPreview} from './RecordingPreview'
import {elapsedLabel,timeAtTick,timeMarks,timeStepMs} from './time-ruler'
import {enableTrackSize,heightChoices} from './WorkbenchTrackSize'
import {generationPulse} from './GenerationPulse'
import {timelineLanes} from './TimelineLanes'
import {timelineDragPreview} from './TimelineDragPreview'
import {waveDrag,transferStart,trackDrop,movedSpan} from './TimelineDrag'
import {createStudioAnalysis} from './StudioAnalysis'
import {readChordTrack} from './StudioChordTrack'
import {conductorGrid,conductorPoints,hasTempoLane,keyName,songKeyId,tempoAt,pickupInfo} from './StudioConductor'
import './simple-timeline.css'
import {createStudioFilmstrip,type PictureSource} from './StudioFilmstrip'
import './studio-filmstrip.css'
import './studio-conductor.css'
import {editTempoPoint,nearestTempoBeat,removeTempoPoint,tempoEvent} from './StudioTempoEdit'
import {drawProjectTempo} from './analysis/project-rhythm.js'
import {editRhythmMark,rhythmMarks,watchRhythm,type MarkerLane} from './StudioRhythmMarkers'

type Row = ReturnType<typeof liteTracks>[number]
type Clip = Row['clips'][number]
type Options = {
    select: (selection: SimpleSelection) => void
    drop: (files: File[], seconds: number, trackId?: string) => void
    add: () => void
    tell: (message: string) => void
    action?: (name: string, targetTrack?:string) => void
    canEdit?: () => boolean
}
type Gesture = {
    id: number, x: number, y: number, at: number, project: Project, row?: Row, clip?: Clip,
    origin?:HTMLElement, moving?:ReturnType<typeof timelineDragPreview>,
    op: 'range' | 'move' | TrimEdge | FadePart, moved: boolean, layer?:HTMLElement, adjust?:boolean, placement?:Placement
    tool: EditingTool, magnet?: ReturnType<typeof clipDragSnap>, locate?: ReturnType<typeof locatorSnap>
}
const colors = ['#cacaca','#949494']
const icons = {
    auto:'<circle cx="8.1" cy="12" r="6.3"/><circle cx="15.9" cy="12" r="6.3" opacity=".68"/><path d="M8 10v4m8-4v4" stroke-width="1.45"/>',
    mono:'<circle cx="12" cy="12" r="6.9"/>',
    stereo:'<circle cx="8.1" cy="12" r="6.3"/><circle cx="15.9" cy="12" r="6.3"/>',
    fx:'<path d="M3 20h1.3c1.9 0 2.7-1.2 3.2-3.5L10 6c.5-2 1.4-2.9 3.1-2.9h2.2M5.7 9h8.2M12.4 12l7.2 8m.6-8-8.8 8" stroke-width="2.1"/>',
    synth:'<path d="M2 12c2.5 0 3.2-6.3 5.5-6.3S9.8 18.3 12 18.3s2.2-12.6 4.5-12.6 3 6.3 5.5 6.3" stroke-width="2.1"/><path d="M2.5 17v2m19-2v2M12 3v1.5" opacity=".55"/>',
    slip:'<path d="M2 12h20m-4-4 4 4-4 4M6 8l-4 4 4 4M9 5v14m3-17v20m3-15v10"/>',
    stretch:'<path d="M3 4v16M21 4v16M6 12h12m-3-3 3 3-3 3M9 9l-3 3 3 3"/>',
    speed:'<path d="M3 19a10 10 0 1 1 18 0H3Zm9-5 5-6M7 10l-1-1m6-2V5"/><circle cx="12" cy="14" r="1.5"/>',
    pitch:'<path d="M5 16V6l8-2v10M18 6v12m-3-8 3-4 3 4m-6 4 3 4 3-4"/><ellipse cx="3.5" cy="17" rx="2.5" ry="2"/><ellipse cx="11" cy="15" rx="2.5" ry="2"/>',
    select:'<path d="M4.2 3.4 19.6 14l-7.9.6L7 21z" fill="currentColor" fill-opacity=".12"/>',
    tempoPen:'<path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4M4 16l4 4"/>',
    cut:'<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8 8 12 11M8 16 20 5"/>',
    trim:'<path d="M8 3v18M4 3h8M4 21h8m4-13v8m4-8v8"/>',
    fade:'<path d="M3 20C5 6 10 4 21 4M3 20h18V4"/>',
    erase:'<path d="m3 14 11-11 7 7-11 11H8l-5-5zm5-5 7 7m-6 5h12"/>',
    mute:'<path d="M3 9h4l5-4v14l-5-4H3zm13 0 6 6m0-6-6 6"/>',
    range:'<path d="M4 4v16m16-16v16M4 12h16M1 4h6m10 0h6M1 20h6m10 0h6"/>',
    automation:'<path d="M2 16h3.1m3.3-1.4 7.2-6.9M19.1 7H22"/><circle cx="6.8" cy="16" r="2.1"/><circle cx="17.1" cy="7" r="2.1"/>',
    more:'<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.85"/><circle cx="12" cy="12" r="1.85"/><circle cx="19" cy="12" r="1.85"/></g>',
    snap:'<path d="M4 4h5v10a3 3 0 0 0 6 0V4h5v10a8 8 0 0 1-16 0zm0 5h5m6 0h5"/>',
    settings:'<path d="M9.5 2h5l.6 2.6 2 1.2 2.7-.7 2.2 4-2 1.9v2l2 1.9-2.2 4-2.7-.7-2 1.2-.6 2.6h-5l-.6-2.6-2-1.2-2.7.7-2.2-4L4 13v-2L2 9.1l2.2-4 2.7.7 2-1.2z"/><circle cx="12" cy="12" r="3.5"/>',
    zoom:'<circle cx="10.4" cy="10.4" r="7.1"/><path d="m16 16 5 5M7.4 10.4h6m-3-3v6"/>',
    chords:'<rect x="2.2" y="4.5" width="19.6" height="15" rx="2.6"/><path d="M7 5v7m5-7v7m5-7v7" stroke-width="3.1" stroke-linecap="butt"/><path d="M7 12v7m5-7v7m5-7v7" stroke-width="1.1"/>',
    blocks:'<rect x="3" y="4" width="7.5" height="6" rx="1.6"/><rect x="13.5" y="4" width="7.5" height="6" rx="1.6"/><rect x="3" y="14" width="18" height="6" rx="1.6"/>',
    audio:'<path d="M2.5 10v4m3.8-8v12M10 3v18m3.8-14v10m3.8-12v14m3.9-9v4"/>',
    mic:'<rect x="8" y="2" width="8" height="13" rx="4"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8"/>',
    drums:'<ellipse cx="12" cy="10.8" rx="9" ry="3.4"/><path d="M3 11v6.2c.6 4.7 17.4 4.7 18 0V11M5.8 13.6l2.6 6 3.6-5.3 3.5 5.3 2.8-6M3.5 3l7.8 7.3M21.2 3l-6.7 6.4"/>',
    bass:'<path d="M13.7 10.2 19 4l2.8-1.7-.4 3.2-6.7 6.2c.8 2-.6 3.1-1.5 3.5-1.6.7-1.2 2.2-2.6 3.7a4.7 4.7 0 0 1-6.6-6.7c1.3-1.3 3-1.2 3.7-2.6.5-1.1 1.8-2.3 3.5-1.5l-1.2 2.1 1.6 1.7zM6.6 14.5l2.6 2.6m1.3-3.6.2.2"/>'
}
const svg = (key:keyof typeof icons) => '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[key] + '</svg>'
function tool(key:keyof typeof icons, hint:string) {
    const item = button('tool',hint,'')
    item.innerHTML = svg(key)
    return item
}
const px = (value: number) => value + 'px'
const pct = (value: number) => value * 100 + '%'
function el<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, text?: string) {
    const node = document.createElement(tag)
    node.className = 'ft-st-' + name
    if (text) node.textContent = text
    return node
}
function button(name: string, title: string, text: string) {
    const node = el('button', name, text)
    node.type = 'button'
    node.title = title
    node.setAttribute('aria-label', title)
    return node
}
function clock(seconds: number, fine = false) {
    const cs = Math.round(seconds * 100)
    const mm = Math.floor(cs / 6000).toString().padStart(2, '0')
    const ss = Math.floor(cs / 100) % 60
    return mm + ':' + String(ss).padStart(2, '0') + (fine ? '.' + String(cs % 100).padStart(2, '0') : '')
}

export function createSimpleTimeline(service: StudioService, options: Options) {
    const element = el('div', 'scroll'), sheet = el('div', 'sheet'), ruler = el('div', 'ruler')
    const corner = el('div', 'corner'), axis = el('div', 'axis'), marks = el('div', 'marks')
    const times=el('div','times'), punchGuide=el('div','punch')
    let punch:{start:number,end:number}|undefined
    punchGuide.hidden=true
    punchGuide.setAttribute('aria-hidden','true')
    const add = button('add', 'Add track', 'Add track'), lanes = el('div', 'lanes'), empty = el('div', 'empty')
    const line = el('i', 'line'), knob = el('i', 'knob'), preview = el('div', 'preview'), marker = el('i', 'drop')
    const footer = el('div', 'footer'), domain = el('div', 'domain')
    const guides = el('div','guides'), tools = el('div','tools'), popup = timelinePopover(attempt)
    const snap = tool('snap','Snap to grid')
    const settings = tool('settings','Timeline settings'), magnify = tool('zoom','Zoom')
    const toolMenu = tool('select','Edit tools')
    let tempoPen=false,cancelStroke:(()=>void)|undefined
    let penScale:{bottom:number,top:number}|undefined
    const {snapping,followCursor,range:nativeRange} = service.timeline
    const automation = new Map<string,'volume'|'panning'>()
    let showTime = false, showChords = true, showArrangement = true
    let showTempo=true,tempoReading:HTMLElement|undefined, meterReading:HTMLElement|undefined,tempoSelection:number|undefined
    const guideNames={meter:'拍号',bar:'小节记号',beat:'节拍记号'}
    const guideIcons={meter:'M4 5h6l-5 6h6m2 8 5-15m-1 11h4m-1-3v8',bar:'M5 20V4m1 1h13l-4 4 4 4H6',beat:'M4 8v8m5-12v16m5-12v8m5-10v12'}
    type GridLane=keyof typeof guideNames
    const gridLanes=Object.keys(guideNames) as GridLane[]
    const visibleLanes=new Set<GridLane>(), rhythmBodies=new Map<GridLane,HTMLElement>()
    let revealArea=false
    let lastClick:{id:string,time:number,x:number,y:number,area?:{start:number,end:number}}|undefined
    const views = new Map<string, HTMLElement>(), projectLife = new Terminator()
    const band=el('div','range'), cap=el('i','area-cap'), hint=el('span','drop-hint','Drop audio or MIDI here')
    band.innerHTML='<i data-area-edge="start" title="拖动调整起点"></i><i data-area-edge="end" title="拖动调整终点"></i>'
    const createHere=button('area-create','在选区创作，自动参考上下文','')
    createHere.innerHTML='<b aria-hidden="true">＋</b><span>创作</span>'
    createHere.onpointerdown=e=>e.stopPropagation()
    createHere.onclick=e=>{e.stopPropagation();options.action?.('agent')}
    band.append(createHere)
    empty.append(hint)
    let labelFor=displayNames(),guideLanguage=studioLanguage()
    let guidesDirty=true, guideExtent=0, guideChords=false, guideArrangement=false, revision=0
    let project: Project | undefined, rows: Row[] = [], selection: SimpleSelection = {start: 0, end: 0}
    let extent = 60, scale = 1, width = 1, latest = 0, gesture: Gesture | undefined
    let fitted = 60, viewLeft = 0
    let gainDrag: HTMLElement | undefined, disposed = false, pending = false
    let ordering:{id:number,project:Project,capture:HTMLElement,track:string,y:number,moved:boolean,marker?:HTMLElement}|undefined

    const picture=createStudioFilmstrip()
    let filmEnd=0, contentSeconds=0, overviewLimit:number|undefined, previousMinimum=0
    function setPicture(source?:PictureSource){
        if(source&&(!source.url||source.duration<=0||!Number.isFinite(source.duration+source.offset)))source=undefined
        filmEnd=source?Math.max(0,source.offset+source.duration):0
        picture.setPicture(source)
    }
    // Extra space is view-only. Neither selecting empty time nor zooming changes
    // the project duration, loop, work area, recording limits or exported audio.
    const overviewFactor=4
    function updateOverview(p?:Project){
        const minimum=service.timeline.overviewMinimum
        if(overviewLimit!==undefined&&minimum.getValue()!==overviewLimit)overviewLimit=undefined
        if(!p||!contentSeconds){
            if(overviewLimit!==undefined)minimum.setValue(previousMinimum)
            overviewLimit=undefined
            return
        }
        if(overviewLimit===undefined)previousMinimum=minimum.getValue()
        // Convert the target duration, not a multiple of the final tick: tempo may vary.
        const limit=Math.min(0x7fffffff,Math.ceil(p.tempoMap.secondsToPPQN(contentSeconds*overviewFactor)))
        overviewLimit=Math.max(previousMinimum,limit)
        if(minimum.getValue()!==overviewLimit)minimum.setValue(overviewLimit)
    }
    function showProjectWidth(factor:2|4){
        const p=source()
        if(!p||p!==project||!contentSeconds||gesture||disposed)return
        const right=p.tempoMap.secondsToPPQN(contentSeconds*factor)
        nativeRange.showUnitInterval(0,Math.min(nativeRange.maxUnits,right))
    }

    const sfxLayer=effectPulses(lanes,views,()=>extent)
    const pulseLayer=generationPulse(views,domain,empty,()=>extent)
    const recording=recordingLayer(element,views,empty)
    const analysis=createStudioAnalysis(service,{...options,selection:()=>selection,begin:pulseLayer.begin,refresh:()=>refresh(selection),
        dock:()=>element.closest<HTMLElement>('.fs-main'),
        seek:time=>{if(project&&!project.isRecording())seekTimeline(project,pulse(project,time))},
        onTempoApplied:()=>{
            tempoSelection=undefined;guidesDirty=true
            if(project){
                const lead=pickupInfo(project).first
                if(timelinePosition(project)<lead)seekTimeline(project,lead)
            }
            refresh(selection)
        },
        onChordsApplied:()=>{showChords=true;guidesDirty=true}})
    const runAnalysis=(action:string)=>{
        if(action==='analyze-chords'&&!showChords){showChords=true;refresh(selection)}
        return analysis.run(action)
    }
    element.setAttribute('aria-label', 'Timeline')
    element.tabIndex = -1
    element.setAttribute('role', 'region')
    const globals=button('globals','自动化与网格设置','自动化与网格设置')
    globals.title='自动化与网格设置 · 显示或隐藏总轨与自动化'
    globals.insertAdjacentHTML('afterbegin',svg('automation'))
    globals.setAttribute('aria-haspopup','menu')
    corner.append(add,globals)
    axis.append(marks, times, cap, knob)
    tools.append(toolMenu,snap,settings,magnify)
    ruler.append(corner, axis, tools)
    footer.append(el('div', 'blank'), empty)
    domain.append(punchGuide,line)
    sheet.append(ruler, guides, picture.row, lanes, footer, domain)
    element.append(sheet)
    add.onclick = e => {e.stopPropagation(); options.add()}
    const source = () => service.hasProfile ? service.project : undefined
    const secondsAt = (clientX: number) => Math.min(extent, Math.max(0, (clientX - axis.getBoundingClientRect().left) / width * extent))
    const pulse = (p: Project, sec: number) => Math.round(p.tempoMap.secondsToPPQN(Math.max(0, sec)))
    const snapped = (p:Project,time:number,bypass=false) => !snapping.gridEnabled || bypass ? time :
        p.tempoMap.ppqnToSeconds(snapping.round(pulse(p,time)))
    const menuAt = (target:HTMLElement, choices:Choice[],kind='') => {
        const {left,bottom} = target.getBoundingClientRect()
        popup.menu(left,bottom+5,choices,kind)
    }
    const toolNames:Record<EditingTool,string> = {select:'Smart / select',range:'Range',cut:'Blade',trim:'Trim',fade:'Fade',mute:'Mute',erase:'Erase'}
    const audioTools=clipGestures({element,popup,project:source,attempt,tell:options.tell,
        editable:()=>!punch&&!gesture&&!gainDrag&&!ordering&&options.canEdit?.()!==false,
        resolve:(node,id)=>rowAt(node)?.clips.find(c=>c.id===id)?.region})
    const toolLabel=(mode:EditingTool)=>mode==='trim'&&toolKeyLabel(mode)==='T'?'3':toolKeyLabel(mode)
    const refreshTool = () => {
        const mode = editingTool.getValue(), key = toolLabel(mode)
        if(tempoPen){
            toolMenu.innerHTML=svg('tempoPen')
            toolMenu.title='速度画笔 (P) · 在速度轨拖动画线，松开恢复原速度 · Esc 退出'
            toolMenu.setAttribute('aria-label','编辑工具 · 速度画笔')
            return
        }
        const audio=audioTools.mode
        if(audio){
            element.dataset.editTool=audio
            toolMenu.innerHTML=svg(audio)
            toolMenu.title=caption(clipTools[audio][0])+(audio==='slip'?' (T)':'')+' · '+caption(clipTools[audio][1])
            toolMenu.setAttribute('aria-label',caption('Edit tools')+' · '+caption(clipTools[audio][0]))
            return
        }
        element.dataset.editTool = mode
        toolMenu.innerHTML = svg(mode)
        const pointer = svg(mode).replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" ').replace('currentColor','white')
        const cursor = mode==='range' ? 'text' : mode==='trim'||mode==='fade' ? 'ew-resize' :
            'url("data:image/svg+xml,' + encodeURIComponent(pointer) + '") 9 9, crosshair'
        element.style.setProperty('--st-edit-cursor',cursor)
        toolMenu.setAttribute('aria-label', 'Edit tools · ' + toolNames[mode])
        toolMenu.title = toolNames[mode] + (key ? ' (' + key + ')' : '') + ' · ' + toolHints[mode]
    }
    const toolsSubscription = editingTool.catchupAndSubscribe(refreshTool)
    const unwatchProfile = onKeyProfileChange(refreshTool)
    function chooseTool(mode:EditingTool|ClipTool|'tempoPen'){
        cancelStroke?.()
        const wasPen=tempoPen
        tempoPen=mode==='tempoPen'
        if(!tempoPen)penScale=undefined
        element.toggleAttribute('data-tempo-pen',tempoPen)
        const audio=Object.hasOwn(clipTools,mode)
        audioTools.set(audio?mode as ClipTool:undefined)
        editingTool.setValue(audio||tempoPen?'select':mode as EditingTool)
        if(tempoPen)element.dataset.editTool='select'
        refreshTool()
        if(showTempo&&wasPen!==tempoPen){guidesDirty=true;refresh(selection)}
        tracks.setHint(audio?toolMenu.title:undefined)
        element.focus({preventScroll:true})
    }
    toolMenu.onclick=()=>menuAt(toolMenu,[
        ...(Object.keys(toolNames) as EditingTool[]).map((mode):Choice=>[
            toolNames[mode],()=>chooseTool(mode),(!tempoPen&&!audioTools.mode&&editingTool.getValue()===mode?'✓ ':'')+toolLabel(mode),svg(mode)
        ]),
        ['速度画笔',()=>chooseTool('tempoPen'),(tempoPen?'✓ ':'')+'P',svg('tempoPen')],[],
        ...(Object.keys(clipTools) as ClipTool[]).map((mode):Choice=>[
            caption(clipTools[mode][0]),()=>chooseTool(mode),(audioTools.mode===mode?'✓ ':'')+(mode==='slip'?'T':''),svg(mode)
        ])
    ],'edit-tools')
    const snapSubscription = snapping.catchupAndSubscribe(()=>{
        snap.setAttribute('aria-pressed',String(snapping.enabled))
        snap.title = 'Snap (N) · ' + snapping.unit.name + ' · Right-click to set grid'
    })
    const snapMenu = () => menuAt(snap,[
        ...(['both','grid','edges'] as const).map((target,i):Choice=>[
            ['Grid and clip edges','Grid only','Clip edges only'][i],()=>{snapping.target=target;snapping.enabled=true},snapping.target===target?'✓':''
        ]), [],
        ...snapping.units.map((unit,i):Choice=>[unit.name,()=>{snapping.index=i;snapping.enabled=true},snapping.index===i?'✓':''])
    ])
    snap.onclick = () => {snapping.enabled=!snapping.enabled}
    snap.oncontextmenu = e => {e.preventDefault();snapMenu()}
    const waveNames:Record<WaveMode,string>={auto:'跟随音源',stereo:'双声道 · 左右分行',mono:'单声道 · 合并显示'}
    const waveChoices=(trackId?:string):Choice[]=>(['auto','stereo','mono'] as const).map(mode=>[
        waveNames[mode],()=>setWaveMode(mode,trackId),getWaveMode(trackId)===mode?'✓':''
    ])
    const visibilityChoice=(name:string,visible:boolean,toggle?:()=>void):Choice=>[
        (visible?'隐藏':'显示')+name,toggle,visible?'✓':''
    ]
    globals.onclick=()=>menuAt(globals,[
        visibilityChoice('速度轨',showTempo,()=>{showTempo=!showTempo;guidesDirty=true;refresh(selection)}),
        ...gridLanes.map(k=>visibilityChoice(k==='meter'?'拍号轨':guideNames[k],visibleLanes.has(k),()=>{
            if(visibleLanes.has(k))visibleLanes.delete(k);else visibleLanes.add(k)
            guidesDirty=true;refresh(selection)
        })),
        visibilityChoice(caption('Chords'),showChords,()=>{showChords=!showChords;refresh(selection)}),
        visibilityChoice(caption('Arrangement'),showArrangement,()=>{showArrangement=!showArrangement;refresh(selection)}),
        [],
        visibilityChoice('自动化',automation.size>0,rows.length?()=>{
            if(automation.size)automation.clear()
            else rows.forEach(row=>automation.set(row.id,'volume'))
            refresh(selection)
        }:undefined)
    ],'track-visibility')
    settings.onclick = () => menuAt(settings,[
        ['所有轨道波形…',()=>menuAt(settings,waveChoices()),waveNames[getWaveMode()].split(' · ')[0]],
        ['Keyboard & appearance…',()=>options.action?.('keyboard-settings')],
        ...heightChoices(project), [],
        ['Time only',()=>{showTime=!showTime;layout()},showTime?'✓':''],
        ['Follow playhead',()=>followCursor.setValue(!followCursor.getValue()),followCursor.getValue()?'✓':''],
        ['Snap grid…',snapMenu,snapping.enabled?snapping.unit.name:'Off']
    ])
    magnify.onclick = () => menuAt(magnify,[
        ['Zoom in',()=>zoom(1.5),'+'],['Zoom out',()=>zoom(1/1.5),'−'],['Fit project',()=>zoom(0),'0'],[],
        ['Project width',contentSeconds?()=>showProjectWidth(2):undefined,'50%'],
        ['Project width',contentSeconds?()=>showProjectWidth(overviewFactor):undefined,'25%']
    ])
    const rowAt = (target: Element | null) => {
        const id = target?.closest<HTMLElement>('.ft-st-row')?.dataset.trackId
        return id ? rows.find(r => r.id === id) : undefined
    }
    function attempt(callback: () => void) {
        try { callback() } catch (reason) { options.tell(reason instanceof Error ? tr(reason.message) : String(reason)) }
    }
    // Reading clientWidth or scrollLeft after writing the transport clock in
    // each playback frame forces synchronous layout. Keep those reads in the
    // ResizeObserver and scroll listener instead.
    let available=0, headerWidth=0, scrollX=0, sizing=false
    let lastPlayhead=NaN, sheetWidth=0
    const rulerMarks:HTMLSpanElement[]=[]
    const secondsMarks:HTMLSpanElement[]=[]
    function drawSeconds(left:number){
        // This scale uses elapsed time, independent of pickups or tempo changes.
        times.hidden=showTime
        if(showTime)return
        const labels=timeMarks(width,extent,left,available)
        labels.forEach(({x,label},i)=>{
            let mark=secondsMarks[i]
            if(!mark){mark=el('span','time-mark');secondsMarks.push(mark);times.append(mark)}
            if(mark.textContent!==label)mark.textContent=label
            mark.style.left=px(x)
        })
        while(secondsMarks.length>labels.length)secondsMarks.pop()!.remove()
    }
    let rulerFrom=0, rulerTo=0, rulerSpacing=0, rulerStep=0, rulerUnit=0, rulerTime=false, rulerWidth=0
    function tick(seconds: number,reading?:{speed:string,meter:string}) {
        if (!Number.isFinite(seconds) || disposed) return
        if(reading){
            const {speed,meter}=reading
            if(tempoReading&&tempoReading.textContent!==speed)tempoReading.textContent=speed
            if(meterReading&&meter&&meterReading.textContent!==meter)meterReading.textContent=meter
        }
        analysis.follow(seconds,!!project?.engine.isPlaying.getValue())
        latest = Math.max(0, seconds)
        const x = latest * width / extent, visible = x <= width
        if (line.hidden===visible) line.hidden=knob.hidden=!visible
        if (!visible) return
        if(x!==lastPlayhead){
            lastPlayhead=x
            line.style.transform=knob.style.transform='translateX('+px(x)+')'
        }
        if((recording.active || followCursor.getValue() && project?.engine.isPlaying.getValue()) && scale>1 && !gesture && !popup.active && available>0 &&
            (x<scrollX || x>scrollX+available)){
            scrollX=Math.max(0,Math.min(width-available,x-available*.15))
            element.scrollLeft=scrollX
        }
        if(recording.active)recording.draw(latest,width/extent,scrollX,available)
    }
    let gridDirty=true, musicalGrid=false
    function drawRuler(left:number,bar:number) {
        const p=project
        if(p&&!showTime&&(rhythmBodies.size||hasTempoLane(p)||p.timelineBoxAdapter.signatureTrack.enabled&&p.timelineBoxAdapter.signatureTrack.size>0)){
            if(!gridDirty&&musicalGrid&&rulerWidth===width&&left>=rulerFrom&&left+available<=rulerTo)return
            gridDirty=false;musicalGrid=true
            rulerWidth=width
            rulerFrom=Math.max(0,left-available)
            rulerTo=left+2*available
            const ratio=width/extent
            const grid=conductorGrid(p,rulerFrom/ratio,Math.min(extent,rulerTo/ratio),ratio)
            paintRhythm(p,grid.pulses)
            drawSeconds(left)
            sheet.style.setProperty('--st-grid',grid.gradient)
            marks.style.background=grid.gradient+' left bottom / 100% 8px no-repeat'
            grid.marks.forEach(({x,label},i)=>{
                let mark=rulerMarks[i]
                if(!mark){mark=el('span','mark');rulerMarks.push(mark);marks.append(mark)}
                if(mark.textContent!==label)mark.textContent=label
                mark.style.left=px(x)
            })
            while(rulerMarks.length>grid.marks.length)rulerMarks.pop()!.remove()
            return
        }
        if(musicalGrid){
            sheet.style.removeProperty('--st-grid')
            marks.style.removeProperty('background')
            musicalGrid=false
            rulerWidth=0
        }
        const unit=showTime ? timeStepMs(width,extent,available)/1000 : bar
        const step=showTime ? 1 : Math.max(1,2**Math.ceil(Math.log2(70*extent/(width*bar))))
        const spacing=width*unit/extent
        const changed=gridDirty || rulerSpacing!==spacing || rulerStep!==step || rulerUnit!==unit || rulerTime!==showTime
        gridDirty=false
        if(changed){
            const beat=!showTime && spacing>104 ? spacing/(p?.timelineBoxAdapter.signatureTrack.signatureAt(0)[0]??4) : spacing
            sheet.style.setProperty('--st-step',px(beat*Math.max(1,2**Math.ceil(Math.log2(9/beat)))))
            sheet.style.setProperty('--st-major',px(spacing*step))
            rulerSpacing=spacing
            rulerStep=step
            rulerUnit=unit
            rulerTime=showTime
        }else if(rulerWidth===width && left>=rulerFrom && left+available<=rulerTo)return
        // Keep one viewport of ticks on either side. Pan without rebuilding
        // the ruler, then reuse the existing spans when a boundary is crossed.
        rulerWidth=width
        rulerFrom=Math.max(0,left-available)
        rulerTo=left+2*available
        drawSeconds(left)
        if(p&&rhythmBodies.size)paintRhythm(p,conductorGrid(p,rulerFrom*extent/width,Math.min(extent,rulerTo*extent/width),width/extent).pulses)
        const first=Math.floor(rulerFrom/(spacing*step))*step
        let index=0
        for(let i=first; i*spacing<Math.min(width-15,rulerTo); i+=step){
            let mark=rulerMarks[index++]
            if(!mark){
                mark=el('span','mark')
                rulerMarks.push(mark)
                marks.append(mark)
            }
            const text=showTime?elapsedLabel(Math.round(i*unit*1000)):String(i+1)
            if(text!==mark.textContent)mark.textContent=text
            mark.style.left=px(i*spacing)
        }
        while(rulerMarks.length>index)rulerMarks.pop()!.remove()
    }
    function layout() {
        if (available<=0 || disposed || sizing) return
        const p=project
        if(p && source()===p){
            const start=p.tempoMap.ppqnToSeconds(nativeRange.unitMin)
            const end=p.tempoMap.ppqnToSeconds(nativeRange.unitMax)
            const readable=Number.isFinite(start+end) && end>start
            viewLeft=readable ? start : 0
            scale=Math.max(1,extent/(readable ? end-start : fitted))
            if(nativeRange.width!==available+12){
                // The native ruler has 12 px of padding. Its width setter
                // synchronously notifies the very same range subscription.
                sizing=true
                try {nativeRange.width=available+12} finally {sizing=false}
            }
        }
        scale=Math.min(scale,2_000_000/available)
        width=Math.round(available*scale)
        if(sheetWidth!==width+headerWidth){
            sheetWidth=width+headerWidth
            sheet.style.width=px(sheetWidth)
        }
        const left=width*viewLeft/extent
        const bar=p ? p.tempoMap.ppqnToSeconds(p.timelineBoxAdapter.signatureTrack.barLengthAt(0)) : 2
        drawRuler(left,bar)
        picture.layout(width/extent,left,available)
        if(Math.abs(scrollX-left)>.5){
            scrollX=left
            element.scrollLeft=left
        }
        tick(latest)
    }
    function resize() {
        headerWidth=corner.offsetWidth+9
        available=element.clientWidth-headerWidth
        layout()
    }
    function zoom(factor: number, clientX?: number) {
        const p = source()
        if (!p || !Number.isFinite(factor) || factor < 0 || gesture || disposed) return
        if (!factor) {
            nativeRange.showUnitInterval(0,Math.min(nativeRange.maxUnits,p.tempoMap.secondsToPPQN(fitted)))
            return
        }
        const view=available, x=latest*width/extent-scrollX
        const at=clientX===undefined ? -1 : clientX-axis.getBoundingClientRect().left-scrollX
        const anchor = at>=0 && at<=view ? at : x>=0 && x<=view ? x : view/2
        if (view<=0 || (factor>1 && width>=2_000_000)) return
        const position = p.tempoMap.secondsToPPQN((scrollX+anchor)*extent/width)
        nativeRange.scaleUnitBy(1/factor-1, Math.max(nativeRange.unitMin,Math.min(nativeRange.unitMax,position)))
    }
    const unbindPinch = bindTimelinePinch(service,zoom)
    const rangeSubscription = nativeRange.subscribe(()=>{
        if (!gesture && project && project===source() && nativeRange.width>12) layout()
    })
    element.onscroll = () => {
        const p = source()
        scrollX=element.scrollLeft
        picture.layout(width/extent,scrollX,available)
        if (!p || disposed || gesture || Math.abs(scrollX-width*viewLeft/extent)<1) return
        nativeRange.moveUnitTo(p.tempoMap.secondsToPPQN(scrollX*extent/width))
    }
    let wheelFrame=0, wheelScale=1, wheelX=0
    element.onwheel = e => {
        if (e.defaultPrevented || e.ctrlKey || e.metaKey || !(e.target instanceof Element) ||
            e.target.closest('input,textarea,select,[role=slider],[contenteditable=true]')) return
        if (!e.shiftKey && !e.altKey && (!e.target.closest('.ft-st-axis') || Math.abs(e.deltaX)>=Math.abs(e.deltaY))) return
        e.preventDefault()
        e.stopPropagation()
        if (e.altKey && !e.shiftKey) element.scrollLeft += WheelScaling.pixelsOf(e)
        else {
            wheelScale=Math.max(.1,Math.min(10,wheelScale/Math.max(.1,1+WheelScaling.scaleOf(e))))
            wheelX=e.clientX
            if(!wheelFrame)wheelFrame=requestAnimationFrame(()=>{
                wheelFrame=0
                const factor=wheelScale
                wheelScale=1
                zoom(factor,wheelX)
            })
        }
    }

    function position(node: HTMLElement, start: number, end: number) {
        node.style.left = pct(start / extent)
        node.style.width = pct(Math.max(0, end - start) / extent)
    }
    function choose(p: Project, row: Row | undefined, clip: Clip | undefined, start: number, end: number, seek:number|null = start, range = false, placement?:Placement) {
        if (source() !== p) return
        const current = p.regionSelection.selected()
        if (clip ? current.length !== 1 || current[0] !== clip.region : current.length !== 0) {
            p.regionSelection.deselectAll()
            if (clip) p.regionSelection.select(clip.region)
        }
        if (clip) p.timelineFocus.focusRegion(clip.region)
        else if (row) p.timelineFocus.focusTrack(row.track)
        else p.timelineFocus.clear()
        revealArea=range&&seek!==null
        if (range) setTimelineSelection(p, {start: pulse(p, start), end: pulse(p, end)}, placement?undefined:clip?.region.trackBoxAdapter.unwrapOrNull() ?? row?.track)
        else if (clip) followSelectedClips(p)
        else clearAudioRange(p)
        if(seek!==null){
            seekTimeline(p, pulse(p, seek))
            tick(seek)
        }
        // Subsequent input (including a double-click or a shortcut) can arrive
        // before SimpleStudio paints the next frame.
        selection={trackId:row?.id,clipId:clip?.id,start,end,placement}
        options.select(selection)
    }
    function selectPoint(p:Project,row:Row|undefined,at:number,clip?:Clip,hit=at){
        const {start,end,seek}=clickTarget(at,clip,hit)
        choose(p,row,clip,start,end,seek)
    }
    function adjustArea(count:number){
        const p=source()
        if(!p||gesture||gainDrag)return
        const row=rows.find(r=>r.id===selection.trackId)
        const now=p.tempoMap.ppqnToSeconds(timelinePosition(p))
        if(count===0)choose(p,row,undefined,now,now,now)
        else if(areaBars.some(n=>n===count)){
            const area=getExplicitTimelineSelection(p)?selection:{trackId:row?.id,start:now,end:now}
            const {start,end,clip,placement}=resizeArea(p,area,row?.clips??[],now,count)
            choose(p,row,clip,start,end,start,true,placement)
        }
        element.focus({preventScroll:true})
    }
    function canEditMeter(p:Project){
        return source()===p&&!p.isRecording()&&options.canEdit?.()!==false
    }
    function removeMeter(p:Project,tick:number){
        if(!canEditMeter(p)||tick<=pickupInfo(p).first)return
        const track=p.timelineBoxAdapter.signatureTrack
        const point=Array.from(track.iterateAll()).find(m=>m.accumulatedPpqn===tick)
        if(!point||point.index<0)return
        const adapter=track.adapterAt(point.index).unwrap()
        p.editing.modify(()=>track.deleteAdapter(adapter),true)
    }
    function editMeter(p:Project,at:number,x:number,y:number,fromLabel=false){
        if(!canEditMeter(p))return
        const track=p.timelineBoxAdapter.signatureTrack
        const tick=track.floorToBar(Math.max(pickupInfo(p).first,Math.round(at)))
        const point=Array.from(track.iterateAll()).find(m=>m.accumulatedPpqn===tick)
        const number=track.toParts(tick).bars+1-pickupInfo(p).bars
        popup.edit(x,y,'第 '+number+' 小节 · 拍号',track.signatureAt(tick).join('/'),value=>{
            if(!canEditMeter(p))return
            const match=/^(\d+)\s*\/\s*(\d+)$/.exec(value.trim())
            if(!match||!Validator.isTimeSignatureValid(+match[1],+match[2]).isSuccess())throw Error('请输入有效拍号，例如 3/4。')
            setMeterPoint(p,tick,+match[1],+match[2])
        },['2/4','3/4','4/4','6/8','7/8'],point&&point.index>=0&&tick>pickupInfo(p).first?
            ()=>removeMeter(p,tick):undefined,fromLabel?{label:'隐藏拍号轨',action:()=>{
            visibleLanes.delete('meter');guidesDirty=true;refresh(selection)
        }}:undefined)
    }
    function changeMark(p:Project,k:MarkerLane,from:number|null,to:number|null){
        if(source()!==p||p.isRecording()||options.canEdit?.()===false)return
        attempt(()=>editRhythmMark(p,k,from,to===null?null:Math.max(0,Math.min(extent,to))))
    }
    function rhythmRow(p:Project,k:GridLane){
        const row=el('div','guide'), body=el('div','guide-body')
        row.classList.add('ft-st-rhythm','ft-st-'+k)
        const name=guideNames[k],meter=k==='meter'
        const label=button('guide-label',meter?'拍号轨':name,'')
        label.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="'+guideIcons[k]+'"/></svg>'
        label.append(el('span','guide-name',name))
        if(meter){
            meterReading=el('span','meter-reading',p.timelineBoxAdapter.signatureTrack.signatureAt(timelinePosition(p)).join('/'))
            label.append(meterReading)
        }
        label.append(el('span','plus','+'))
        label.onclick=()=>{
            const r=label.getBoundingClientRect()
            if(meter)editMeter(p,timelinePosition(p),r.right,r.bottom,true)
            else menuAt(label,[
                ['在播放头添加'+name,()=>changeMark(p,k,null,p.tempoMap.ppqnToSeconds(timelinePosition(p)))],
                ['隐藏'+name,()=>{visibleLanes.delete(k);guidesDirty=true;refresh(selection)}]
            ])
        }
        const locate=(event:MouseEvent)=>{
            const rect=body.getBoundingClientRect()
            return pulse(p,extent*(event.clientX-rect.left)/rect.width)
        }
        body.onclick=e=>{if(!p.isRecording())seekTimeline(p,locate(e))}
        if(meter){
            const edit=(e:MouseEvent)=>{e.preventDefault();editMeter(p,locate(e),e.clientX,e.clientY)}
            body.ondblclick=edit;body.oncontextmenu=edit
        }else{
            body.title='双击添加'+name+' · 拖动调整位置 · Delete 删除'
            body.ondblclick=e=>{
                e.preventDefault();e.stopPropagation()
                const rect=body.getBoundingClientRect()
                changeMark(p,k,null,extent*(e.clientX-rect.left)/rect.width)
            }
        }
        rhythmBodies.set(k,body)
        row.append(label,body)
        return row
    }
    function paintRhythm(p:Project,pulses:ReturnType<typeof conductorGrid>['pulses']){
        if(!rhythmBodies.size)return
        const first=pickupInfo(p).first
        for(const [k,body] of rhythmBodies){
            const nodes=document.createDocumentFragment()
            const marker=(tick:number,title:string,value:string)=>{
                const node=button('grid-point',title,value)
                node.style.left=pct(p.tempoMap.ppqnToSeconds(tick)/extent)
                node.dataset.tick=String(tick)
                node.onclick=e=>{e.stopPropagation();if(!p.isRecording())seekTimeline(p,tick)}
                nodes.append(node)
                return node
            }
            if(k==='meter'){
                const track=p.timelineBoxAdapter.signatureTrack
                const meters=Array.from(track.iterateAll())
                for(const [i,m] of meters.entries()){
                    const tick=m.accumulatedPpqn
                    if(tick<first||p.tempoMap.ppqnToSeconds(tick)>=extent)continue
                    const text=m.nominator+'/'+m.denominator
                    const node=marker(tick,'双击修改拍号 · '+text,text)
                    const edit=(e:MouseEvent)=>{e.preventDefault();e.stopPropagation();editMeter(p,tick,e.clientX,e.clientY)}
                    node.ondblclick=edit;node.oncontextmenu=edit
                    node.onkeydown=e=>{
                        if(e.key!=='Backspace'&&e.key!=='Delete')return
                        e.preventDefault();e.stopPropagation()
                        if(!e.repeat)attempt(()=>removeMeter(p,tick))
                    }
                    if(m.index<0||tick<=first)continue
                    node.classList.add('movable')
                    node.title=text+' · 拖动到小节头 · 双击修改 · 退格或 Delete 删除'
                    node.onpointerdown=down=>{
                        if(down.button||!down.isPrimary||!canEditMeter(p))return
                        down.stopPropagation()
                        node.setPointerCapture(down.pointerId)
                        const origin=p.tempoMap.ppqnToSeconds(tick)
                        const scale=extent/body.getBoundingClientRect().width
                        // Until this change takes effect, bars use the previous signature.
                        const step=track.barLengthAt(tick-1)
                        const min=Math.max(1+Math.floor((first-tick)/step),meters[i-1].accumulatedBars+1-m.accumulatedBars)
                        const max=Math.min(Math.floor((pulse(p,extent)-tick-1)/step),
                            (meters[i+1]?.accumulatedBars??Infinity)-1-m.accumulatedBars)
                        const target=(e:PointerEvent)=>{
                            const dx=e.clientX-down.clientX
                            if(Math.abs(dx)<3)return tick
                            const raw=pulse(p,Math.max(0,origin+dx*scale))
                            return tick+step*Math.max(min,Math.min(max,Math.round((raw-tick)/step)))
                        }
                        node.onpointermove=e=>{
                            const delta=p.tempoMap.ppqnToSeconds(target(e))-origin
                            node.style.transform='translateX('+delta/scale+'px)'
                        }
                        node.onlostpointercapture=()=>{
                            node.style.transform='';node.onpointermove=node.onpointerup=null
                        }
                        node.onpointerup=up=>{
                            const to=target(up)
                            if(to===tick||!canEditMeter(p)||!node.isConnected)return
                            attempt(()=>{
                                const adapter=track.adapterAt(m.index).unwrap()
                                p.editing.modify(()=>track.moveEvent(adapter,to),true)
                                queueMicrotask(()=>rhythmBodies.get('meter')?.querySelector<HTMLElement>('[data-tick="'+to+'"]')?.focus({preventScroll:true}))
                            })
                        }
                    }
                }
            }else{
                const bar=k==='bar',name=guideNames[k]
                const points=rhythmMarks(p,k,pulses.filter(pt=>!bar||pt.beat===1).map(pt=>({
                    time:p.tempoMap.ppqnToSeconds(pt.tick),label:String(bar?pt.bar:pt.beat)
                })))
                let labelAt=-Infinity
                for(const pt of points){
                    const {time}=pt,x=time*width/extent
                    if(x<rulerFrom-24||x>rulerTo+24||time>extent)continue
                    const text=pt.label&&x-labelAt>=(bar?30:23)?pt.label:''
                    if(text)labelAt=x
                    const title=(pt.manual?'手动':'')+name+' · '+clock(time,true)
                    const node=marker(pulse(p,time),title+' · 拖动定位，右键删除',text)
                    node.style.left=pct(time/extent)
                    node.classList.toggle('downbeat',bar||pt.label==='1')
                    node.classList.toggle('manual',!!pt.manual)
                    const remove=()=>changeMark(p,k,time,null)
                    node.oncontextmenu=e=>{
                        e.preventDefault();e.stopPropagation()
                        popup.menu(e.clientX,e.clientY,[['删除'+name,remove,'Del']])
                    }
                    node.onkeydown=e=>{
                        if(e.key!=='Delete'&&e.key!=='Backspace')return
                        e.preventDefault();e.stopPropagation()
                        if(!e.repeat)remove()
                    }
                    // Labels extend beyond the tick. Only the stem itself is occupied.
                    node.ondblclick=e=>{
                        if(pt.manual||Math.abs(e.clientX-node.getBoundingClientRect().left)<3)e.stopPropagation()
                    }
                    node.onpointerdown=e=>{
                        if(e.button||p.isRecording()||options.canEdit?.()===false)return
                        e.stopPropagation()
                        const start=e.clientX,scale=extent/body.getBoundingClientRect().width
                        node.setPointerCapture(e.pointerId)
                        node.onpointermove=move=>{node.style.transform='translateX('+(move.clientX-start)+'px)'}
                        node.onlostpointercapture=()=>{
                            node.style.transform='';node.onpointermove=null;node.onpointerup=null
                        }
                        node.onpointerup=up=>{
                            const dx=up.clientX-start
                            if(Math.abs(dx)<3||source()!==p||options.canEdit?.()===false)return
                            changeMark(p,k,time,time+dx*scale)
                        }
                    }
                }
            }
            body.replaceChildren(nodes)
        }
    }
    function tempoRow(p:Project){
        const row=el('div','guide'),body=el('div','guide-body')
        row.classList.add('ft-st-tempo')
        const label=button('guide-label','速度轨 · 编辑 BPM','')
        label.innerHTML=glyph('metro')
        const here=Math.max(pickupInfo(p).first,timelinePosition(p))
        tempoReading=el('span','tempo-reading',tempoAt(p,here)+' BPM')
        label.append(el('span','guide-name','速度'),tempoReading,el('span','plus','+'))
        label.onclick=()=>menuAt(label,[
            ['在播放头添加速度点…',()=>{
                const r=label.getBoundingClientRect()
                edit(r.right,r.bottom,Math.round(Math.max(original,timelinePosition(p))))
            }],
            ['隐藏速度轨',()=>{showTempo=false;guidesDirty=true;refresh(selection)}]
        ])
        const original=pickupInfo(p).first
        const points=conductorPoints(p,extent,false).filter(pt=>pt.tick>=original)
        if(!points.length){row.append(label,body);return row}
        const low=Math.min(...points.map(pt=>pt.bpm)),high=Math.max(...points.map(pt=>pt.bpm))
        const bottom=penScale?Math.min(penScale.bottom,low):Math.max(30,Math.min(low,TempoRange.max)-20)
        const top=penScale?Math.max(penScale.top,high):Math.max(high,Math.min(TempoRange.max,high+20))
        if(tempoPen)penScale={bottom,top}
        const y=(bpm:number)=>tempoPen?34-32*(bpm-bottom)/(top-bottom):high===low?24:30-11*(bpm-low)/(high-low)
        const graph=document.createElementNS('http://www.w3.org/2000/svg','svg')
        const path=document.createElementNS(graph.namespaceURI!,'path')
        graph.setAttribute('viewBox','0 0 10000 36')
        graph.setAttribute('preserveAspectRatio','none')
        graph.setAttribute('aria-hidden','true')
        path.setAttribute('vector-effect','non-scaling-stroke')
        let curve='M'+points[0].sec/extent*10000+' '+y(points[0].bpm)
        for(const [i,pt] of points.entries()){
            if(!i)continue
            const x=pt.sec/extent*10000,prev=points[i-1]
            const prevEvent=p.timelineBoxAdapter.tempoTrackEvents.unwrap().events.lowerEqual(prev.tick)
            if(prevEvent&&prevEvent.interpolation.type!=='none'){
                for(let j=1;j<=16;j++){
                    const t=prev.tick+(pt.tick-prev.tick)*j/16
                    curve+=' L'+p.tempoMap.ppqnToSeconds(t)/extent*10000+' '+y(tempoAt(p,t))
                }
            }else curve+=' H'+x+' V'+y(pt.bpm)
        }
        path.setAttribute('d',curve+' H10000')
        graph.append(path)
        body.append(graph)
        body.title='双击空白处添加速度点 · 上下拖动调速，左右移动位置 · 按住 Shift 微调'
        const editable=()=>project===p&&!p.isRecording()&&options.canEdit?.()!==false
        if(tempoPen){
            body.title='拖动绘制速度线 · 只修改画过的区间 · P 退出'
            const pointAt=(event:PointerEvent)=>{
                const rect=body.getBoundingClientRect()
                const level=36*(event.clientY-rect.top)/rect.height
                const bpm=Math.round(10*Math.max(bottom,Math.min(TempoRange.max,top,bottom+(34-level)*(top-bottom)/32)))/10
                return {time:Math.max(p.tempoMap.ppqnToSeconds(original),secondsAt(event.clientX)),bpm}
            }
            const preview=document.createElementNS('http://www.w3.org/2000/svg','path')
            preview.setAttribute('vector-effect','non-scaling-stroke')
            preview.setAttribute('stroke','#ffd097')
            preview.setAttribute('stroke-width','2.5')
            graph.append(preview)
            const readout=el('span','tempo-ghost')
            const display=(e:PointerEvent,pt=pointAt(e))=>{
                if(!readout.isConnected)body.append(readout)
                readout.textContent=clock(pt.time,true)+' · '+pt.bpm+' BPM'
                readout.style.left=pct(pt.time/extent)
                readout.classList.toggle('ft-st-tempo-ghost-end',e.clientX>element.getBoundingClientRect().right-150)
            }
            body.addEventListener('pointermove',e=>{if(!cancelStroke)display(e)})
            body.onpointerleave=()=>{if(!cancelStroke)readout.remove()}
            body.onpointerdown=down=>{
                if(!editable()||down.button||!down.isPrimary||cancelStroke)return
                down.preventDefault()
                body.setPointerCapture(down.pointerId)
                const start=pointAt(down)
                const stroke=new Map([[0,start]])
                let previous=0
                const trace=(e:PointerEvent)=>{
                    const pt=pointAt(e),bin=Math.round((pt.time-start.time)*width/extent/3)
                    // Keep the initial time and thin dense pointer streams.
                    const left=Math.min(previous,bin),right=Math.max(previous,bin)
                    for(const key of stroke.keys())if(key>left&&key<right)stroke.delete(key)
                    if(bin!==0||stroke.size>1)stroke.set(bin,pt)
                    previous=bin
                    const ordered=Array.from(stroke.values()).sort((a,b)=>a.time-b.time)
                    preview.setAttribute('d','M'+ordered.map(n=>n.time/extent*10000+' '+y(n.bpm)).join(' L'))
                    display(e,pt)
                    return ordered
                }
                const release=()=>{
                    body.onpointermove=body.onpointerup=body.onpointercancel=body.onlostpointercapture=null
                    if(body.hasPointerCapture(down.pointerId))body.releasePointerCapture(down.pointerId)
                    cancelStroke=undefined;preview.removeAttribute('d');readout.remove()
                }
                trace(down)
                cancelStroke=release
                body.onpointercancel=body.onlostpointercapture=release
                body.onpointermove=e=>{if(e.pointerId===down.pointerId)trace(e)}
                body.onpointerup=e=>{
                    if(e.pointerId!==down.pointerId)return
                    const line=trace(e)
                    release()
                    if(line.length<2||!editable()||!body.isConnected)return
                    attempt(()=>{drawProjectTempo(p,line);tempoSelection=undefined})
                }
            }
            row.append(label,body)
            return row
        }
        const atX=(x:number,free:boolean)=>{
            const raw=pulse(p,secondsAt(x))
            return Math.max(original,free||!snapping.gridEnabled?raw:nearestTempoBeat(p,raw))
        }
        const highlight=(at:number)=>{
            tempoSelection=at
            for(const node of body.querySelectorAll<HTMLButtonElement>('[data-tempo-tick]'))
                node.setAttribute('aria-pressed',String(Number(node.dataset.tempoTick)===at))
        }
        const locate=(at:number)=>{
            highlight(at)
            seekTimeline(p,at)
        }
        const remove=(at:number)=>{
            if(!editable())return
            removeTempoPoint(p,at)
            tempoSelection=undefined
        }
        const edit=(x:number,y:number,at:number)=>{
            if(!editable())return
            const existing=tempoEvent(p,at)
            const title=(existing?'编辑':'添加')+'速度点 · '+clock(p.tempoMap.ppqnToSeconds(at),true)+' · BPM'
            popup.edit(x,y,title,String(tempoAt(p,at)),value=>{
                if(!editable())return
                editTempoPoint(p,at,Number(value))
                locate(at)
            },['80','96','100','120','140'],at>original&&existing?()=>remove(at):undefined)
        }
        const insert=(e:MouseEvent)=>{
            const at=atX(e.clientX,e.shiftKey)
            if(editable()){locate(at);edit(e.clientX,e.clientY,at)}
        }
        body.ondblclick=insert
        body.oncontextmenu=e=>{e.preventDefault();insert(e)}
        body.onclick=e=>{if(project===p&&!p.isRecording())locate(atX(e.clientX,e.shiftKey))}
        points.forEach(({tick,sec,bpm},i)=>{
            const point=tempoEvent(p,tick)
            const text=bpm+' BPM'
            const marker=button('tempo-point',clock(sec,true)+' · '+text+' · 单击选中，双击编辑，拖动调速或移动','')
            marker.dataset.tempoTick=String(tick)
            marker.setAttribute('aria-pressed',String(tick===tempoSelection))
            marker.append(el('span','tempo-value',text))
            marker.style.setProperty('--dot',px(y(bpm)))
            const block=el('div','tempo-block')
            position(block,sec,points[i+1]?.sec??extent)
            // The lower, unlabelled part of the line must remain available
            // for new points even if an interval is only a few pixels wide.
            block.append(marker)
            marker.oncontextmenu=e=>{
                e.preventDefault();e.stopPropagation()
                if(!editable())return
                locate(tick)
                const ramp=point&&point.interpolation.type!=='none'
                popup.menu(e.clientX,e.clientY,[
                    ['编辑速度点…',()=>edit(e.clientX,e.clientY,tick)],
                    ['在此处添加速度点…',()=>insert(e)],
                    [ramp?'至下一点保持恒速':'渐变到下一速度点',points[i+1]?()=>{
                        if(editable())editTempoPoint(p,tick,point?.value??bpm,tick,!ramp)
                    }:undefined],
                    [],
                    ['删除速度点',point&&tick>original?()=>remove(tick):undefined,'Del']
                ])
            }
            marker.onkeydown=e=>{
                if(e.key==='Delete'||e.key==='Backspace'){
                    e.preventDefault();e.stopPropagation()
                    if(!e.repeat)attempt(()=>remove(tick))
                }
            }
            let dragged=false
            marker.onclick=e=>{
                e.stopPropagation()
                if(dragged&&e.detail>0){dragged=false;return}
                if(project!==p||p.isRecording())return
                locate(tick)
                if(e.detail===0){
                    const box=marker.getBoundingClientRect()
                    edit(box.left,box.bottom,tick)
                }
            }
            marker.ondblclick=e=>{e.stopPropagation();edit(e.clientX,e.clientY,tick)}
            marker.onpointerdown=e=>{
                if(e.button||!e.isPrimary||!editable())return
                dragged=false
                const id=e.pointerId, value=point?.value??bpm, scale=extent/width
                let next=tick,speed=value
                const ghost=el('span','tempo-ghost')
                marker.setPointerCapture(id)
                marker.onpointermove=move=>{
                    if(move.pointerId!==id)return
                    const dx=move.clientX-e.clientX,dy=e.clientY-move.clientY
                    if(!dragged&&Math.hypot(dx,dy)<4)return
                    if(!dragged){highlight(tick);body.append(ghost);dragged=true}
                    const raw=pulse(p,Math.min(extent,Math.max(0,sec+dx*scale)))
                    next=!point||tick===original||Math.abs(dx)<4?tick:move.shiftKey||!snapping.gridEnabled?raw:nearestTempoBeat(p,raw)
                    next=Math.max((points[i-1]?.tick??-1)+1,Math.min((points[i+1]?.tick??Infinity)-1,next))
                    const sensitivity=move.shiftKey ? .05 : .5
                    speed=Math.abs(dy)<3?value:Math.max(30,Math.min(TempoRange.max,Math.round((value+dy*sensitivity)*100)/100))
                    const time=p.tempoMap.ppqnToSeconds(next)
                    ghost.style.left=pct(time/extent)
                    ghost.classList.toggle('ft-st-tempo-ghost-end',(1-time/extent)*width<148)
                    ghost.textContent=clock(time,true)+' · '+Number(speed.toFixed(2))+' BPM'
                }
                const release=()=>{
                    ghost.remove()
                    marker.onpointermove=marker.onpointerup=marker.onpointercancel=marker.onlostpointercapture=null
                }
                marker.onpointercancel=marker.onlostpointercapture=release
                marker.onpointerup=up=>{
                    if(up.pointerId!==id)return
                    release()
                    if(!dragged||!editable()||!marker.isConnected||next===tick&&speed===value)return
                    attempt(()=>{
                        editTempoPoint(p,tick,speed,next)
                        locate(next)
                    })
                }
            }
            body.append(block)
        })
        row.append(label,body)
        return row
    }
    function guideRow(p:Project, kind:'Chords'|'Arrangement') {
        const line = el('div','guide'), label = button('guide-label', 'Add to '+kind, ''), body = el('div','guide-body')
        const chord = kind==='Chords', key='flowtu:timeline:'+kind+':v1'
        const points=readChordTrack(p,key)
        if(chord){
            label.title='分析选区和声 · 未选择时分析全曲'
            label.setAttribute('aria-label','Chords · 分析和声')
        }
        label.innerHTML=svg(chord?'chords':'blocks')
        label.append(el('span','guide-name',kind))
        const tonic=chord&&keyName(MetaData.read(p.rootBox,songKeyId))
        if(tonic){
            const badge=el('span','key',tonic)
            badge.title='调号 · '+tonic.replace(/m$/,'')+(tonic.endsWith('m')?' 小调':' 大调')
            label.setAttribute('aria-label','Chords · 分析和声 · '+badge.title)
            label.append(badge)
        }
        label.append(el('span','plus','+'))
        const edit = (x:number,y:number,time:number,existing?:number) => {
            if(options.canEdit?.()===false)return
            const track=p.timelineBoxAdapter.signatureTrack
            const start=track.floorToBar(pulse(p,time))
            const at=existing??(chord ? start+Math.floor((pulse(p,time)-start)/PPQN.Quarter)*PPQN.Quarter : start)
            const old=points.find(pt=>pt.at===at)
            const save = (name?:string) => {
                if (source()!==p||options.canEdit?.()===false) return
                const next=readChordTrack(p,key).filter(pt=>pt.at!==at)
                if(name)next.push(old?.end?{at,name,end:old.end}:{at,name})
                p.editing.modify(()=>MetaData.store(p.rootBox,next.sort((a,b)=>a.at-b.at),key),true)
            }
            const initial=old&&!chord?labelFor('section:'+old.at,old.name):old?.name??''
            popup.edit(x,y,(chord?'Chord':'Section')+' · Bar '+Math.max(0,track.toParts(at).bars+1-pickupInfo(p).bars),initial,name=>{if(name!==initial)save(name)},
                chord?['C','Dm','Em','F','G','Am','Bdim']:['Intro','Verse','Chorus','Bridge','Outro'],old?()=>save():undefined)
        }
        const more=label.lastElementChild as HTMLElement
        const menu=()=>{
            const r=label.getBoundingClientRect()
            popup.menu(r.right-12,r.bottom,[
                ['分析选区和声',()=>analysis.run('analyze-chords')],
                ['分析全曲和声',()=>analysis.run('analyze-all-chords')],
                ['查看上次和声分析',analysis.hasReport()?analysis.showReport:undefined],
                ['校准速度…',()=>analysis.run('calibrate-tempo')],[],
                ['在播放头添加和弦',()=>edit(r.right,r.bottom,latest)]
            ])
        }
        if(chord){
            more.title='和弦轨选项 · 手动添加和弦'
            label.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();menu()}
        }
        label.onclick=e=>{
            const r=label.getBoundingClientRect()
            if(!chord||e.shiftKey)edit(r.right,r.bottom,latest)
            else if(e.target===more)menu()
            else analysis.run('analyze-chords')
        }
        body.title='Click to add '+(chord?'a chord':'a section')
        body.onclick=e=>edit(e.clientX,e.clientY,secondsAt(e.clientX))
        points.forEach(({at,name:sourceName},i)=>{
            const name=chord?sourceName:labelFor('section:'+at,sourceName)
            const start=p.tempoMap.ppqnToSeconds(at)
            const duration=chord?PPQN.Quarter*4:p.timelineBoxAdapter.signatureTrack.barLengthAt(at)*4
            const end=p.tempoMap.ppqnToSeconds(Math.min(points[i].end??Infinity,points[i+1]?.at??points[i].end??(at+duration)))
            if(start>=extent)return
            const section=button('section',name+' · '+clock(start)+' · Shift-click to add, right-click to edit',name)
            position(section,start,Math.min(end,extent))
            section.style.setProperty('--st-block',colors[(i+(chord?0:2))%colors.length])
            section.onclick=e=>{
                e.stopPropagation()
                if (e.shiftKey) edit(e.clientX,e.clientY,secondsAt(e.clientX))
                else if (e.detail>1 || !e.detail) edit(e.clientX,e.clientY,start,at)
                else choose(p,undefined,undefined,start,Math.min(end,extent),start,true)
            }
            section.oncontextmenu=e=>{
                e.preventDefault();e.stopPropagation()
                popup.menu(e.clientX,e.clientY,[
                    ['Edit '+name,()=>edit(e.clientX,e.clientY,start,at)],
                    [chord?'Add chord here':'Add section here',()=>edit(e.clientX,e.clientY,secondsAt(e.clientX))]
                ])
            }
            body.append(section)
        })
        line.append(label,body);return line
    }
    function focusRow(p:Project,row:Row) {
        const now=p.tempoMap.ppqnToSeconds(timelinePosition(p))
        if(selection.trackId===row.id)return
        // A work area follows track focus. Merely selecting the other clip's
        // title is not a range gesture, and must not create a range on an empty track.
        if(selection.end>selection.start&&getExplicitTimelineSelection(p)) {
            const clip=coveringClip(p,row.clips,selection.start,selection.end)
            const blank=!clip&&!row.clips.some(c=>c.end>selection.start&&c.start<selection.end)
            choose(p,row,clip,selection.start,selection.end,null,true,blank?'insert':undefined)
            return
        }
        choose(p,row,undefined,now,now,null)
    }
    let tints=new Map<string,string>()
    const tint=(row:Row,index:number)=>tints.get(UUID.toString(row.unit.uuid))??automaticTint(Math.max(0,index))
    const palette=(p:Project,row:Row,x:number,y:number)=>{
        popup.swatches(x,y,studioSwatches,tint(row,rows.findIndex(r=>r.id===row.id)),hex=>{
            if(p===source() && row.unit.box.isAttached())setTrackColor(p,UUID.toString(row.unit.uuid),hex)
        })
    }
    // Create a note container only on explicit Piano Roll entry. A ranged
    // destination is exact. Otherwise use two bars, capped at the next clip.
    function piano(p:Project,row:Row){
        if(p.isRecording()||recording.active||punch||options.canEdit?.()===false)return
        if(p.audioUnitFreeze.isFrozen(row.unit))throw Error('请先解冻轨道。')
        const same=selection.trackId===row.id
        const ranged=same&&selection.end>selection.start
        const at=ranged?selection.start:p.tempoMap.ppqnToSeconds(Math.max(timelinePosition(p),pickupInfo(p).first))
        const until=ranged?selection.end:barSpan(p,at,2).end
        const hit=row.clips.find(c=>c.id===selection.clipId)??row.clips.find(c=>c.start<=at&&c.end>at)
        if(hit){
            if(hit.id!==selection.clipId)choose(p,row,hit,hit.start,hit.end,null)
            options.action?.('edit-notes')
            return
        }
        const next=row.clips.find(c=>c.start>at)
        const start=pulse(p,at),end=pulse(p,Math.min(until,next?.start??until))
        if(end<=start)return
        const id=p.editing.modify(()=>{
            const note=p.api.createNoteRegion({trackBox:row.track.box,position:start,duration:end-start,name:caption('MIDI')})
            const extent=p.timelineBox.durationInPulses
            if(end>extent.getValue())extent.setValue(end)
            p.regionSelection.deselectAll()
            p.selection.select(note)
            return UUID.toString(note.address.uuid)
        },true).unwrap()
        const fresh=liteTracks(p).find(r=>r.id===row.id)
        const clip=fresh?.clips.find(c=>c.id===id)
        if(!clip||!fresh)return
        choose(p,fresh,clip,clip.start,clip.end,null)
        options.action?.('edit-notes')
    }
    function inspectRow(p:Project,row:Row){
        const now=p.tempoMap.ppqnToSeconds(timelinePosition(p))
        const clip=row.clips.find(c=>c.id===selection.clipId)??row.clips.find(c=>c.start<=now&&c.end>now)
            ??row.clips.find(c=>c.start>now)??row.clips.at(-1)
        if(!clip){options.tell('空轨还没有可编辑的片段。');return}
        if(clip.id!==selection.clipId)choose(p,row,clip,clip.start,clip.end,now)
        options.action?.(clip.region instanceof AudioRegionBoxAdapter?'inspector':'edit-notes')
    }
    const soundChoice=(row:Row):Choice=>[tr('Choose instrument sound'),()=>chooseTrackSound(service,row.unit)]
    function scoreChoice(row:Row,clip?:Clip,range=false):Choice{
        // Bind the command to the right-clicked lane, even when another track is selected.
        const span=range?{start:selection.start,end:selection.end}:
            clip?{clipId:clip.id,start:clip.start,end:clip.end}:{start:0,end:0}
        return ['生成功能谱…',row.clips.length?()=>analysis.run('score-pdf',{trackId:row.id,...span}):undefined,
            range?'选区 PDF':clip?'片段 PDF':'整轨 PDF']
    }
    const trackMenu = (p:Project,row:Row,x:number,y:number,rename:()=>void) => {
        const i=rows.findIndex(r=>r.id===row.id)
        const analyze=(name:string)=>()=>{
            if(selection.end>selection.start){
                if(selection.trackId&&selection.trackId!==row.id){
                    options.tell('请先在要编辑的轨道上框选一段音乐。')
                    return
                }
                analysis.run(name,{...selection,trackId:row.id})
                return
            }
            focusRow(p,row)
            analysis.run(name,{trackId:row.id,start:0,end:0})
        }
        popup.menu(x,y,[
            ['轨道颜色…',()=>palette(p,row,x,y)],
            ['Rename track',options.canEdit?.()===false?undefined:rename],
            row.track.type===TrackType.Notes?[caption('Piano Roll'),()=>piano(p,row),'P']:['编辑轨道片段',row.clips.length?()=>inspectRow(p,row):undefined],
            ['Effects',()=>options.action?.('fx',row.id)],[],
            ['Volume automation',()=>{automation.set(row.id,'volume');refresh(selection)}],
            ['Pan automation',()=>{automation.set(row.id,'panning');refresh(selection)}],[],
            ...(row.track.type===TrackType.Audio?[
                ['波形显示…',()=>popup.menu(x,y,waveChoices(row.id)),waveNames[getWaveMode(row.id)].split(' · ')[0]] as Choice,
                ...recordingChoices(p,row.unit),[] as Choice
            ]:[]),
            ...(row.track.type===TrackType.Audio?[
                ['分析和声',analyze('analyze-chords') ] as Choice,
                scoreChoice(row),
                ['校准速度…',analyze('calibrate-tempo')] as Choice,
                ['按乐器拆分…',analyze('split-instruments')] as Choice
            ]:[soundChoice(row),['自动匹配音色',analyze('match-instruments')] as Choice]),
            ...heightChoices(p,row),[],
            ['Move up',i>0 ? ()=>reorderLiteTrack(p,row.track,rows[i-1].track,false) : undefined],
            ['Move down',i<rows.length-1 ? ()=>reorderLiteTrack(p,row.track,rows[i+1].track,true) : undefined],
            ['Delete track',()=>deleteTracksWithMedia(p,[row.track])]
        ])
    }
    function trackHead(p: Project, row: Row, number: number, paints: Terminator) {
        const head = el('div', 'head'), controls = el('div', 'mix')
        const name = row.label || (row.track.type === TrackType.Audio ? '音频' : 'MIDI') + ' ' + number
        const title = button('title', name, '')
        const icon = button('icon',name+' · 轨道颜色','')
        icon.setAttribute('aria-haspopup','dialog')
        icon.onclick=e=>{e.stopPropagation();const r=icon.getBoundingClientRect();palette(p,row,r.left,r.bottom+6)}
        // Keep the instrument icon stable when the demo's display language changes.
        const instrument=labelFor(row.id,row.unit.label,'en')
        icon.innerHTML = svg(/drum|beat|鼓/i.test(instrument)?'drums':/bass|guitar|贝斯|吉他/i.test(instrument)?'bass':
            /vocal|voice|mic|录音|人声|配音|locución|locução|ナレーション|내레이션/i.test(instrument)?'mic':/synth|合成器/i.test(instrument)?'synth':/piano|keys|钢琴/i.test(instrument)||row.track.type!==TrackType.Audio?'chords':'audio')
        title.append(el('span','name',name))
        // Select immediately even if another track owns a range. Remember that
        // range only until the second click of a rename gesture.
        let previous:{area:SimpleSelection,explicit:boolean}|undefined
        title.addEventListener('click',e=>{
            if(e.detail===1)previous=selection.trackId!==row.id?{area:selection,explicit:!!getExplicitTimelineSelection(p)}:undefined
        },true)
        title.addEventListener('dblclick',()=>{
            if(!previous||selection.trackId!==row.id||source()!==p)return
            const {area,explicit}=previous
            previous=undefined
            const old=rows.find(r=>r.id===area.trackId),clip=old?.clips.find(c=>c.id===area.clipId)
            if((area.trackId&&!old)||(area.clipId&&!clip))return
            choose(p,old,clip,area.start,area.end,null,explicit,area.placement)
        },true)
        const editor=paints.own(installTrackTitle(title,p,row,{
            canEdit:()=>!disposed&&source()===p&&options.canEdit?.()!==false,
            hasSelection:()=>false,
            focus:()=>{
                const current=rows.find(r=>r.id===row.id)
                if(current&&source()===p&&selection.trackId!==row.id)focusRow(p,current)
            },attempt
        }))
        const order=el('span','order',String(number).padStart(2,'0'))
        order.setAttribute('aria-hidden','true')
        icon.append(order)
        head.onclick = e => {
            e.stopPropagation()
            const current=rows.find(r=>r.id===row.id)
            if(!current||source()!==p)return
            if(e.detail>1)inspectRow(p,current)
            else focusRow(p,current)
        }
        head.oncontextmenu=e=>{
            e.preventDefault();e.stopPropagation()
            const current=rows.find(r=>r.id===row.id)
            if(current&&source()===p)trackMenu(p,current,e.clientX,e.clientY,editor.edit)
        }
        head.onpointerdown=e=>{
            if(e.button||!e.isPrimary||gesture||gainDrag||ordering||punch||source()!==p||
                options.canEdit?.()===false||rows.length<2||!(e.target instanceof Element))return
            const hit=e.target.closest<HTMLElement>('button,input')
            if(hit&&hit!==title&&hit!==icon)return
            const capture=hit??head
            capture.setPointerCapture(e.pointerId)
            ordering={id:e.pointerId,project:p,capture,track:row.id,y:e.clientY,moved:false}
        }
        paints.own({terminate(){if(ordering&&head.contains(ordering.capture))cancelOrder()}})
        const {volume, mute, solo, panning} = row.unit.box
        const fader = el('input', 'level'), value = el('span', 'db')
        fader.type = 'range'
        const mapping=AudioUnitBoxAdapter.VolumeMapper
        fader.min = '0'
        fader.max = '1'
        fader.step = '0.001'
        fader.setAttribute('aria-label', name + ' · Volume')
        const volumeDisplay = () => {
            const db = volume.getValue()
            fader.value = String(mapping.x(Math.max(-96,db)))
            value.textContent = db <= -96 ? '−∞' : (db > 0 ? '+' : '') + db.toFixed(1)
            fader.title = value.textContent + ' dB'
            fader.setAttribute('aria-valuetext', fader.title)
        }
        const finish = () => {
            if (gainDrag !== fader) return
            gainDrag = undefined
            if (source() === p) p.editing.mark()
            if (pending) refresh(selection)
        }
        fader.onpointerdown = e => {
            if (e.button || gainDrag) return
            gainDrag = fader
            fader.setPointerCapture(e.pointerId)
            p.editing.mark()
        }
        fader.onpointerup = fader.onpointercancel = fader.onlostpointercapture = finish
        fader.oninput = () => {
            const raw=mapping.y(fader.valueAsNumber)
            const db=Math.abs(raw)<.15?0:Math.max(-96,Math.round(raw*10)/10)
            if (source() === p) p.editing.modify(() => volume.setValue(db), gainDrag !== fader)
        }
        fader.onkeydown = e => {if (e.key.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) e.stopPropagation()}
        const unity=()=>{
            if(source()===p&&options.canEdit?.()!==false&&!gainDrag&&volume.getValue()!==0)
                p.editing.modify(()=>volume.setValue(0),true)
        }
        fader.ondblclick=unity
        installUnity(fader,unity)
        controls.onclick = controls.onpointerdown = e => e.stopPropagation()
        const strip = el('div', 'strip')
        const auto=tool('automation','Automation'), fx=tool('fx','Effects'), more=tool('more','Track options')
        auto.classList.add('ft-st-auto-toggle')
        fx.classList.add('ft-st-fx')
        more.classList.add('ft-st-more')
        strip.append(icon,title)
        if(row.track.type===TrackType.Audio){
            const channels=tool('auto',name+' · 波形显示')
            channels.classList.add('ft-st-channels')
            channels.setAttribute('aria-haspopup','menu')
            const syncWave=()=>{
                const mode=getWaveMode(row.id)
                if(channels.dataset.mode===mode)return
                channels.dataset.mode=mode
                channels.innerHTML=svg(mode)
                channels.title='波形显示 · '+waveNames[mode]+'（仅影响显示）'
            }
            syncWave()
            paints.own({terminate:subscribeWaveMode(syncWave)})
            channels.onclick=e=>{e.stopPropagation();menuAt(channels,waveChoices(row.id))}
            strip.append(channels)
        }
        auto.setAttribute('aria-pressed',String(automation.has(row.id)))
        auto.onclick=e=>{
            e.stopPropagation()
            if(automation.has(row.id))automation.delete(row.id)
            else automation.set(row.id,'volume')
            refresh(selection)
        }
        fx.onclick=e=>{e.stopPropagation();options.action?.('fx',row.id)}
        more.onclick=e=>{e.stopPropagation();const r=more.getBoundingClientRect();trackMenu(p,row,r.left,r.bottom,editor.edit)}
        strip.append(auto,fx,more)
        head.append(strip, controls)
        paints.own(volume.catchupAndSubscribe(volumeDisplay))
        for (const [field, key, hint] of [[mute, 'M', 'Mute'], [solo, 'S', 'Solo']] as const) {
            const control = button('switch', name + ' · ' + hint, key)
            control.onclick = e => {
                e.stopPropagation()
                if (source() === p) p.editing.modify(() => field.setValue(!field.getValue()), true)
            }
            paints.own(field.catchupAndSubscribe(() => control.setAttribute('aria-pressed', String(field.getValue()))))
            controls.append(control)
        }
        const arm=button('switch',name+' · Record arm','R'), monitor=button('switch',name+' · Input monitoring','I')
        const capture=p.captureDevices.get(row.unit.uuid).unwrapOrUndefined()
        arm.dataset.key='R';monitor.dataset.key='I'
        arm.disabled=!capture || p.audioUnitFreeze.isFrozen(row.unit)
        monitor.disabled=arm.disabled || !(capture instanceof CaptureAudio)
        if(capture) {
            const update=()=>{
                const armed=capture.armed.getValue()
                arm.setAttribute('aria-pressed',String(armed))
                monitor.setAttribute('aria-pressed',String(armed && capture instanceof CaptureAudio && capture.monitoringMode!=='off'))
            }
            paints.own(capture.armed.catchupAndSubscribe(update))
            arm.onclick=e=>p.captureDevices.setArm(capture,!e.shiftKey)
            if(capture instanceof CaptureAudio) monitor.onclick=()=>{
                const on=capture.armed.getValue() && capture.monitoringMode!=='off'
                if (!capture.armed.getValue()) p.captureDevices.setArm(capture,true)
                capture.monitoringMode=on?'off':'direct'
                update()
            }
        }
        const pan=button('pan',name+' · Pan','')
        pan.setAttribute('role','slider')
        pan.setAttribute('aria-valuemin','-100');pan.setAttribute('aria-valuemax','100')
        paints.own(panning.catchupAndSubscribe(()=>{
            const val=Math.round(100*panning.getValue())
            pan.style.setProperty('--st-angle',val*1.4+'deg')
            pan.setAttribute('aria-valuenow',String(val))
            pan.title=val===0?'Center':Math.abs(val)+'% '+(val<0?'L':'R')
            pan.setAttribute('aria-valuetext',pan.title)
        }))
        const setPan=(n:number)=>p.editing.modify(()=>panning.setValue(Math.min(1,Math.max(-1,n))),gainDrag!==pan)
        let origin=0, start=0
        pan.onpointerdown=e=>{
            if(e.button||gainDrag)return
            p.editing.mark();gainDrag=pan;pan.setPointerCapture(e.pointerId)
            origin=e.clientX-e.clientY;start=panning.getValue()
        }
        pan.onpointermove=e=>{if(gainDrag===pan)setPan(start+(e.clientX-e.clientY-origin)/75)}
        pan.onpointerup=pan.onpointercancel=pan.onlostpointercapture=()=>{
            if(gainDrag!==pan)return
            gainDrag=undefined;p.editing.mark();if(pending)refresh(selection)
        }
        pan.ondblclick=()=>setPan(0)
        installUnity(pan,()=>{if(source()===p&&options.canEdit?.()!==false&&!gainDrag&&panning.getValue()!==0)setPan(0)})
        pan.onkeydown=e=>{
            if(e.key==='Home')setPan(0)
            else if(e.key.startsWith('Arrow')) setPan(panning.getValue()+(/Right|Up/.test(e.key)?.05:-.05))
            else return
            e.preventDefault();e.stopPropagation()
        }
        controls.append(arm,monitor,fader,value,pan)
        paints.own(meterFader(p,row.unit,fader))
        return head
    }
    const tracks=timelineLanes(lanes,views,{
        clock,tint,clipLabel:(id,source)=>labelFor(id,source),
        menu:clipMenu,
        head(p,row,index,layers,wrapper,owner){
            const head=trackHead(p,row,index+1,owner)
            enableTrackSize(p,row,wrapper,head,element,layers,grip=>{
                gainDrag=grip
                if(!grip&&pending)refresh(selection)
            },owner)
            return head
        },
        activate(p,row,clip){choose(p,row,clip,clip.start,clip.end)},
        automation(p,row,kind,length){
            return automationLane(p,row.unit,kind,length,attempt,next=>{
                if(next)automation.set(row.id,next)
                else automation.delete(row.id)
                revision++
                refresh(selection)
            })
        }
    })
    function refresh(next: SimpleSelection, preparedRows?: Row[], endPulse?:number) {
        if (disposed) return
        selection = next
        const p = source()
        if(p===project)analysis.validateHarmony()
        if (p === project && (gesture || gainDrag || ordering?.moved)) {pending = true; return}
        if (project !== p) {
            cancelOrder()
            popup.close()
            automation.clear()
            analysis.dispose()
            pulseLayer.clear();sfxLayer.clear()
            recording.set()
            pending = false
            projectLife.terminate()
            tracks.clear()
            showTempo=true
            visibleLanes.clear()
            tempoSelection=undefined
            gridDirty=true
            guidesDirty=true
            if(p){
                const dirty=()=>{guidesDirty=true}
                let conductorPending=false
                const conductorChanged=()=>{
                    dirty();gridDirty=true
                    if(conductorPending)return
                    conductorPending=true
                    queueMicrotask(()=>{
                        conductorPending=false
                        if(project===p&&element.isConnected)refresh(selection)
                    })
                }
                projectLife.ownAll(
                    MetaData.catchupAndSubscribe(p.rootBox,folderOrigin,()=>{tints=studioTintMap(p)}),
                    watchRhythm(p,()=>{
                        gridDirty=true
                        if(project===p&&rhythmBodies.size)layout()
                    }),
                    p.boxGraph.subscribeTransaction({onBeginTransaction(){},onEndTransaction(rolledBack){if(!rolledBack)revision++}}),
                    p.tempoMap.subscribe(()=>{conductorChanged();revision++;tracks.tempoChanged()}),
                    p.timelineBoxAdapter.signatureTrack.subscribe(conductorChanged),
                    MetaData.catchupAndSubscribe(p.rootBox,songKeyId,dirty),
                    MetaData.catchupAndSubscribe(p.rootBox,'flowtu:timeline:Chords:v1',dirty),
                    MetaData.catchupAndSubscribe(p.rootBox,'flowtu:timeline:Arrangement:v1',dirty)
                )
            }
            project = p
            scale = 1
            viewLeft = 0
            gainDrag = undefined
            gesture = undefined
            lastClick = undefined
            scrollX=0
            if(wheelFrame)cancelAnimationFrame(wheelFrame)
            wheelFrame=0
            wheelScale=1
            element.scrollTop = element.scrollLeft = 0
        }
        pending = false
        const focus = document.activeElement
        const focusedRow = focus && element.contains(focus) ? rowAt(focus)?.id : undefined
        const focusIndex = focusedRow && focus ? Array.from(focus.closest('.ft-st-row')!.querySelectorAll('button,input')).indexOf(focus) : -1
        labelFor=displayNames(p)
        rows = p ? (preparedRows ?? liteTracks(p)).map(row=>{
            const label=labelFor(row.id,row.label)
            return label===row.label?row:{...row,label}
        }) : []
        if(guideLanguage!==studioLanguage()){guideLanguage=studioLanguage();guidesDirty=true}
        const end = p ? Math.max(filmEnd,p.tempoMap.ppqnToSeconds(endPulse ?? projectExtent(p).end)) : 0
        contentSeconds=Number.isFinite(end)&&end>0?end:0
        if(!recording.active)updateOverview(p)
        const first=p?pickupInfo(p).first:0
        const bars=p?p.tempoMap.ppqnToSeconds(first+p.timelineBoxAdapter.signatureTrack.barLengthAt(first)*9):18
        fitted = Math.max(bars, end * 1.12, selection.end)
        const limit = p ? p.tempoMap.ppqnToSeconds(nativeRange.maxUnits) : 0
        extent = Number.isFinite(limit) && limit>0 ? Math.max(limit,end,selection.end) : fitted
        if(add.disabled!==!p)add.disabled=!p
        if(guidesDirty || guideExtent!==extent || guideChords!==showChords || guideArrangement!==showArrangement){
            cancelStroke?.()
            guidesDirty=false
            if(guideExtent!==extent)gridDirty=true
            guideExtent=extent
            guideChords=showChords
            guideArrangement=showArrangement
            guides.replaceChildren()
            tempoReading=undefined
            rhythmBodies.clear()
            meterReading=undefined
            gridDirty=true
            if(p && showTempo)guides.append(tempoRow(p))
            if(p)for(const k of gridLanes)if(visibleLanes.has(k))guides.append(rhythmRow(p,k))
            if(p && showChords)guides.append(guideRow(p,'Chords'))
            if(p && showArrangement)guides.append(guideRow(p,'Arrangement'))
        }
        const clip = selection.clipId ? rows.find(row=>row.id===selection.trackId)?.clips.find(c=>c.id===selection.clipId) : undefined
        const explicit=p&&getExplicitTimelineSelection(p)
        if(p)tracks.update(p,rows,extent,selection.trackId,automation,revision,explicit?.track?clip:undefined)
        for(const [id,lane] of views){
            const title=lane.parentElement?.querySelector('button.ft-st-title')
            const active=String(id===selection.trackId)
            if(title&&title.getAttribute('aria-pressed')!==active)title.setAttribute('aria-pressed',active)
        }
        if (focusedRow && focusIndex>=0 && focus!==document.activeElement)
            views.get(focusedRow)?.parentElement?.querySelectorAll<HTMLElement>('button,input')[focusIndex]?.focus({preventScroll:true})
        hint.hidden=!!rows.length||selection.end>selection.start
        const bounds=punch??(explicit&&selection.end>selection.start?selection:undefined)
        cap.hidden=!bounds
        if(bounds)position(cap,bounds.start,bounds.end)
        if(punch)position(punchGuide,punch.start,punch.end)
        picture.highlight(bounds?.start??0,bounds?.end??0,extent)
        if(bounds&&selection.end>selection.start){
            position(band,selection.start,selection.end)
            const layer=(selection.trackId ? views.get(selection.trackId) : undefined) ?? (selection.placement==='footer'?empty:domain)
            band.dataset.area=selection.placement??(layer===domain?'global':'edit')
            // Overlapping clips can occupy separate heights on a single lane.
            const selected=clip&&layer.querySelector<HTMLElement>('.ft-st-clip[data-clip-id="'+CSS.escape(clip.id)+'"]')
            band.style.top=selected?.style.top??''
            band.style.height=selected?'calc(var(--st-row) - 8px)':''
            if (band.parentElement!==layer)layer.append(band)
        }else band.remove()
        pulseLayer.draw();sfxLayer.draw()
        if(!recording.active)latest = p ? p.tempoMap.ppqnToSeconds(timelinePosition(p)) : 0
        layout()
        if(revealArea && available>0 && selection.end>selection.start){
            const x=selection.start*width/extent, right=selection.end*width/extent
            const offset=right-x<=available-24?Math.min(x-10,right+12-available):x-10
            if(x<scrollX || right>scrollX+available-6)element.scrollLeft=Math.max(0,x<scrollX?x-10:offset)
        }
        revealArea=false
    }

    function renameClip(p:Project,clip:Clip,x:number,y:number,title:string){
        const initial=labelFor(clip.id,clip.region.box.label.getValue()||clip.region.label)
        popup.edit(x,y,title,initial,name=>{
            if(name!==initial)p.editing.modify(()=>{
                clearTrackLabel(p,clip.id)
                clip.region.box.label.setValue(name)
            },true)
        })
    }
    type Edit = LiteClipAction|'cut'|'copy'|'paste'|'mute'
    function command(p:Project,row:Row,clip:Clip|undefined,action:Edit,at=timelinePosition(p)){
        if(p!==source() || !row.track.box.isAttached())return
        const range=getAudioRange(p)
        if(action==='paste'||action==='copy'||action==='cut'){
            if(p.engine.isPlaying.getValue())throw new Error('Stop playback to edit the clipboard.')
            const tracks=rows.flatMap(r=>playbackLanes(r.track))
            const handler=RegionsClipboard.createHandler({
                getEnabled:()=>!p.engine.isPlaying.getValue(),
                getPosition:()=>at,setPosition:pos=>seekTimeline(p,pos),editing:p.editing,selection:p.regionSelection,
                boxGraph:p.boxGraph,boxAdapters:p.boxAdapters,getTracks:()=>tracks,
                getFocusedTrack:()=>p.timelineFocus.track,overlapResolver:p.overlapResolver
            })
            if(action==='paste'){
                const entry=getEditingClipboard()
                if(entry?.type!=='regions')throw new Error('Copy a clip first.')
                p.timelineFocus.focusTrack(row.track)
                checkPasteTracks(p,entry,tracks,row.track)
                p.editing.modify(()=>handler.paste(entry),true)
                followSelectedClips(p)
                return
            }
            if(range)setEditingClipboard(copyTrackRange(p,{...range,clipId:selection.clipId}))
            else if(clip)setEditingClipboard(handler.copy().unwrap('Select a clip first.'))
            else return
            if(action==='copy')return
            action='delete'
        }
        if(range && (action==='delete'||action==='split'||action==='mute')){
            if(p.audioUnitFreeze.isFrozen(row.unit))throw new Error('Unfreeze this track first.')
            editLiteRange(p,range,action,selection.clipId)
            clearAudioRange(p)
            if(action==='delete')choose(p,row,undefined,selection.start,selection.start)
            else followSelectedClips(p)
            return
        }
        if(!clip || !clip.region.box.isAttached())return
        if(p.audioUnitFreeze.isFrozen(row.unit))throw new Error('Unfreeze this track first.')
        const selected = [...p.regionSelection.selected()]
        if (!range && selected.length>1 && selected.includes(clip.region)){
            if(rows.some(r=>p.audioUnitFreeze.isFrozen(r.unit) && r.clips.some(c=>selected.includes(c.region))))
                throw new Error('Unfreeze this track first.')
            if(action==='duplicate'){duplicateRegions(p,selected);return}
            if(action==='delete'){
                p.editing.modify(()=>{
                    selected.forEach(region=>deleteScoringRegion(p,region))
                    syncCrossfades(p)
                    p.regionSelection.deselectAll()
                },true)
                return
            }
            if(action==='split'){
                const crossing=selected.filter(r=>r.position<at && r.complete>at)
                if(!crossing.length)throw new Error('Place the playhead inside a selected clip.')
                p.editing.modify(()=>crossing.forEach(r=>cutWithCrossfade(p,r,at,true)),true)
                return
            }
        }
        if(action==='mute')p.editing.modify(()=>clip.region.box.mute.setValue(!clip.region.mute),true)
        else {
            const id=applyLiteToolbarEdit(p,clip.id,action,at)
            const dest=liteTracks(p).find(r=>r.clips.some(c=>c.id===id))
            const next=dest?.clips.find(c=>c.id===id)
            if(next)choose(p,dest,next,next.start,next.end)
            else choose(p,row,undefined,clip.start,clip.start)
        }
    }
    function editSelected(area:SimpleSelection) {
        const p=source()
        if(!p||options.canEdit?.()===false||p.engine.isRecording.getValue())return
        const row=liteTracks(p).find(r=>r.id===area.trackId)
        if(!row)return
        const now=p.tempoMap.ppqnToSeconds(timelinePosition(p))
        // A track header has no clip. Use the playhead or the next clip on this lane only.
        const clip=area.clipId?row.clips.find(c=>c.id===area.clipId):area.end>area.start?
            coveringClip(p,row.clips,area.start,area.end):
            row.clips.find(c=>c.start<=now&&now<c.end)??row.clips.find(c=>c.start>now)??row.clips.at(-1)
        if(!clip){options.tell('请在当前轨道选择一个要编辑的片段。');return}
        if(!area.clipId)choose(p,row,clip,clip.start,clip.end,null)
        if(clip.region instanceof AudioRegionBoxAdapter)openClipGrid(row,clip,now)
        else options.action?.('edit-notes')
    }
    function openClipGrid(row:Row,clip:Clip,hit:number){
        options.action?.('prepare-grid')
        const offset=hit>=clip.start&&hit<clip.end?hit-clip.start:0
        analysis.run('edit-tempo-grid',{trackId:row.id,clipId:clip.id,start:clip.start,end:clip.end},offset)
    }
    function clipMenu(p:Project,row:Row,clip:Clip,anchor:HTMLElement){
        if(source()!==p || !clip.region.box.isAttached())return
        const at=timelinePosition(p), play=p.tempoMap.ppqnToSeconds(at)
        const local=selection.clipId===clip.id && !!getExplicitTimelineSelection(p)
        const whole=()=>choose(p,row,clip,clip.start,clip.end,play)
        if(!local)whole()
        const box=anchor.getBoundingClientRect(),x=box.right-14,y=box.bottom+5
        // Range-capable commands read the same selection as the keyboard shortcuts.
        const exec=(name:Edit)=>()=>command(p,row,clip,name,at)
        const action=(name:string)=>()=>options.action?.(name)
        const audio=clip.region instanceof AudioRegionBoxAdapter
        const list:Choice[]=audio ? [
            ['节奏校准台…',()=>openClipGrid(row,clip,play),'完整片段',svg('audio')],
            ['分析和声',()=>analysis.run('analyze-chords'),'',svg('chords')],
            scoreChoice(row,clip,local),
            ['校准速度…',()=>analysis.run('calibrate-tempo')],
            ['按乐器拆分为 MIDI',()=>analysis.run('dettato'),'自动匹配音色',glyph('midi')],
            ['转换为 MIDI',action('clip-midi'),'单旋律',glyph('midi')],
            ['音频分轨',action('clip-stems'),'按来源分轨',glyph('isolate')],
            ['生成伴奏',action('agent-stem'),'',glyph('stem')]
        ] : [
            [caption('Piano Roll'),action('edit-notes'),'P',glyph('midi')],
            ['渲染为音频轨',action('print-midi'),'保留 MIDI',svg('audio')],
            soundChoice(row),
            ['自动匹配音色',()=>analysis.run('match-instruments')],
            ['生成 MIDI 变奏',action('agent-midi'),'',glyph('spark')]
        ]
        if(local)list.unshift(['局部重绘',action('agent-replace'),'参考上下文',glyph('spark')],[])
        list.push([],
            ['重命名',()=>renameClip(p,clip,x,y,'片段名称'),'',glyph('pen')],
            ['创建副本',exec('duplicate'),'⌘D',glyph('duplicate')],
            ['拷贝',exec('copy'),'⌘C',glyph('copy')],
            ['粘贴',getEditingClipboard()?.type==='regions'?exec('paste'):undefined,'⌘V',glyph('paste')],
            ['在播放头处分割',clip.start<play&&play<clip.end?exec('split'):undefined,splitKeyLabel(),svg('cut')],
            [clip.region.mute?'取消静音':'静音',exec('mute'),'',svg('mute')],
            [p.timelineBox.loopArea.enabled.getValue()?'关闭循环':local?'循环选区':'循环此片段',action('loop'),'',glyph('loop')],
            ['片段设置',action('inspector'),'',glyph('sliders')],[],
            ['删除片段',exec('delete'),'⌫',glyph('trash')])
        popup.menu(x,y,list,'clip')
    }
    const creationActions=(redraw:boolean):Choice[]=>{
        const list:Choice[]=[['在选区创作',()=>options.action?.('agent')]]
        if(redraw)list.push(['局部重绘',()=>options.action?.('agent-replace'),'参考上下文'])
        list.push(['在选区生成 MIDI',()=>options.action?.('agent-midi')],['在选区生成音频',()=>options.action?.('agent-stem')])
        return list
    }
    element.oncontextmenu=e=>{
        const p=source(),target=e.target
        if(!p || !(target instanceof Element) || !target.closest('.ft-st-lane,.ft-st-empty'))return
        e.preventDefault();e.stopPropagation()
        const row=rowAt(target)
        const hit=secondsAt(e.clientX),sec=snapped(p,hit,e.shiftKey),at=pulse(p,sec)
        const inArea=!!getExplicitTimelineSelection(p) && selection.trackId===row?.id && selection.end>selection.start && hit>=selection.start && hit<=selection.end
        if(!row||(!target.closest('.ft-st-clip')&&(!inArea||selection.placement))){
            if(!inArea)selectPoint(p,row,sec)
            const actions:Choice[]=inArea?[...creationActions(false),['取消选区',()=>adjustArea(0),'Esc']]:
                areaBars.map((n):Choice=>[n+' 小节',()=>adjustArea(n),'从播放头开始'])
            popup.menu(e.clientX,e.clientY,[
                ...actions,...(!inArea&&row?.track.type===TrackType.Audio&&row.clips.length?[scoreChoice(row)]:[]),
                ['循环开关',()=>options.action?.('loop')],[],
                ['Add track',options.add],['Generate sample',()=>options.action?.('sample')]
            ])
            return
        }
        const id=target.closest<HTMLElement>('.ft-st-clip')?.dataset.clipId
        const clip=row.clips.find(c=>c.id===id)
        const range=getAudioRange(p)
        const inRange=range && inArea
        if(!inRange)choose(p,row,clip,clip?.start??sec,clip?.end??sec,sec)
        const edit=(name:Edit)=>()=>command(p,row,clip,name,at)
        const list:Choice[]=inRange?[...creationActions(true),['取消选区',()=>adjustArea(0),'Esc'],[]]:[]
        if(inRange && selection.clipId && row.track.type===TrackType.Audio)
            list.push(['转换为 MIDI',()=>options.action?.('clip-midi'),'单旋律'],
                ['音频分轨',()=>options.action?.('clip-stems'),'按来源分轨'],[])
        if(row.track.type===TrackType.Notes)list.unshift([caption('Piano Roll'),()=>piano(p,row),'P',glyph('midi')],
            ['渲染为音频轨',()=>options.action?.('print-midi'),'保留 MIDI',svg('audio')])
        if(clip?.region instanceof AudioRegionBoxAdapter){
            list.push(['节奏校准台…',()=>openClipGrid(row,clip,hit),'完整片段',svg('audio')])
        }
        if(clip && !inRange){
            if(clip.region instanceof AudioRegionBoxAdapter)list.push(['转换为 MIDI',()=>options.action?.('clip-midi'),'单旋律'],['音频分轨',()=>options.action?.('clip-stems'),'按来源分轨'],[])
        }
        if(clip||inRange){
            list.push(['分析和声',()=>analysis.run('analyze-chords')])
            if(row.track.type===TrackType.Audio)list.push(scoreChoice(row,clip,!!inRange),
                ['校准速度…',()=>analysis.run('calibrate-tempo')],['按乐器拆分…',()=>analysis.run('split-instruments')],[])
            else list.push(soundChoice(row),['自动匹配音色',()=>analysis.run('match-instruments')],[])
        }
        if(clip || inRange)list.push(
            ['Split',edit('split'),splitKeyLabel()],['Cut',edit('cut'),'⌘X'],['Copy',edit('copy'),'⌘C'])
        list.push(['Paste',getEditingClipboard()?.type==='regions'?edit('paste'):undefined,'⌘V'])
        if(clip)list.push(['Duplicate',edit('duplicate'),'⌘D'],[],
            ['Rename clip',()=>renameClip(p,clip,e.clientX,e.clientY,'Clip name')],
            [clip.region.mute?'Unmute clip':'Mute clip',edit('mute')],
            ['Trim start to cursor',edit('trim-start')],['Trim end to cursor',edit('trim-end')])
        if(clip || inRange)list.push([p.timelineBox.loopArea.enabled.getValue()?'Turn off loop':'Loop selection',()=>options.action?.('loop')])
        list.push([],['Inspector',()=>options.action?.('inspector')],['Effects',()=>options.action?.('fx')],
            ['Stem separation',()=>options.action?.('separate')],['Generate stem',()=>options.action?.('stem')],['Generate sample',()=>options.action?.('sample')])
        if(clip || inRange)list.push([],['Delete',edit('delete'),'⌫'])
        popup.menu(e.clientX,e.clientY,list)
    }
    let edgeFrame=0
    function stopEdgeScroll(){
        if(edgeFrame)cancelAnimationFrame(edgeFrame)
        edgeFrame=0
    }
    // Continue to expose destination tracks when the pointer rests near a
    // viewport edge. Never auto-pan time during a vertical transfer.
    function scrollTracks(e:PointerEvent){
        stopEdgeScroll()
        if(element.scrollHeight<=element.clientHeight)return
        const bounds=element.getBoundingClientRect(),top=ruler.getBoundingClientRect().bottom
        if(e.clientX<bounds.left||e.clientX>bounds.right||e.clientY<top||e.clientY>bounds.bottom)return
        const edge=Math.min(32,(bounds.bottom-top)/4)
        const step=Math.ceil(Math.max(0,e.clientY-bounds.bottom+edge)/3)-Math.ceil(Math.max(0,top+edge-e.clientY)/3)
        if(!step)return
        edgeFrame=requestAnimationFrame(()=>{
            edgeFrame=0
            const previous=element.scrollTop
            element.scrollTop+=step
            if(element.scrollTop===previous)return
            if(ordering)orderMove(e)
            else if(gesture?.op==='move'&&!previewFrame){
                nextMove=e
                previewFrame=requestAnimationFrame(previewMove)
            }
        })
    }
    function orderTarget(e:PointerEvent){
        const el=document.elementFromPoint(e.clientX,e.clientY)
        if(!ordering||!el||!element.contains(el))return
        const target=el.closest('.ft-st-footer')?rows.at(-1):rowAt(el)
        const from=rows.find(r=>r.id===ordering!.track)
        if(!from||!target)return
        const side=trackDrop(rows.indexOf(from),rows.indexOf(target))
        return side?{from,target,side}:undefined
    }
    function cancelOrder(){
        stopEdgeScroll()
        const drag=ordering
        if(!drag)return
        ordering=undefined
        if(drag.marker)delete drag.marker.dataset.orderDrop
        views.get(drag.track)?.parentElement?.classList.remove('is-reordering')
        element.classList.remove('is-reordering')
        if(element.hasPointerCapture(drag.id))element.releasePointerCapture(drag.id)
        if(drag.capture.hasPointerCapture(drag.id))drag.capture.releasePointerCapture(drag.id)
    }
    function orderMove(e:PointerEvent){
        const drag=ordering
        if(!drag||drag.id!==e.pointerId||source()!==drag.project)return
        if(!drag.moved){
            if(Math.abs(e.clientY-drag.y)<5)return
            drag.moved=true
            // Keep normal click/double-click targeting until a drag is confirmed.
            element.setPointerCapture(e.pointerId)
            views.get(drag.track)?.parentElement?.classList.add('is-reordering')
            element.classList.add('is-reordering')
        }
        e.preventDefault()
        scrollTracks(e)
        const result=orderTarget(e)
        const marker=result&&views.get(result.target.id)?.parentElement||undefined
        if(marker!==drag.marker){
            if(drag.marker)delete drag.marker.dataset.orderDrop
            drag.marker=marker
            if(marker&&result)marker.dataset.orderDrop=result.side
        }
    }
    function dragResult(g: Gesture, e: PointerEvent) {
        const {project: p, clip, op, row, at} = g, raw = secondsAt(e.clientX)
        const sec = (time: number) => p.tempoMap.ppqnToSeconds(time)
        const to = g.locate ? sec(g.locate(pulse(p,raw),e.shiftKey)) : snapped(p,raw,e.shiftKey)
        const offset = g.magnet?.(nativeRange.unitToX(pulse(p,raw)),e.shiftKey,e.altKey)
        if (clip && op === 'move') {
            const dest = rowAt(document.elementFromPoint(e.clientX, e.clientY))
            const suggested=offset===undefined ? pulse(p,snapped(p,clip.start+to-at,e.shiftKey)) : clip.region.position+offset
            const start=transferStart(clip.region.position,suggested,e.clientX-g.x,dest?.id!==row?.id)
            if(start!==suggested)snapping.guide.setValue(null)
            const end = clip.region instanceof AudioRegionBoxAdapter ? clip.region.resolveComplete(start) : start + clip.region.duration
            return {row: dest?.track.type === row?.track.type ? dest : undefined, start: sec(start), end: sec(end)}
        }
        if (clip && (op === 'trim-start' || op === 'trim-end')) {
            const origin = op==='trim-start' ? clip.region.position : clip.region.complete
            const limit = sec(liteTrimBoundary(clip.region, op, offset===undefined ? pulse(p,to) : origin+offset,p))
            return {row, start: op === 'trim-start' ? limit : clip.start, end: op === 'trim-end' ? limit : clip.end}
        }
        return {row, start: Math.min(to, at), end: Math.max(to, at)}
    }
    function editFade(g:Gesture,e:PointerEvent,save:boolean) {
        const {project:p,clip,op,layer}=g
        const r=clip?.region
        if(!(r instanceof AudioRegionBoxAdapter) || !layer)return
        const shape=fadeShape(r), at=pulse(p,secondsAt(e.clientX)), delta=(g.y-e.clientY)/Math.max(1,layer.clientHeight)
        if(op==='fade-in')shape.fadeIn=Math.max(0,Math.min(at-r.position,r.duration-r.fading.out))
        if(op==='fade-out')shape.fadeOut=Math.max(0,Math.min(r.complete-at,r.duration-r.fading.in))
        if(op==='curve-in')shape.slopeIn=Math.max(.01,Math.min(.99,r.fading.inSlope+delta))
        if(op==='curve-out')shape.slopeOut=Math.max(.01,Math.min(.99,r.fading.outSlope-delta))
        if(!save){drawLiteFade(layer,r,p,shape);return}
        assertAudioEditorRegion(p,r)
        if(crossfades(p).some(pair=>(op.endsWith('-in')?pair.b:pair.a)===r))throw new Error('This edge belongs to a crossfade.')
        p.editing.modify(()=>{
            r.fading.inField.setValue(shape.fadeIn);r.fading.outField.setValue(shape.fadeOut)
            r.fading.inSlopeField.setValue(shape.slopeIn);r.fading.outSlopeField.setValue(shape.slopeOut)
        },true)
    }
    let previewFrame=0, nextMove:PointerEvent|undefined
    function cancel() {
        cancelOrder()
        if(previewFrame)cancelAnimationFrame(previewFrame)
        previewFrame=0
        nextMove=undefined
        const g = gesture
        gesture = undefined
        if(g)snapping.guide.setValue(null)
        if (g && element.hasPointerCapture(g.id)) element.releasePointerCapture(g.id)
        if(g?.layer && g.clip?.region instanceof AudioRegionBoxAdapter && g.clip.region.box.isAttached())
            drawLiteFade(g.layer,g.clip.region,g.project,fadeShape(g.clip.region))
        g?.moving?.terminate()
        element.classList.remove('is-moving-clip','is-invalid-target')
        preview.remove()
        band.hidden=false
        if (pending) refresh(selection)
    }
    element.onpointerdown = e => {
        const p = source(), target = e.target
        if (e.button || !p || gesture || gainDrag || ordering || !(target instanceof Element) || target.closest('.ft-st-head,.ft-st-corner')) return
        if(punch)return
        const handle=target.closest<HTMLElement>('[data-area-edge]')?.dataset.areaEdge
        if(handle){
            const row=rows.find(r=>r.id===selection.trackId)
            const clip=row?.clips.find(c=>c.id===selection.clipId)
            gesture={id:e.pointerId,project:p,clip,row,x:e.clientX,y:e.clientY,adjust:true,placement:selection.placement,
                at:handle==='start'?selection.end:selection.start,op:'range',moved:false,
                tool:'range',locate:locatorSnap(p,snapping)}
            element.focus({preventScroll:true})
            element.setPointerCapture(e.pointerId)
            e.preventDefault();e.stopPropagation();return
        }
        if (!target.closest('.ft-st-axis,.ft-st-lane,.ft-st-empty,.ft-st-film-body')) return
        const row = rowAt(target), node = target.closest<HTMLElement>('.ft-st-clip')
        const clip = row?.clips.find(c => c.id === node?.dataset.clipId)
        const mode = editingTool.getValue()
        let edge = target.closest<HTMLElement>('[data-clip-edge]')?.dataset.clipEdge
        let layer = target.closest<HTMLElement>('.ft-lite-fades')??undefined
        if(node && mode!=='select'){
            const bounds=node.getBoundingClientRect(), left=e.clientX<bounds.left+bounds.width/2
            if(mode==='fade' && clip?.region instanceof AudioRegionBoxAdapter){
                layer=node.querySelector<HTMLElement>('.ft-lite-fades')??undefined
                if(!edge?.startsWith('curve-'))edge=left?'fade-in':'fade-out'
            }else{
                layer=undefined
                edge=mode==='trim' ? (left?'trim-start':'trim-end') : undefined
            }
        }
        const op = edge==='fade-in'||edge==='fade-out'||edge==='curve-in'||edge==='curve-out'||edge === 'trim-start' || edge === 'trim-end' ? edge :
            clip && mode==='select' && (target.closest('.ft-st-handle') || e.altKey) ? 'move' : 'range'
        element.focus({preventScroll:true})
        const raw=secondsAt(e.clientX), down=pulse(p,raw)
        const timeAxis=target.closest(showTime?'.ft-st-axis':'.ft-st-times')
        const locate=timeAxis ? (tick:number,bypass:boolean)=>{
            if(bypass||!snapping.gridEnabled)return tick
            const sec=timeAtTick(p.tempoMap.ppqnToSeconds(tick),timeStepMs(width,extent,available),width/extent)
            return pulse(p,Math.min(extent,sec))
        } : op==='range' && (!clip || mode==='range'||mode==='select') ? locatorSnap(p,snapping) : undefined
        const magnet=clip?.region instanceof AudioRegionBoxAdapter && (op==='move'||op==='trim-start'||op==='trim-end')
            ? clipDragSnap(p,snapping,[clip.region],clip.region,op==='move'?'move':op==='trim-start'?'start':'end',down) : undefined
        const at=locate ? p.tempoMap.ppqnToSeconds(locate(down,e.shiftKey)) : snapped(p,raw,e.shiftKey)
        gesture = {id:e.pointerId,project:p,clip,row,x:e.clientX,y:e.clientY,at,op,moved:false,layer,origin:node??undefined,
            placement:target.closest('.ft-st-empty')?'footer':undefined,tool:mode,locate,magnet}
        e.preventDefault()
        e.stopPropagation()
        element.setPointerCapture(e.pointerId)
    }
    element.onpointermove = e => {
        if(ordering)return orderMove(e)
        const g = gesture
        if (!g || g.id !== e.pointerId || source() !== g.project) return
        if (!g.moved){
            const dx=e.clientX-g.x,dy=e.clientY-g.y
            if(Math.hypot(dx,dy)<4)return
            if(g.op==='range'&&g.tool==='select'&&g.clip&&!g.adjust&&options.canEdit?.()!==false){
                const action=waveDrag(dx,dy)
                if(!action)return
                if(action==='move'){
                    const r=g.clip.region,p=g.project,down=pulse(p,secondsAt(g.x))
                    g.op='move'
                    g.locate=undefined
                    g.at=snapped(p,secondsAt(g.x),e.shiftKey)
                    if(r instanceof AudioRegionBoxAdapter)g.magnet=clipDragSnap(p,snapping,[r],r,'move',down)
                }
            }
        }
        g.moved = true
        stopEdgeScroll()
        lastClick=undefined
        if(g.clip && ['cut','mute','erase'].includes(g.tool))return
        nextMove=e
        if(!previewFrame)previewFrame=requestAnimationFrame(previewMove)
    }
    function previewMove(){
        previewFrame=0
        const e=nextMove, g=gesture
        nextMove=undefined
        if(!g || !e || g.id!==e.pointerId || g.project!==source())return
        if(g.layer){editFade(g,e,false);return}
        const {row, start, end} = dragResult(g, e)
        if(g.op==='move'){
            scrollTracks(e)
            const lane=row&&views.get(row.id)
            element.classList.add('is-moving-clip')
            element.classList.toggle('is-invalid-target',!lane)
            if(!lane||!g.clip||!g.origin){g.moving?.hide();return}
            const moving=g.moving??=timelineDragPreview(g.project,g.clip.region,g.origin)
            position(moving.node,start,end)
            moving.show(lane,e.altKey)
            return
        }
        const layer = row ? views.get(row.id) : g.placement==='footer'?empty:domain
        if (!layer) return
        band.hidden=g.op==='range'
        preview.classList.toggle('is-edit', g.op !== 'range')
        position(preview, start, end)
        if (preview.parentElement !== layer) layer.append(preview)
    }
    element.onpointercancel = element.onlostpointercapture = e => {
        if(e.pointerId===ordering?.id){
            if(e.type==='lostpointercapture'&&e.target!==element&&ordering.moved&&element.hasPointerCapture(e.pointerId))return
            cancel()
            return
        }
        // Transfer of a touch's implicit capture from a clip to the scroller bubbles a loss on the clip.
        if(e.type==='lostpointercapture' && e.target!==element)return
        if(e.pointerId===gesture?.id)cancel()
    }
    element.onpointerup = e => {
        if(e.pointerId===ordering?.id){
            const {project:p,moved}=ordering
            const result=moved?orderTarget(e):undefined
            cancelOrder()
            if(result&&source()===p&&options.canEdit?.()!==false&&result.from.track.box.isAttached()&&result.target.track.box.isAttached()){
                attempt(()=>reorderLiteTrack(p,result.from.track,result.target.track,result.side==='after'))
                element.focus({preventScroll:true})
            }
            if(pending)refresh(selection)
            return
        }
        const g = gesture
        if (!g || g.id !== e.pointerId) return
        e.stopPropagation()
        const {project: p, row, clip, op, at} = g
        cancel()
        if (source() !== p || (clip && !clip.region.box.isAttached())) return
        attempt(() => {
            if(clip && row && (g.tool==='cut'||g.tool==='mute'||g.tool==='erase')){
                if(g.moved)return
                choose(p,row,clip,clip.start,clip.end,at)
                command(p,row,clip,g.tool==='cut'?'split':g.tool==='erase'?'delete':'mute',pulse(p,at))
                return
            }
            if (!g.moved) {
                const previous=lastClick
                lastClick=undefined
                // Only a second plain click on the same clip opens an editor. A drag,
                // modifier, tool gesture or handle adjustment cancels the double-click.
                const plain=g.tool==='select'&&!audioTools.mode&&!g.adjust&&!e.altKey&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey
                if(plain&&row&&clip&&(op==='range'||op==='move')&&previous?.id===clip.id&&
                    e.timeStamp-previous.time<380&&Math.hypot(g.x-previous.x,g.y-previous.y)<6&&
                    options.canEdit?.()!==false&&!p.engine.isRecording.getValue()){
                    const area=previous.area??clip
                    choose(p,row,clip,area.start,area.end,at,!!previous.area)
                    if(clip.region instanceof AudioRegionBoxAdapter)openClipGrid(row,clip,secondsAt(g.x))
                    else options.action?.('edit-notes')
                    return
                }
                if(g.adjust)return
                if(clip&&plain&&(op==='range'||op==='move')){
                    const hit=secondsAt(g.x)
                    const keep=selection.clipId===clip.id&&selection.start<=hit&&hit<selection.end&&getExplicitTimelineSelection(p)
                    lastClick={id:clip.id,time:e.timeStamp,x:g.x,y:g.y,
                        area:keep?{start:selection.start,end:selection.end}:undefined}
                }
                selectPoint(p,row,at,clip,secondsAt(g.x))
                return
            }
            if(op==='fade-in'||op==='fade-out'||op==='curve-in'||op==='curve-out'){
                editFade(g,e,true)
                if(clip)choose(p,row,clip,clip.start,clip.end,latest)
                return
            }
            const result = dragResult(g, e)
            snapping.guide.setValue(null)
            if (!clip || op === 'range') {
                if(pulse(p,result.end)<=pulse(p,result.start)){
                    if(!g.adjust)selectPoint(p,row,result.start,clip,secondsAt(g.x))
                    return
                }
                const within=row && !g.placement ? coveringClip(p,row.clips,result.start,result.end,clip?.id) : undefined
                const blank=row && !within && !row.clips.some(c=>c.end>result.start && c.start<result.end)
                choose(p, row, within, result.start, result.end, result.start, true,blank?'insert':g.placement)
                return
            }
            if (op === 'move' && !result.row) {options.tell('请移到同类型的轨道'); return}
            if(options.canEdit?.()===false)return
            const saved=op==='move'&&selection.clipId===clip.id&&getExplicitTimelineSelection(p)?selection:undefined
            // Include native selection changes in the same undo step as the gesture.
            const id = p.editing.modify(() => {
                if (op === 'move') return transferLiteClip(p, clip.id, result.row!.track, pulse(p, result.start), e.altKey)
                trimLiteClip(p, clip.region, op, pulse(p, op === 'trim-start' ? result.start : result.end))
                const current = p.regionSelection.selected()
                if (current.length !== 1 || current[0] !== clip.region) {
                    p.regionSelection.deselectAll()
                    p.regionSelection.select(clip.region)
                }
                p.timelineFocus.focusRegion(clip.region)
                return clip.id
            }, true).unwrap()
            const dest = liteTracks(p).find(r => r.clips.some(c => c.id === id))
            const moved = dest?.clips.find(c => c.id === id)
            if (!moved)return
            if(saved){
                const seconds=clip.region instanceof AudioRegionBoxAdapter&&clip.region.timeBase===TimeBase.Seconds
                const span=({start,end}:{start:number,end:number})=>seconds?{start,end}:{start:pulse(p,start),end:pulse(p,end)}
                const shifted=movedSpan(span(clip),span(moved),span(saved))
                if(shifted){
                    const sec=(n:number)=>seconds?n:p.tempoMap.ppqnToSeconds(n)
                    choose(p,dest,moved,sec(shifted.start),sec(shifted.end),null,true)
                    return
                }
            }
            choose(p,dest,moved,moved.start,moved.end,null)
        })
    }
    const insertion = (p: Project, x: number) => rows.length || projectExtent(p).end ? snapped(p,secondsAt(x)) : 0
    const drop = DragAndDrop.installTarget(element, {
        enter() {},
        leave() {marker.remove()},
        drag(e, data) {
            if (!project || (data.type !== 'file' && data.type !== 'project-asset')) return false
            const row = rowAt(e.target instanceof Element ? e.target : null)
            if (data.type === 'project-asset' && (!row || data.project !== project)) {marker.remove(); return false}
            const lane = row && views.get(row.id) || domain
            marker.style.left = pct(insertion(project, e.clientX) / extent)
            if (marker.parentElement !== lane) lane.append(marker)
            return true
        },
        drop(e, data) {
            marker.remove()
            e.stopPropagation()
            const p = source()
            if (!p || p !== project) return
            const sec = insertion(p,e.clientX)
            if (data.type === 'file') {
                const row = rowAt(e.target instanceof Element ? e.target : null)
                options.drop(Array.from(data.files), insertion(p, e.clientX), row?.id)
            }
            if (data.type === 'project-asset' && data.project === p) {
                const row = rowAt(e.target instanceof Element ? e.target : null)
                attempt(() => {
                    if (!row || !placeAssetParts(p, data.parts ?? [data.id], row.track, pulse(p, sec)))
                        options.tell('请选择同类型且未冻结的轨道')
                })
            }
        }
    })
    const shortcut = (e: KeyboardEvent) => {
        if(cancelStroke && e.key==='Escape'){
            e.preventDefault();e.stopImmediatePropagation();cancelStroke();return
        }
        if ((gesture||ordering) && e.key === 'Escape') {e.stopPropagation(); e.preventDefault(); cancel();return}
        if(e.defaultPrevented || e.isComposing || gesture || ordering || gainDrag || popup.active ||
            !element.getClientRects().length || document.querySelector('dialog[open]:not(.fp-docked),.ft-simple .wb-menu:not([hidden])') || (e.target instanceof Element&&!!e.target.closest('.fp-docked')))return
        const target=e.target
        // Keep slip reachable after using the inspector or a mixer control.
        // Never intercept typing, piano input, or a modal's own shortcuts.
        const slipKey=(e.key.toLowerCase()==='t'||e.code==='KeyT')&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey
        if(audioTools.busy){
            if(e.key==='Escape'){
                e.preventDefault()
                e.stopImmediatePropagation()
                audioTools.cancel()
            }
            return
        }
        if(slipKey && target instanceof HTMLElement && !target.isContentEditable &&
            !target.closest('[role=textbox],textarea,[role=menu],[data-flowtu-menu],[role=dialog]') &&
            (target===document.body||element.contains(target)||target.closest('.fs-bar,.wb-rail,.fs-side,.fs-dock')) &&
            !target.closest('input:not([type=range]),select')){
            if(!e.repeat)attempt(()=>chooseTool(audioTools.mode==='slip'?'select':'slip'))
            e.preventDefault()
            e.stopImmediatePropagation()
            return
        }
        if(target instanceof HTMLElement && target.closest('.ft-grid-dialog,.ft-st-grid-point,.ft-st-tempo-point') && ['Backspace','Delete','Enter'].includes(e.key))return
        if(target instanceof HTMLElement && (target.isContentEditable ||
            target.closest('input,textarea,select,[role=textbox],[role=slider],[role=separator],[data-flowtu-menu],.fs-side,.fs-dock')))return
        const p=source(), key=e.key.toLowerCase()
        if(!p)return
        const invoke=(action:()=>void,repeat=false)=>{
            e.preventDefault();e.stopImmediatePropagation()
            if(!e.repeat || repeat)attempt(action)
        }
        // Read the working definitions: StudioShortcutManager applies the user's
        // bindings there. Transport, undo/redo, locators and save stay global.
        const panel = panelShortcuts.find(([id])=>GlobalShortcuts[id].shortcut.matches(e))
        if(panel)return invoke(()=>options.action?.(panel[1]))
        if(target instanceof Element && target!==document.body && !element.contains(target) && !target.closest('.fs-bar,.wb-rail'))return
        if(key==='enter'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!p.isRecording()&&
            !(target instanceof Element&&target.closest('button:focus-visible,.ft-agent,dialog,[role=menu]'))){
            return invoke(()=>{seekTimeline(p,0);element.scrollLeft=0;tick(0)})
        }
        if(!e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey){
            if(key==='p'&&!p.isRecording())return invoke(()=>chooseTool(tempoPen?'select':'tempoPen'))
            if(key==='escape'&&(tempoPen||audioTools.mode))return invoke(()=>chooseTool('select'))
            if(key==='3'&&keyProfile()==='video')return invoke(()=>chooseTool('trim'))
        }
        if(navigateWithProfile(e,p,nativeRange))return
        const matches=(id:keyof typeof RegionsShortcuts)=>RegionsShortcuts[id].shortcut.matches(e)
        if(matches('snapping-finer'))return invoke(()=>snapping.stepFiner(),true)
        if(matches('snapping-coarser'))return invoke(()=>snapping.stepCoarser(),true)
        if(matches('loop-selection'))return invoke(()=>loopTimelineSelection(p))
        const all=matches('select-all')
        if(all||matches('deselect-all'))return invoke(()=>{
            p.regionSelection.deselectAll()
            if(all)p.regionSelection.select(...rows.filter(r=>!p.audioUnitFreeze.isFrozen(r.unit)).flatMap(r=>r.clips.map(c=>c.region)))
            followSelectedClips(p)
            options.select({start:latest,end:latest})
        })
        const cmd=e.metaKey||e.ctrlKey, plain=!cmd&&!e.shiftKey&&!e.altKey
        const explicit=getExplicitTimelineSelection(p), range=getAudioRange(p)
        const selected=p.regionSelection.selected()
        const row=rows.find(r=>r.id===selection.trackId) ?? rows.find(r=>r.clips.some(c=>selected.includes(c.region)))
        const clip=row?.clips.find(c=>c.id===selection.clipId) ?? row?.clips.find(c=>selected.includes(c.region))
        if(plain&&key==='p'&&row?.track.type===TrackType.Notes)return invoke(()=>piano(p,row))
        const step=nudgeSeconds(e)
        if(step&&!audioTools.busy&&row&&clip&&clip.region instanceof AudioRegionBoxAdapter&&selected.length<=1&&
            (explicit?selection.clipId===clip.id:selected[0]===clip.region)&&!selection.placement&&
            (target===document.body||target===element||target instanceof Element&&target.closest('.ft-st-handle'))&&
            !punch&&!recording.active&&!p.isRecording()&&options.canEdit?.()!==false){
            const audio=clip.region
            return invoke(()=>{
                lastClick=undefined
                const slip=audioTools.mode==='slip'
                const before=slip?audio.waveformOffset.getValue():p.tempoMap.ppqnToSeconds(audio.position)
                const moved=nudgeAudioClip(p,audio,step,slip)
                if(slip){
                    audioTools.showStep(clip.id,(before-audio.waveformOffset.getValue())/clipToolState(p,audio).speed)
                    return
                }
                if(!moved)return
                audioTools.showStep(clip.id,p.tempoMap.ppqnToSeconds(audio.position)-before)
                selection={trackId:row.id,clipId:clip.id,start:p.tempoMap.ppqnToSeconds(moved.start),end:p.tempoMap.ppqnToSeconds(moved.end)}
                options.select(selection)
            },true)
        }
        if(plain && key==='escape' && (explicit||clip))return invoke(()=>adjustArea(0))
        if(plain && key==='n')return invoke(()=>{snapping.enabled=!snapping.enabled})
        const split=profileSplit(key,e) || (plain && key==='b' && keyProfile()==='flowtu' && explicit)
        const keymap:Partial<Record<string,Edit>>=cmd&&!e.shiftKey&&!e.altKey?{b:'split',d:'duplicate',c:'copy',v:'paste',x:'cut'}:{}
        const action=split?'split':matches('delete-selection')?'delete':keymap[key]
        if(action && (explicit || clip || action==='paste' || action==='split'))return invoke(()=>{
            if(explicit && !range && action!=='paste')throw new Error('Select a range on a track.')
            if(!row || (!clip && !range && action!=='paste'))throw new Error('Select a clip first.')
            command(p,row,clip,action)
        })
        const mode=toolForKey(key,e)
        if(mode)return invoke(()=>chooseTool(mode))
        if(!cmd && !e.altKey && ['+','=','-','0'].includes(key) && element.contains(document.activeElement))
            invoke(()=>zoom(key==='0'?0:key==='-'?1/1.5:1.5),true)
    }
    const panelShortcuts = [
        ['toggle-content-editor-panel','inspector'],['toggle-browser-panel','library'],['toggle-device-panel','fx'],
        ['workspace-screen-default','studio'],['workspace-screen-mixer','mix'],['workspace-screen-project','settings'],
        ['workspace-screen-piano','composer'],['toggle-metronome','metro'],['show-preferences','keyboard-settings']
    ] as const
    window.addEventListener('keydown', shortcut, true)
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    observer.observe(corner)
    refresh(selection)
    return {
        element, refresh, tick, zoom, adjustArea, editSelected, closeGrid:analysis.closeClip, beginGeneration:pulseLayer.begin, beginEffects:sfxLayer.begin, analysisAction:runAnalysis,cancelHarmony:analysis.cancelHarmony,
        setRecording(take:RecordingPreview|undefined,on:boolean,range?:{start:number,end:number}){
            if(on)analysis.cancelHarmony()
            punch=on?range:undefined
            element.classList.toggle('is-taking',on)
            punchGuide.hidden=!punch
            if(punch)position(punchGuide,punch.start,punch.end)
            recording.set(take)
        },setPicture,
        point(x:number,y:number){
            const row=rowAt(document.elementFromPoint(x,y))
            const lane=row&&views.get(row.id)
            if(!lane||!row)return
            const l=lane.getBoundingClientRect()
            if(x<l.left||x>l.right||!l.height)return
            return {time:secondsAt(x),trackId:row.id,y:(y-l.top)/l.height}
        },
        locate(trackId:string,time:number,y:number){
            const lane=views.get(trackId)
            if(!lane)return
            const l=lane.getBoundingClientRect(), r=element.getBoundingClientRect()
            const x=l.left+time*width/extent, top=l.top+y*l.height
            if(x<r.left+corner.offsetWidth||x>r.right||top<r.top+40||top>r.bottom)return
            return {x,y:top}
        },
        tint:(row:Row)=>tint(row,rows.indexOf(row)),
        reveal(id:string,time=selection.start){
            const lane=views.get(id)
            if(!lane)return
            const r=element.getBoundingClientRect(), l=lane.getBoundingClientRect()
            if(l.bottom>r.bottom-128 || l.top<r.top+52)element.scrollTop+=l.top-r.top-Math.max(54,(r.height-l.height-96)/2)
            const pos=time*width/extent
            if(pos<scrollX || pos>scrollX+available-30) element.scrollLeft=Math.max(0,pos-36)
        },
        dispose() {
            disposed = true
            if (gainDrag && project && source() === project) project.editing.mark()
            gainDrag = undefined
            cancel()
            window.removeEventListener('keydown', shortcut, true)
            audioTools.dispose()
            cancelStroke?.()
            toolsSubscription.terminate()
            unbindPinch()
            rangeSubscription.terminate()
            if(wheelFrame)cancelAnimationFrame(wheelFrame)
            element.onscroll=null
            snapSubscription.terminate()
            unwatchProfile()
            popup.close()
            element.oncontextmenu=null
            analysis.dispose()
            pulseLayer.clear();sfxLayer.clear()
            recording.set()
            drop.terminate()
            observer.disconnect()
            picture.dispose();updateOverview()
            projectLife.terminate()
            tracks.clear()
            element.replaceChildren()
            element.onpointerdown = element.onpointerup = element.onpointermove = element.onpointercancel = element.onlostpointercapture = element.onwheel = null
        }
    }
}
