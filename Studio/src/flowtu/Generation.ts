import {studioJson, studioRoutes} from './studio-api.ts'
import {rejectedStem,canRecoverStems,recoverStems,recoveryFee,recovered,incomplete} from './StemRecovery'
import type {StudioService} from '../service/StudioService'
import type {Project} from '@opendaw/studio-core'
import type {SimpleSelection} from './simple-types'
import {timelinePosition, seekTimeline} from './timeline-seek'
import {redrawGuide,sameArea,selectedTake,takeMedia} from './StudioRedraw'
import {captureScore,reviewRedraw} from './StudioScoreLock'
import {projectVersion} from './lyria-portable'
import {alignReference,detectReference} from './ReferenceAudio'
import {detectedMeter,initialScore,referenceGuide,usableGrid} from './ReferenceGrid'
import {scoreGuide} from './ScoreReview'
import {workbenchSong} from './WorkbenchSong'
import {draftField} from './canvas-draft'
import {readSongTags,songInfo,type SongInfo} from './SongInfo'
import {projectLink,type CalibratedParent} from './lyria-project'
import {originalRequest,originalTime,originalScore,alignSignedAudio} from './LyriaCalibration'
import {studioSources as sources,type MusicSource} from './StudioSource'
import {areaTime,areaDescription} from './StudioArea'
import {watchStudioTarget} from './StudioTarget'
import {readChordTrack} from './StudioChordTrack'
import {collabRevision} from './CollabProject'
import {compactReference,midiReference,selectedReference,redrawReference} from './WorkbenchAudio'
import {AudioRegionBoxAdapter,MetaData} from '@opendaw/studio-adapters'
import {WavFile} from '@opendaw/lib-dsp'
import {generatedSongKey} from './GeneratedSongKey'
import {layerLevel} from './layer-check'
import {keyName,songKeyId,pickupInfo,hasTempoLane} from './StudioConductor'
import {takeRegion} from './scoring-model'
import type {BeginGeneration} from './GenerationPulse'
import {canSeedReference,importMedia,importStemGroup,type FirstTempo,type RedrawPunch} from './media-import'
import {analyzeStudioHarmony} from './StudioHarmony'
import {scoreContext} from './StudioActions'
import {liteTracks} from './lite-track-edit'
import {murekaInput,murekaIssue,murekaMode,murekaParts,murekaWindow,requestMureka,type MurekaDraft} from './mureka-workbench'
import {continuationOffset} from './ContinuationOffset'
import {musicContext, musicHarmony, readMusicReference, requestMusic, trimMusic, previewPeaks,
    type GenerationKind, type MusicInput, type MusicStatus} from './generation-audio'
import {actions,lyriaAction,planPlacement,actualWindow,editHasTail,requestedParts,requestedSplitParts,requestedSeconds,requestsVocalPart,type HistoryMode} from './lyria-actions'
import {genIcon as icon, instruments, styles, paintStyle} from './generation-styles'
import {musicSlots,musicMenuRoute,modelLabel,confirmMusicSwitch,partActions,checkSeparation,hummingHint,lyriaHumTip as humHint,lyriaHumCost as humCost,type DirectCreation} from './studio-creation'
import {localStemHeaders,lyriaParts as parts,requestMurekaStems,stemPlan,stemPlacement,generatedOrigin,sameStemInput,
    type AudioOrigin,type StemInfo,type StemChoice,type VoiceCheck} from './music-separation'
import {adaptiveTask,musicRoute,smartTasks,specialTask,sourceTask,splitSongBrief,lyriaSongText,type Engine,type ModeChoice,type StudioAction} from './smart-music'
import {createHumSong,humDurationIssue} from './HumSong'
import {humTarget,originalHumMix} from './HumTarget'
import {lockHumSong} from './HumLockSession'
import {inspectMusicVoice} from './SmartVoice'
import {checkStemVocals} from './StemVocalCheck'
import {caption} from './workbench-copy'
import {displayNames} from './NightFerryLabels'
import './generation.css'

type Reference=MusicSource&{midi?:true,songInfo?:SongInfo}
type HumRepair=Awaited<ReturnType<typeof lockHumSong>>
type Options = {
    music?:()=> ModeChoice,needsMusicChoice?:()=>boolean,chooseMusic?:(id:ModeChoice)=>void,
    currentArea:()=>SimpleSelection,adjustArea:(bars:number)=>void,
    models:()=>void,begin: BeginGeneration, reveal:(id:string,time?:number)=>void,canEdit:()=>boolean,recording:()=>boolean,
    tell: (s: string) => void, close: () => void, key: () => string,
    drop: (files: File[], seconds: number, trackId?: string) => void
}
const maxTakes=12 // One complete Mureka V2 batch must fit in history.
const startCase = (kind: GenerationKind) => actions[kind][0]
type Take = {
    calibrated?:CalibratedParent,
    songInfo?:SongInfo,
    file: Blob, name: string, systemTitle?:string, peaks: number[], duration: number, cues?:number[],
    original?:Blob,firstTempo?:FirstTempo,audioOrigin?:AudioOrigin,layer?:boolean,mixed?:boolean,trimDb?:number,
    songKey?:string,part?:string,created?:number,version?:string,history?:HistoryMode,offset?:number,clipId?:string,placedLength?:number,placedOffset?:number,origin?:number,
    target: number, start: number, description: string, trim: boolean, batch?: number, below?:string, placed?:boolean
}
type Draft = MurekaDraft & {instrument: string, picked?:boolean, other: string, bars: number, style: number, custom: boolean, text: string, length: number}
const draft = (kind: GenerationKind): Draft => ({
    lyrics:'',instrumental:false,whole:kind==='arrange',instrument:kind==='add-part'?'Others':instruments[0], other: '', bars: kind === 'sample' ? 2 : 0, style: -1, text: '', custom: kind !== 'stem' && kind !== 'sample',
    length: kind === 'sample' ? 5 : kind === 'extend' ? 15 : kind==='song-gen'?0:30
})
const time = (s: number) => {
    const tenths = Math.round(s * 10)
    return Math.floor(tenths / 600) + ':' + ((tenths % 600)/10).toFixed(1).padStart(4,'0')
}
const extension = (file: Blob) => file.type.includes('wav') ? '.wav' : '.mp3'

export function createGeneration(service: StudioService, options: Options) {
    const element = document.createElement('section')
    element.className = 'ft-gen'
    element.innerHTML = `
      <div class="fg-header"><strong></strong>
        <button type="button" data-g="info" title="音乐工作台说明" aria-label="音乐工作台说明">${icon('info')}</button>
        <button type="button" data-g="history" title="本次会话的生成记录" aria-label="生成记录" hidden>${icon('history')}</button>
        <button type="button" data-g="close" title="关闭音乐工作台" aria-label="关闭音乐工作台">${icon('close')}</button>
      </div>
      <div class="fg-info" hidden>
        <b></b>
        <p>创作时会在本机分析工作区、前后乐句和其他声部，发送音乐特征。局部重绘还会把目标轨的器乐参考或原签名版本发给 Google。只有点击生成才会提交音频。</p>
        <p>签名原版随工程加密保存。续编前需要验证原版与账号权限。</p>
        <p>请只提交已获授权的音频。Mureka 分轨可含演唱，选区和 WAV 在本机转换为 M4A。分轨后可选器乐轨交给 Lyria 编辑。Lyria 不接受含人声、说话或哼唱的上传文件，已有签名版本可续编。文件超过 10 MB 会在本机缩小副本。长选区或缩小副本超过 109 秒时混为单声道参考。</p>
        <p>结果自动加入新轨，分轨、音色、节拍和时长可能有偏差。点下载保留原始文件。最近 ${maxTakes} 条结果仅本页可见。切换工程或离开 Studio 会清空试听记录。</p>
      </div>
      <div class="fg-body">
        <div class="fg-engine" role="group" aria-label="音乐模型">
          <button type="button" data-engine="flowtu" title="自动匹配创作服务">FlowTU 智能</button>
          <button type="button" data-engine="lyria">Lyria</button>
          <button type="button" data-engine="mureka">Mureka</button>
        </div>
        <div class="fg-engine fg-separator" role="group" aria-label="分轨服务" hidden>
          <button type="button" data-separator="auto">自动</button>
          <button type="button" data-separator="Lyria">Lyria</button>
          <button type="button" data-separator="Mureka">Mureka</button>
        </div>
        <div class="fg-quick" hidden>
          <button type="button" data-intent="hum">${icon('wave')}哼唱成歌</button>
          <button type="button" data-intent="backing">${icon('Keys')}配伴奏</button>
          <button type="button" data-intent="extend">${icon('add')}续写</button>
        </div>
        <div class="fg-edit">
          <select aria-label="音乐操作"></select>
          <select class="fg-subaction" aria-label="声部处理方式" hidden></select>
          <p></p>
        </div>
        <button type="button" data-g="hum" hidden>哼唱成歌</button>
        <button type="button" data-g="lock-melody" hidden aria-describedby="fg-lock-cost">${icon('Keys')}按 MIDI 修正主唱</button>
        <p id="fg-lock-cost">Lyria 最多 5 次，按次计费。仅采用复核通过的片段。</p>
        <div class="fg-song-scope" hidden><strong>自由创作</strong><span>从播放头开始</span></div>
        <div class="fg-linked" hidden>
          <div>${icon('wave')}<strong></strong><span></span><button type="button" data-g="free-song" title="取消选区" aria-label="取消选区" hidden>${icon('close')}</button></div>
          <p></p><div class="fg-flow" aria-label="选区前后和弦"></div><small></small>
        </div>
        <details class="fg-song" hidden></details>
        <div class="fg-reference">
            <b>参考音源</b>
            <p>纯器乐 · 不含人声 / 说话 / 哼唱 · WAV / MP3 · 3–307 秒 · 最大 128 MB</p>
            <div class="fg-source">
              <button type="button" data-g="browse">${icon('file')}本地文件</button>
              <button type="button" data-g="clip">${icon('wave')}使用已选片段</button>
            </div>
            <input type="file" accept=".wav,.mp3,audio/mpeg,audio/wav" hidden>
            <div class="fg-attached" hidden><span></span><button type="button" data-g="detach" aria-label="移除参考音频">${icon('close')}</button></div>
            <div class="fg-stem-provider" hidden>
              <small role="status"></small>
            </div>
          </div>
        <div class="fg-split" hidden>
          <header><b>需要的声部 · 可多选</b><button type="button" data-g="all-parts" hidden>全选</button></header>
          <div>${parts.map(name=>'<button type="button" data-part="'+name+'">'+icon(name)+name+'</button>').join('')}
            <button type="button" data-part="Vocals" hidden>${icon('wave')}人声</button>
            <button type="button" data-part="Piano" hidden>${icon('Keys')}Piano</button>
            <button type="button" data-part="Flute" hidden>${icon('Woodwinds')}Flute</button>
            <button type="button" data-part="FX" hidden>${icon('spark')}FX</button>
            <button type="button" data-part="Other" hidden>${icon('Others')}其他</button></div>
        </div>
        <div class="fg-destination" hidden>
          <label><input type="checkbox" class="fg-tail"><span>从选区末尾续写</span></label>
          <small></small>
        </div>
        <div class="fg-mtype" hidden>
          <button type="button" data-g="vocal">歌曲</button><button type="button" data-g="instrumental">纯音乐</button>
        </div>
        <div class="fg-instruments">${instruments.map(name =>
            '<button type="button" data-instr="'+name+'">'+icon(name)+name+'</button>').join('')}</div>
        <input class="fg-other" type="text" placeholder="Instrument · 例如，马林巴琴" maxlength="80" aria-label="其他乐器" hidden>
        <div class="fg-tabs">
          <button type="button" data-g="styles">风格</button>
          <button type="button" data-g="custom">自定义</button>
        </div>
        <div class="fg-list">${styles.map(([name,desc], i) =>
            '<button type="button" data-style="'+i+'"><span class="fg-art">'+
            (i ? '<canvas aria-hidden="true"></canvas>' : icon('spark'))+
            '</span><span><b>'+name+'</b><small>'+desc+'</small></span></button>').join('')}</div>
        <div class="fg-custom" hidden>
          <label>描述 / 歌词 <span></span></label>
          <textarea maxlength="12000" rows="5" aria-label="生成描述"></textarea>
          <div class="fg-suggestions"></div>
        </div>
        <button type="button" data-g="canvas-lyrics" hidden>填入原歌词</button>
        <div class="fg-verses" hidden>
          <label><span>歌词</span><small></small></label>
          <textarea aria-label="歌词" rows="4" maxlength="5000"></textarea>
          <p></p>
        </div>
        <label class="fg-whole" hidden><input type="checkbox"><span></span></label>
        <label class="fg-score-lock" hidden>
          <input type="checkbox" checked>
          <span>跟随和弦与节拍<small>通过后静音原选区，最多局部重试 2 次，按次计费</small></span>
        </label>
        <div class="fg-settings" hidden>
          <label class="fg-length"><span>Length</span><input type="number" min="0.1" max="300" step="0.1" aria-label="目标秒数"> s</label>
          <div class="fg-bars"><button type="button" data-bars="0" title="完整歌曲" hidden>自动</button>${[1,2,4,8].map(n=>'<button type="button" data-bars="'+n+'">'+n+' 小节</button>').join('')}</div>
          <label class="fg-selection"><input type="checkbox" checked disabled> 使用选区时长 <span></span></label>
          <label class="fg-relative" hidden><input type="checkbox"><span></span></label>
          <div class="fg-interval" hidden>
            <label>Start <input type="number" min="0" value="0" step="0.1" aria-label="参考起点秒数"> s</label>
            <label>End <input type="number" min=".1" value="3" step="0.1" aria-label="参考结束秒数"> s</label>
          </div>
        </div>
      </div>
      <div class="fg-results" hidden>
        <div class="fg-back"><button type="button" data-g="back">‹&nbsp; 返回</button><span>生成记录</span></div>
        <p class="fg-delivery" role="status" hidden></p>
        <div class="fg-takes"></div>
      </div>
      <div class="fg-bottom">
        <output role="status" hidden></output>
        <button type="button" data-g="detected" hidden>改选已检出的声部</button>
        <button type="button" data-g="settings">${icon('wave')}<span></span>${icon('up')}</button>
        <div class="fg-controls">
          <button type="button" data-g="hifi" aria-pressed="false" title="请求 WAV 音质"><i></i>HI-FI${icon('bolt')}</button>
          <div class="fg-submit"><button type="button" data-g="submit"></button></div>
        </div>
        <div class="fg-fee"></div><button type="button" data-g="models" hidden>查看 Lyria 权限</button>
      </div>`
    const get = <T extends HTMLElement = HTMLElement>(s: string) => element.querySelector<T>(s)!
    const all = (s: string) => element.querySelectorAll<HTMLButtonElement>(s)
    const btn = (s: string) => get<HTMLButtonElement>('[data-g="'+s+'"]')
    const text = get<HTMLTextAreaElement>('.fg-custom textarea'), output = get('output')
    const picker = get<HTMLInputElement>('input[type=file]'), length = get<HTMLInputElement>('.fg-length input')
    const other = get<HTMLInputElement>('.fg-other')
    const [from,to] = element.querySelectorAll<HTMLInputElement>('.fg-interval input')
    const operation=get<HTMLSelectElement>('.fg-edit select')
    const words=get<HTMLTextAreaElement>('.fg-verses textarea')
    const whole=get<HTMLInputElement>('.fg-whole input')
    const tail=get<HTMLInputElement>('.fg-tail')
    let pictureChoice:ModeChoice|undefined
    const requestedChoice=():ModeChoice=>{
        if(pictureChoice)return pictureChoice
        const id=options.music?.()
        return id==='mureka'||id==='flowtu'?id:'lyria'
    }
    let choice=requestedChoice()
    let engine:Engine=choice==='mureka'?'mureka':'lyria'
    let intent:StudioAction='song-gen'
    const smart=()=>choice==='flowtu'
    const lyriaHum=()=>choice==='lyria'&&intent==='hum'
    const adaptive=()=>smart()&&adaptiveTask(intent)
    const backing=()=>intent==='backing'&&engine==='mureka'
    const usesMureka=()=>engine==='mureka'&&mode!=='separate'
    const lyriaLyrics=()=>intent==='lyrics'&&!usesMureka()
    const adding=()=>!usesMureka()&&(mode==='stem'||mode==='add-part')
    const singleStem=()=>adding()||!usesMureka()&&['isolate','remove','swap'].includes(mode)
    const actionLabel=(linked=false)=>(smart()||backing()||lyriaHum()||lyriaLyrics())&&specialTask(intent)?smartTasks[intent][0]:
        usesMureka()?murekaMode(mode)?.[1]??startCase(mode):lyriaAction(mode,linked)[0]
    const hasLyrics=()=>lyriaLyrics()||lyriaHum()||!d.instrumental&&(mode==='song-gen'||usesMureka()&&(mode!=='stem'||d.instrument==='Vocals'))
    const needsWords=()=>usesMureka()&&['arrange','extend'].includes(mode)&&!d.lyrics.trim()
    const allowPrompt=()=>!usesMureka()||mode!=='replace'&&!(mode==='inspire'&&d.instrumental)&&
        !(['arrange','extend','inspire'].includes(mode)&&d.lyrics.trim())
    const subAction=get<HTMLSelectElement>('.fg-subaction')
    const syncModes=()=>{
        operation.replaceChildren(...musicSlots.map(([slot,title])=>{
            const route=musicMenuRoute(slot,choice)
            const text=choice==='mureka'&&slot==='extend'?'续写 · 仅尾部':
                choice==='mureka'&&slot==='add-part'?'添加声部 · 独立轨':title
            const suffix=route?.switchTo?' · 切换到 '+modelLabel(route.switchTo):route?.alias?' · 使用 '+route.alias:''
            const item=new Option(text+suffix,route&&!suffix?route.action:'go-'+slot)
            item.dataset.slot=slot
            item.disabled=!route
            return item
        }))
    }
    function syncSubAction(hasSource:boolean){
        const sub=partActions(intent,choice)
        const key=sub.map(([id])=>id).join(',')+String(hasSource)
        subAction.hidden=!sub.length
        if(subAction.dataset.group!==key){
            subAction.dataset.group=key
            subAction.replaceChildren(...sub.map(([id,title])=>new Option(
                id==='stem'&&!hasSource?'生成单声部 · 1 次':title,id)))
        }
        subAction.value=intent
        subAction.disabled=operation.disabled
        operation.value=sub[0]?.[0]??intent
    }
    syncModes()
    const relative=get<HTMLInputElement>('.fg-relative input')
    const scoreLock=get<HTMLInputElement>('.fg-score-lock input')
    const settings = get('.fg-settings'), body = get('.fg-body'), results = get('.fg-results')
    // Draw style previews only when their rows approach the visible list.
    const thumbnails=new IntersectionObserver(entries=>{
        for(const entry of entries)if(entry.isIntersecting){
            const canvas=entry.target as HTMLCanvasElement
            thumbnails.unobserve(canvas)
            paintStyle(canvas,Number(canvas.closest<HTMLElement>('[data-style]')?.dataset.style))
        }
    },{root:body,rootMargin:'90px 0px'})
    element.querySelectorAll('.fg-art canvas').forEach(canvas=>thumbnails.observe(canvas))
    let mode: GenerationKind = 'song-gen', d = draft(mode), selection: SimpleSelection = {start: 0, end: 0}
    const drafts = new Map<string,Draft>()
    const fillLyrics=btn('canvas-lyrics')
    let canvasSong:SongInfo|undefined
    const fields=new WeakMap<Draft,{prompt:ReturnType<typeof draftField>,words:ReturnType<typeof draftField>}>()
    function songFields(form:Draft){
        let entry=fields.get(form)
        if(!entry){
            entry={prompt:draftField(),words:draftField()}
            fields.set(form,entry)
        }
        return entry
    }
    function syncSongDraft(){
        if(pictureChoice||intent!=='song-gen'||mode!=='song-gen'||active||importing)return
        const field=songFields(d)
        const prompt=field.prompt.sync(d.text,canvasSong?.prompt,text.maxLength)
        const lyrics=field.words.sync(d.lyrics,canvasSong?.lyrics,words.maxLength)
        if(d.text!==prompt)text.value=d.text=prompt
        if(d.lyrics!==lyrics)words.value=d.lyrics=lyrics
    }
    const draftId=()=>(pictureChoice?'video/':'')+choice+'/'+intent
    const backingPrompt='跟随选中人声的节奏和调性，只生成伴奏，给主唱留出空间。'
    const remixPrompt='保留原曲旋律，重新设计配器与律动。'
    function newDraft():Draft{
        const form=draft(mode)
        if(usesMureka())form.custom=true
        if(backing())form.instrument='Instrumental'
        if(smart()&&intent==='remix')form.whole=true
        return form
    }
    let statusError = ''
    let status: MusicStatus | undefined, connected = false, expanded = false, hifi = false
    let project: Project | undefined, active: AbortController | undefined, statusCheck: AbortController | undefined
    let reference: Reference | undefined, reading = false, importing = false, disposed = false
    let readId = 0, serial = 0
    const takes: Take[] = []
    const chosen = new Set<string>(['Drums'])
    let detached=false,preference:StemChoice='auto'
    let displayedSplit:{source:Reference,provider:string}|undefined
    let detected:string[]=[]
    let batchId = 0
    const editing = () => !['stem','sample','song-gen'].includes(mode)
    const hasPreset = () => !usesMureka()&&(mode==='stem'||mode==='sample')
    const variableLength=(source=useSource())=>!usesMureka()&&(!editing()||mode==='inspire')&&!(adding()&&source)
    // Bind both the detector and the actual request to the same rendered bytes.
    // A selection move or project edit invalidates them, even within one clip.
    type Inspection={area:SimpleSelection,controller:AbortController,watch:{terminate():void},revision:number,
        task?:Promise<void>,file?:File,voice?:VoiceCheck,error?:string}
    let inspection:Inspection|undefined,checkTimer:number|undefined
    function invalidate(){
        clearTimeout(checkTimer)
        checkTimer=undefined
        inspection?.watch.terminate()
        inspection?.controller.abort()
        inspection=undefined
    }
    function timelineSource(split:boolean,provider=preference):Reference|undefined{
        if(!project)return
        if(inspection&&(inspection.revision!==collabRevision(project)||!sameArea(inspection.area,selection)))invalidate()
        const source:Reference|undefined=sources.selected(project,selection,split&&provider!=='Mureka')??
            (!split&&(adaptive()||!usesMureka())?midiReference(project,selection):undefined)
        if(!source||source.version||!inspection)return source
        return {...source,file:inspection.file,voice:inspection.voice,blocked:inspection.error}
    }
    async function inspect(source:Reference,signal?:AbortSignal){
        if(source.version||!source.range||!project)return
        if(inspection)return inspection.task
        const p=project,area={...source.range},controller=new AbortController()
        const taskSignal=signal?AbortSignal.any([signal,controller.signal]):controller.signal
        const current:Inspection=inspection={area,controller,revision:collabRevision(p),watch:p.editing.subscribe(invalidate)}
        current.task=(async()=>{
            try{
                const file=await selectedReference(service,area,true,taskSignal)
                taskSignal.throwIfAborted()
                const buffer=await service.audioContext.decodeAudioData(await file.arrayBuffer())
                taskSignal.throwIfAborted()
                const voice=await (source.midi?checkStemVocals:inspectMusicVoice)(buffer,taskSignal).catch(()=>'unknown' as const)
                taskSignal.throwIfAborted()
                current.file=file
                current.voice=voice
            }catch(error){
                if(taskSignal.aborted){if(inspection===current)invalidate();return}
                current.error=errorText(error)
            }finally{if(inspection===current&&!disposed)update()}
        })()
        return current.task
    }
    const splitSource=()=>detached?undefined:timelineSource(true)
    const hasAudioArea=()=>selection.end>selection.start&&!!(selection.trackId||selection.clipId)&&!selection.placement
    // The selector owns the intent. Only the resolved engine can change during
    // local analysis. A dropped file never supersedes an active audio selection.
    function smartSource():Reference|undefined{
        if(!smart()||!sourceTask(intent))return
        if(intent==='lyrics')return project&&hasAudioArea()?sources.find(project,selection):undefined
        if(intent==='arrange'&&reference?.version&&!reference.range)return reference
        if(!hasAudioArea()||!project)return reference
        if(adaptiveTask(intent)){
            const branch=sources.selected(project,selection,true)
            if(branch?.version)return branch
        }
        return timelineSource(false)??(reference?.range?undefined:reference)
    }
    function useSource():Reference|undefined{
        if(lyriaHum()){
            // Do not substitute the full signed parent, a cached preview or another track.
            if(project&&hasAudioArea())return sources.selected(project,selection,false)
            return reference?.file&&!reference.range?reference:undefined
        }
        if(smart()&&sourceTask(intent)&&intent!=='lyrics')return smartSource()
        if(mode==='song-gen')return
        // The creator explicitly clicked a take's "edit full version" button.
        // A subsequent timeline selection clears this override in refresh().
        if((mode==='edit'||mode==='arrange')&&!usesMureka()&&reference?.version&&!reference.range)return reference
        if(lyriaLyrics())return project&&hasAudioArea()?sources.find(project,selection):undefined
        if(mode==='separate')return reference??splitSource()
        if(singleStem()){
            if(project&&hasAudioArea()){
                // Never let a stale file or a previous take override a newly selected phrase.
                const signed=sources.selected(project,selection,true)
                if(signed?.version)return signed
                const selected=timelineSource(false)
                if(selected)return selected
                // A selected but unusable clip must not silently become a text-only request.
                const lane=liteTracks(project).find(r=>selection.trackId?r.id===selection.trackId:r.clips.some(c=>c.id===selection.clipId))
                const overlaps=lane?.clips.filter(c=>c.start<selection.end&&c.end>selection.start)
                if(!lane||selection.clipId||overlaps?.length)
                    return {name:lane?.label??'',duration:0,range:{...selection},blocked:'当前选区没有可用的音频。'}
                return
            }
            return reference?.range?undefined:reference
        }
        if(mode==='replace'&&project&&hasAudioArea())return sources.find(project,selection,usesMureka())
        if(hasAudioArea()&&!usesMureka()&&project&&['extend','inspire','edit','arrange'].includes(mode)){
            const signed=sources.selected(project,selection,true)
            if(signed?.version)return signed
            if(mode==='arrange'&&signed?.audioOrigin==='lyria-voice')return signed
            if(!signed&&mode!=='extend'&&mode!=='inspire'){
                const selected=timelineSource(false)
                if(selected?.midi)return selected
            }
        }
        if(hasAudioArea()&&(mode==='extend'||mode==='inspire'||usesMureka())){
            return timelineSource(false)
        }
        return reference
    }
    const useRelative=(source?:Reference)=>mode==='extend'?!!source?.range&&tail.checked:
        mode==='replace'&&selection.end<=selection.start&&!source?.window&&relative.checked&&source?.position!==undefined
    function continuationLength(p:Project,start:number){
        if(!d.bars)return d.length
        const tick=Math.round(p.tempoMap.secondsToPPQN(start))
        let at=tick
        for(let n=0;n<d.bars;n++)at+=p.timelineBoxAdapter.signatureTrack.barLengthAt(at)
        return p.tempoMap.intervalToSeconds(tick,at)
    }
    const separationFor=(source?:Reference)=>stemPlan(status,source,preference)
    const currentRoute=(choice=preference)=>stemPlan(status,timelineSource(true,choice),choice)
    // Menu reads can finish out of order. Only a submitted bottom-bar action
    // can apply its explicit provider to the shared generation controller.
    const getSeparationOptions=async(choice:StemChoice='auto')=>{
        if(statusError)throw Error(statusError)
        const source=timelineSource(true,choice)
        if(source)await inspect(source)
        const current=timelineSource(true,choice)
        const plan=stemPlan(status,current,choice)
        const blocked=!current?'请先选中有音频的片段。':current.blocked??plan.blocked
        return {...plan,choice,blocked,providers:plan.provider==='External'?undefined:
            {Lyria:!!status?.configured,Mureka:!!status?.separation?.configured&&status.separation.provider==='Mureka'}}
    }
    const historyMode=(source?:Reference):HistoryMode=>mode==='separate'&&separationFor(source).provider!=='Lyria'?'off':
        source?.history??'signed'
    const capable = (feature:string) => usesMureka()?
        feature==='hifi'||!!status?.mureka?.capabilities?.includes(murekaMode(mode)?.[0]??''):!!status?.capabilities?.includes(feature)
    const message = (s = '') => {output.textContent = s; output.hidden = !s}
    const delivery=get('.fg-delivery')
    function deliveryNote(text=''){
        delivery.textContent=text
        delivery.hidden=!text
        if(text&&results.hidden)message(text)
    }
    const standaloneSong=()=>mode==='song-gen'&&selection.end<=selection.start
    const chooseContext = () => project && musicContext(project, selection, d.length, !standaloneSong(), d.bars)
    const canAttach = () => usesMureka()?true:mode === 'separate' ? !!(status?.configured||status?.separation?.configured) : capable('arrange') && status?.model === 'lyria-4'

    const songPanel=workbenchSong(get<HTMLDetailsElement>('.fg-song'),service,{
        canEdit:()=>options.canEdit(),
        apply(value){
            if(!options.canEdit()||active||importing||reading)return
            if(value.length>text.maxLength){message('提示词超过当前输入上限。');return}
            d.custom=true
            d.text=value
            layout()
            text.focus()
            text.select()
        },
        rewrite(value){
            if(!options.canEdit()||active||importing||reading)return
            if(value.length>3000){message('歌词超出长度限制，请缩短后再试。');return}
            open(choice==='mureka'?'replace':'lyrics')
            if(value)words.value=d.lyrics=value
            update()
            words.focus()
            words.select()
        }
    })
    function showProgression(p:Project,area:SimpleSelection){
        const flow=get('.fg-flow')
        const start=Math.round(p.tempoMap.secondsToPPQN(area.start)),end=Math.round(p.tempoMap.secondsToPPQN(area.end))
        const points=readChordTrack(p).map((c,i,all)=>({...c,
            until:Math.min(c.end??all[i+1]?.at??c.at+p.timelineBoxAdapter.signatureTrack.barLengthAt(c.at),all[i+1]?.at??Infinity)}))
        const left=points.findLast(c=>c.until<=start&&start-c.until<=p.timelineBoxAdapter.signatureTrack.barLengthAt(start))
        const right=points.find(c=>c.at>=end&&c.at-end<=p.timelineBoxAdapter.signatureTrack.barLengthAt(end))
        const middle=points.filter(c=>c.at<end&&c.until>start)
        const visible=middle.length>4?[...middle.slice(0,2),{name:'…'},middle.at(-1)!]:middle
        const notes=[left,...visible,right].flatMap(c=>c?[{name:c.name,active:c!==left&&c!==right}]:[])
        const key=JSON.stringify(notes)
        if(flow.dataset.chords===key)return
        flow.dataset.chords=key
        flow.replaceChildren()
        for(const note of notes){
            const item=document.createElement('i')
            item.textContent=note.name
            if(note.active)item.dataset.active='true'
            if(flow.childElementCount)flow.append('›')
            flow.append(item)
        }
    }
    function update() {
        // Never reassign a request in flight. No retries or second provider
        // after submission. The chooser is also stable during async insertion.
        const plan=smart()&&!active&&!importing?musicRoute(intent,choice,smartSource(),status):undefined
        if(plan&&(plan.mode!==mode||plan.engine!==engine)){
            engine=plan.engine
            mode=plan.mode
            d.custom=true
            layout()
            return
        }
        syncSongDraft()
        const probing=!!plan?.inspect
        if(probing&&!inspection&&checkTimer===undefined&&element.getClientRects().length&&!body.hidden){
            checkTimer=window.setTimeout(()=>{
                checkTimer=undefined
                if(!adaptive()||active||disposed||!element.getClientRects().length)return
                const source=smartSource()
                if(source?.range&&musicRoute(intent,choice,source,status).inspect)void inspect(source)
            },180)
        }
        const context = chooseContext()
        const loading = !!active
        const reference=useSource()
        const referenceName=reference?.range?.trackId&&!reference.file?
            displayNames(project)(reference.range.trackId,reference.name):reference?.name??''
        const split = mode === 'separate'
        const route=separationFor(reference)
        displayedSplit=split&&reference&&!loading?{source:reference,provider:route.provider}:undefined
        const external=split&&route.provider!=='Lyria'
        const mureka=split&&route.provider==='Mureka'
        operation.disabled=loading||importing||reading
        syncSubAction(!!reference||hasAudioArea())
        const mk=usesMureka()
        const busy=loading||importing||reading
        const attached=reference&&!reference.range&&(reference.file||reference.version)?
            {info:reference.songInfo,file:reference.file,version:reference.version}:undefined
        const partial=intent==='lyrics'||mode==='replace'&&mk||intent==='extend'
        fillLyrics.hidden=!partial||!!attached||!canvasSong?.lyrics||!!pictureChoice||(!hasLyrics()&&intent!=='extend')
        fillLyrics.disabled=busy||!options.canEdit()
        fillLyrics.textContent=caption(hasLyrics()?'填入原歌词':'把原歌词填入续写描述')
        songPanel.refresh(project,selection,attached,busy,!lyriaLyrics()&&allowPrompt()&&!['separate','isolate','remove'].includes(mode))
        for(const slot of all('[data-engine]')){
            slot.setAttribute('aria-pressed',String(slot.dataset.engine===choice))
            slot.disabled=busy
        }
        for(const item of [whole,words,tail,text,other,length,from,to])item.disabled=busy
        for(const item of all('[data-instr],[data-style],[data-bars],[data-g=instrumental],[data-g=vocal]'))item.disabled=busy
        const extension=mode==='extend'
        get('.fg-quick').hidden=!smart()||intent!=='song-gen'
        for(const button of all('[data-intent]'))button.disabled=busy
        btn('hum').hidden=lyriaHum()||smart()||mk||split||!['extend','arrange'].includes(mode)||!!reference?.version
        btn('hum').disabled=busy
        const lock=btn('lock-melody')
        lock.hidden=body.hidden||choice!=='lyria'||split||!project||!selection.clipId||!humTarget(project,selection)
        lock.disabled=busy||!options.canEdit()||!status?.configured||!capable('isolate')
        get('.fg-engine').hidden=split
        const follow=extension&&useRelative(reference)
        get('.fg-destination').hidden=!extension||!reference?.range
        get('.fg-destination small').textContent=extension&&reference?.range?
            (follow?'新轨起点':'放回选区')+' · '+areaTime(follow?selection.end:selection.start):''
        get('.fg-whole').hidden=!lyriaHum()&&(!mk||selection.end<=selection.start||!['arrange','song-gen','edit','inspire'].includes(mode))
        get('.fg-verses').hidden=!hasLyrics()
        get('.fg-verses label span').textContent=mode==='replace'?'替换歌词':'歌词'
        get('.fg-verses label small').textContent=words.value.length+' / '+words.maxLength
        get('.fg-verses p').textContent=needsWords()?'留空将先生成歌词，再生成音乐，分别计费。':''
        get('.fg-verses p').hidden=!needsWords()
        if(mk||lyriaLyrics())get('.fg-custom').hidden=lyriaLyrics()||!allowPrompt()
        get('.fg-custom label span').textContent=text.value.length+' / '+text.maxLength
        get('.fg-score-lock').hidden=mk||lyriaLyrics()||mode!=='replace'
        scoreLock.disabled=loading||importing
        const local=reference?.window
        const summarySource=!!local||!!reference?.midi||!!reference?.range&&(lyriaHum()||extension||mk||mode==='inspire'||adaptive()||adding())
        const linked=!!context&&selection.end>selection.start&&(!!reference?.midi||!['isolate','remove','separate'].includes(mode))
        get('.fg-linked').hidden=!linked
        const standalone=standaloneSong()
        const fullSong=standalone&&(mk||!d.length&&!d.bars)
        get('.fg-song-scope').hidden=!standalone
        get('.fg-song-scope strong').textContent=fullSong?'完整歌曲':'自由创作'
        btn('free-song').hidden=mode!=='song-gen'||!linked
        btn('free-song').disabled=busy
        // Keep the selector compact. Also expose the help on keyboard focus.
        const contextual=singleStem()
        get('.fg-edit p').hidden=contextual||mode==='song-gen'||!!local&&!mk
        const hasLayerSource=contextual?!!reference:!!(project&&hasAudioArea()?timelineSource(false):reference)
        if(!mk)for(const item of operation.options){
            if(item.disabled||item.value==='add-part'||item.value==='separate'||item.value==='extend'||item.value==='replace')continue
            if(!Object.hasOwn(actions,item.value))continue
            const [label,hint]=lyriaAction(item.value as GenerationKind,hasLayerSource)
            const translated=caption(label)
            if(item.text!==translated)item.text=translated
            item.title=caption(item.value==='song-gen'&&selection.end<=selection.start?'从播放头开始创作完整歌曲，或框选时间范围。':hint)
        }
        for(const el of [operation,btn('submit')]){
            if(contextual&&!(loading&&el===btn('submit'))){
                const [label,hint]=lyriaAction(mode,!!reference)
                el.dataset.studioTipTitle=label
                el.dataset.studioTip=hint
                el.setAttribute('aria-description',caption(hint))
            }else{
                delete el.dataset.studioTipTitle
                delete el.dataset.studioTip
                el.removeAttribute('aria-description')
            }
        }
        if(linked){
            const at=project!.tempoMap.secondsToPPQN(selection.start)
            const meter=project!.timelineBoxAdapter.signatureTrack.signatureAt(Math.max(at,pickupInfo(project!).first)).join('/')
            get('.fg-linked strong').toggleAttribute('data-linked-label',!summarySource)
            const midi=reference?.midi||local&&project&&midiReference(project,selection)
            get('.fg-linked strong').textContent=summarySource?(midi?'MIDI → WAV · ':'')+referenceName:'已关联工程'
            showProgression(project!,selection)
            get('.fg-linked span').textContent=areaTime(selection.start)+' – '+areaTime(selection.end)
            get('.fg-linked p').textContent=[context.bpm+' BPM',meter,options.key(),context.tracks.length?context.tracks.length+' 条参考轨':''].filter(Boolean).join(' · ')
            get('.fg-linked small').hidden=contextual&&!reference?.blocked
            get('.fg-linked small').textContent=reference?.blocked||(lyriaLyrics()&&reference?.version?'只改选区内的歌词，前后乐句作为参考。':lyriaHum()?'只上传钢琴旋律，哼唱留在本机。':mk?
                (local?'只改选区内的歌词，前后乐句作为参考。':reference?.range?'仅上传选中轨道的音频':'仅发送文字'):
                (extension||adaptive()||adding())&&reference?.range?(reference.version?'已关联原始版本':'仅上传选中轨道的音频'):local?
                (reference?.version?'已关联原始版本':'已关联同轨前后句')+'和其他声部，仅将选区放入新轨':
                '自动分析前后乐句、和弦走向和其他声部')
        }
        get('.fg-relative').hidden=selection.end>selection.start||!!local||reference?.position===undefined||mode!=='replace'
        get('.fg-relative span').textContent=mode==='extend'?'从原片尾续接，取消则放在选区起点':'对齐原片重绘位置，取消则放在选区起点'
        const provider = mk?{provider:'Mureka',model:extension?'mureka-8':status?.mureka?.model,configured:status?.mureka?.configured}:
            external ? status?.separation : status
        if(split){
            const name=route.provider==='External'?'外部分轨':'音频分轨'
            get('.fg-header strong').textContent=name
            element.ariaLabel=name
            get('.fg-edit p').textContent=mureka?'支持含人声的歌曲。一次分轨，选中的声部会对齐到新轨。':actions.separate[1]
            get('[data-part="Brass"]').title=mureka?'铜管与木管合为一轨':'铜管'
        }
        element.setAttribute('aria-busy',String(loading))
        for (const control of all('[data-part]')) {
            control.hidden=!route.parts.includes(control.dataset.part!)
            if(split&&status&&control.hidden&&!loading)chosen.delete(control.dataset.part!)
            control.setAttribute('aria-pressed',String(chosen.has(control.dataset.part!)))
            control.disabled = loading||importing
        }
        btn('all-parts').hidden=!mureka
        btn('all-parts').disabled=loading||importing
        btn('all-parts').textContent=chosen.size===route.parts.length?'清空':'全选'
        btn('detected').hidden=!mureka||loading||!detected.length
        get('.fg-separator').hidden=!split||route.provider==='External'
        get('.fg-stem-provider').hidden=!split||route.provider==='External'
        const checking=!!(split&&reference?.range&&!reference.version&&!reference.blocked&&!reference.file)
        if(split){
            for(const slot of all('[data-separator]')){
                const id=slot.dataset.separator
                slot.disabled=busy||id==='Lyria'&&!status?.configured||id==='Mureka'&&(!status?.separation?.configured||status.separation.provider!=='Mureka')
                slot.setAttribute('aria-pressed',String(preference===id))
            }
            get('.fg-stem-provider small').textContent=reference?.blocked??(checking?'正在本机预判人声…':route.blocked??
                (reference?.stemClock?'Lyria · 从签名原版分轨，按校准后的选区对齐。':route.reason))
            if(checking&&!inspection&&!loading&&!disposed&&checkTimer===undefined&&element.getClientRects().length){
                checkTimer=window.setTimeout(()=>{
                    checkTimer=undefined
                    if(mode!=='separate'||!element.getClientRects().length)return
                    const current=useSource()
                    if(current?.range)void inspect(current)
                },240)
            }
        }
        const hasRange = selection.end > selection.start
        const needReference = (editing()||backing()) && !reference
        const issue=probing?'正在本机预判人声…':reference?.blocked?reference.blocked:
            lyriaHum()?humDurationIssue(reference?.duration):
            lyriaLyrics()&&(!reference?.version||!reference.window)?'请框选可续编的 Lyria 原版。外部歌曲可切换到 Mureka 局部改词。':
            !mk&&!split&&!reference?.version&&reference?.audioOrigin==='lyria-voice'?
            '请选中完整原曲或打开生成记录，使用签名版本续编人声。':
            backing()&&!reference?'请先在轨道上框选音频，或在生成设置中选择参考音源。':
            mk?murekaIssue(mode,mode==='replace'&&reference?.window?reference.window.length:reference?.duration):
            (extension||adaptive())&&reference&&!reference.version&&(!reference.midi&&reference.duration<2.999||reference.duration>307.08)?
            '参考音频时长需在 3 至 307 秒内。':''
        const messageReady=backing()||intent==='remix'?true:mode==='replace'?!!d.lyrics.trim():mode==='stem'||mode==='edit'?!!d.text.trim():
            mode==='song-gen'?!!d.text.trim()||!d.instrumental&&!!d.lyrics.trim():true
        const ready = lyriaHum()?true:mk||lyriaLyrics()||mode==='song-gen'?messageReady:mode==='arrange'&&!!reference?.version?true:mode==='stem'&&d.instrument==='Vocals'&&!!reference?true:
            mode==='add-part'?d.instrument!=='Others'||!!d.other.trim()||!!d.text.trim():
            editing() ? !(['arrange','replace','swap','inspire','edit'].includes(mode) && !d.text.trim())
            : d.custom ? !!d.text.trim() : d.style >= 0
        const needInstrument = !get('.fg-instruments').hidden && d.instrument === 'Others' && !d.other.trim() && mode!=='add-part'
        btn('history').hidden = loading || !takes.length || !results.hidden
        btn('hifi').hidden=mureka
        btn('hifi').disabled = !capable('hifi') || loading
        btn('hifi').setAttribute('aria-pressed', String(hifi && capable('hifi')))
        btn('submit').disabled = !loading && (!!issue||!ready || (mk&&d.text.length>1024&&allowPrompt()) || (split && (!chosen.size||checking||route.blocked!==undefined||!route.configured)) || needReference || !provider?.configured || !capable(mode)
            || !project || !!reference?.blocked || reading || importing || needInstrument || !!(external&&reference?.version) || (!!reference && !canAttach()))
        btn('submit').textContent = loading ? '取消' : split ? reading?'正在读取音频…':mureka&&chosen.size===route.parts.length?'分离全部声部':'分离 '+chosen.size+' 轨' : actionLabel(!!reference)
        get('.fg-submit').classList.toggle('fg-cancel', loading)
        const variable=variableLength(reference)
        get('.fg-selection').hidden = mk||follow||(!variable && mode!=='extend') || !hasRange
        get('.fg-selection span').textContent = (selection.end - selection.start).toFixed(1) + ' s'
        get('.fg-length').hidden = mk||!variable && mode !== 'extend'
        get('.fg-length span').textContent = mode === 'extend' ? '追加时长' : '生成时长'
        const extraLength=follow&&project?+continuationLength(project,selection.end).toFixed(3):undefined
        length.disabled = busy||hasRange&&!follow
        length.placeholder=standalone?caption('自动'):''
        if (document.activeElement !== length) length.value = fullSong?'':String(extraLength??(context&&(length.disabled||d.bars)?+context.duration.toFixed(3):d.length))
        get('.fg-bars').hidden = !variable&&(mk||!follow)
        const currentBars=hasRange&&!follow&&project?areaDescription(project,selection).bars:d.bars
        for (const bar of all('[data-bars]')) {
            const reset=bar.dataset.bars==='0'
            if(reset)bar.hidden=!standalone
            bar.setAttribute('aria-pressed',String(reset?fullSong:currentBars===Number(bar.dataset.bars)))
        }
        get('.fg-interval').hidden = lyriaLyrics()||mode !== 'replace'||!!local
        btn('settings').hidden = !variable && (mk||mode!=='extend') && (mode!=='replace'||!!local)
        settings.hidden = !expanded || btn('settings').hidden
        const delta = context?.tracks.length ?? 0
        const detail=standalone?(fullSong?'完整歌曲':context?.duration.toFixed(1)+' s'):
            extraLength!==undefined?'追加时长 · '+extraLength+' s':reading?'正在准备音源…':reference?reference.duration.toFixed(1)+' s':
            editing()?'参考音源':delta?delta+' 条参考轨':(context?.bpm??'—')+' BPM'
        btn('settings').querySelector('span')!.textContent = (settings.hidden?'生成设置':'收起设置')+' · '+detail
        btn('settings').title = standalone?detail:[context?.tracks.map(t=>caption(t)).join('、'), context?.bpm+' BPM', project && options.key(), context?.duration.toFixed(1)+' s'].filter(Boolean).join(' · ')
        btn('settings').setAttribute('aria-expanded', String(!settings.hidden))
        const linkedSelection=(lyriaHum()||mode==='inspire'||extension||adaptive()||contextual||mk&&mode!=='song-gen')&&hasAudioArea()&&!!reference?.range
        get('.fg-source').hidden = linkedSelection||!!reference&&!(split&&reference.range)
        btn('clip').hidden=!!(split&&reference?.range)
        picker.accept=lyriaHum()||mk||adaptive()||split&&status?.separation?.provider==='Mureka'?'.wav,.mp3,.m4a,audio/mpeg,audio/mp4,audio/wav':'.wav,.mp3,audio/mpeg,audio/wav'
        get('.fg-reference p').textContent = linkedSelection?(reference?'仅使用当前选区音频 · '+areaTime(selection.start)+' – '+areaTime(selection.end):'当前选区没有可用的音频。'):
            split&&reference?.range?'选区 '+areaTime(reference.range.start)+' – '+areaTime(reference.range.end)+
                (!reference.version&&reference.duration<3?' · 补静音后裁回选区':''):
            reference?.version?'续编完整版本 · '+reference.duration.toFixed(1)+' 秒':
            lyriaHum()?'MP3 / M4A / WAV · 3–60 秒 · 最大 128 MB':
            mureka||mk||adaptive()?(reference?.file?'完整文件 · '+reference.duration.toFixed(2)+' 秒':
                mk&&['arrange','inspire','edit'].includes(mode)?'MP3 / M4A / WAV · 最大 128 MB':'MP3 / M4A / WAV · 3–307 秒 · 最大 128 MB'):
            split && status?.separation?.instrumentalOnly===false ? 'WAV / MP3 · 3–307 秒 · 最大 128 MB' : '纯器乐 · 不含人声 / 说话 / 哼唱 · WAV / MP3 · 3–307 秒 · 最大 128 MB'
        get('.fg-reference').hidden = lyriaLyrics()||summarySource || mode==='song-gen' || (!mk && !editing() && (!canAttach() || !expanded && !reference))
        btn('clip').disabled = reading || !hasRange || !selection.trackId || loading || !canAttach()
        btn('clip').title = lyriaHum()||split||mk||adaptive()?'使用时间线上的选区或完整片段':
            selection.trackId ? '将本轨道上 3 至 307 秒的选区导出为纯器乐 WAV 参考' : '先在时间线上选择一个器乐片段'
        btn('detach').hidden=linkedSelection
        btn('detach').disabled = loading
        btn('browse').disabled = reading || loading || !canAttach()
        get('.fg-attached').hidden = !reference
        get('.fg-attached span').textContent = referenceName
        get('.fg-info b').textContent = provider ? provider.provider+' · '+provider.model : 'Music generation'
        const legacy=!mk&&status?.provider==='Lyria'&&!status.projectOriginals&&!external
        const temporary='旧服务只能临时保存签名。请在新版 Studio 中生成。'
        get('.fg-info p:nth-of-type(2)').textContent=legacy?temporary:'签名原版随工程加密保存。续编前需要验证原版与账号权限。'
        const serviceText = provider?.provider || 'Lyria'
        btn('models').hidden=loading||!connected||!!provider?.configured||external
        btn('models').textContent=mk?'查看 Mureka 权限':'查看 Lyria 权限'
        get('.fg-fee').hidden=!legacy&&contextual&&!loading&&connected&&!!provider?.configured&&capable(mode)&&!issue&&!needReference
        get('.fg-fee').textContent = loading ? '取消会停止后续请求，已提交的请求可能计费' : !connected ? '正在检查生成服务…' :
            statusError?statusError:probing?'正在本机预判人声…':mk&&d.text.length>1024&&allowPrompt()?'请将创作描述缩短至 1024 字以内。':
            !provider?.configured&&!external?'当前账号未开通该音乐服务':
            !provider?.configured || !capable(mode) ? serviceText+' 暂不可用 · 重新打开面板可重试' :
            issue?issue:legacy?temporary:standalone?serviceText+' · 仅发送文字 · 按次计费':
            lyriaHum()?humCost:needsWords()?'Mureka · 上传选区或文件，可能产生费用':mk?(reference?'上传至 Mureka · 按次计费':'Mureka · 仅发送文字与音乐参数 · 可能产生费用'):
            local&&!reference?.version?'提交时仅上传目标轨器乐参考及音乐特征至 Google · 按次计费':
            external&&reference?.version?'外部分轨服务无法使用 Lyria 续编版本。请另选文件。':
            reference?.version?'基于完整版本续编 · '+(split?chosen.size:mode==='stem'?2:1)+' 次请求，按次计费':
            mureka?(reading?'正在准备音源…':!reference?'打开本地文件，或在轨道上选择音频':!chosen.size?'请至少选择一个声部':
                '本机缓存优先 · 新任务发送至 '+status?.separation?.recipient+'，按首计费'):
            split ? (reference ? '将上传至 '+(external?status?.separation?.recipient:serviceText) : '请先选择纯器乐音频')+' · '+chosen.size+' 次请求，按次计费' :
            reference ? '生成时将上传此参考音频至 Google · 可能产生费用' :
            serviceText+' · '+(editing() ? '请先选择参考音频' : '仅发送文字与音乐参数 · 可能产生费用')
        if(!loading&&!issue&&reference&&canRecoverStems(status?.separation)&&
            (split&&route.provider==='Lyria'||mode==='isolate'&&!mk)){
            const fee=get('.fg-fee')
            fee.hidden=false
            fee.textContent+=' · '+caption(recoveryFee)
        }
    }
    function layout() {
        const mk=usesMureka()
        const name = '音乐工作台'
        get('.fg-mtype').hidden=mode!=='song-gen'&&!(mk&&mode==='inspire')
        btn('vocal').setAttribute('aria-pressed',String(!d.instrumental))
        btn('instrumental').setAttribute('aria-pressed',String(d.instrumental))
        text.maxLength=lyriaHum()?5000:mk?1024:12000
        words.value=d.lyrics
        words.maxLength=['extend','replace'].includes(mode)?3000:5000
        words.placeholder=mode==='replace'?'输入替换歌词…':mode==='extend'?'输入接下来要唱的歌词…':'可粘贴分段歌词…'
        whole.checked=d.whole
        get('.fg-whole span').textContent=lyriaHum()?'将短旋律扩展为完整歌曲':'从选区起点放入完整歌曲'
        get('.fg-custom label').firstChild!.textContent=lyriaHum()||mode==='song-gen'?'创作描述':mk?(mode==='extend'||mode==='arrange'?'歌词主题':'创作描述'):'描述 / 歌词 '
        get('.fg-suggestions').hidden=mk
        get('.fg-info p').textContent=mode==='song-gen'?'从播放头开始创作完整歌曲，或框选时间范围。':
            lyriaHum()?'只上传钢琴旋律，哼唱留在本机。':mk?'选区音频只在提交时发送至 Mureka。哼唱成歌使用旋律，尾部续写从参考结尾开始。':
            '创作时会在本机分析工作区、前后乐句和其他声部，发送音乐特征。局部重绘还会把目标轨的器乐参考或原签名版本发给 Google。只有点击生成才会提交音频。'
        get('.fg-info p:nth-of-type(2)').hidden=mk
        const grid=get('.fg-instruments')
        if(grid.dataset.engine!==engine){
            grid.dataset.engine=engine
            grid.innerHTML=(engine==='mureka'?murekaParts:instruments).map(part=>{
                const glyph=part==='FX'?'spark':part==='Instrumental'?'wave':part as Parameters<typeof icon>[0]
                return '<button type="button" data-instr="'+part+'">'+icon(glyph as Parameters<typeof icon>[0])+part+'</button>'
            }).join('')
        }
        get('.fg-header strong').textContent = name
        element.ariaLabel = name
        get('.fg-split').hidden = mode !== 'separate'
        get('.fg-edit p').textContent = lyriaHum()?humHint:(smart()||backing()||lyriaLyrics())&&specialTask(intent)?smartTasks[intent][1]:mk?murekaMode(mode)![2]:actions[mode][1]
        get('.fg-instruments').hidden = backing()||!['stem','add-part','sample','isolate','remove','swap'].includes(mode)
        other.hidden = get('.fg-instruments').hidden || d.instrument !== 'Others'
        other.value = d.other
        get('.fg-tabs').hidden = !hasPreset()
        get('.fg-list').hidden = d.custom
        get('.fg-custom').hidden = !d.custom || ['separate','isolate','remove'].includes(mode)
        text.value = d.text
        text.placeholder = mode==='arrange'&&!usesMureka()&&!lyriaHum()&&useSource()?.version?'保留人声和旋律，重新编配伴奏。可补充风格…':lyriaHum()?'描述风格和歌词主题，留空自动创作…':adding()&&d.instrument==='Vocals'?'描述唱法，或粘贴歌词…':backing()?backingPrompt:intent==='remix'?remixPrompt:mk&&(mode==='arrange'||mode==='extend')?'描述歌词主题，或直接在下方填写歌词…':mode === 'swap' ? '例如，把电贝斯换成原声低音提琴，保留原来的律动。' :
            mode === 'replace' ? '描述选定区间应如何变化…' : mode === 'sample' ? '例如，两小节复古放克鼓循环，干净的起音…' :
            mode === 'stem' ? '描述演奏方式、音色、节奏或情绪…' : mode==='song-gen'?'描述风格、段落或歌词…':'描述新的配器、风格和音乐走向…'
        for (const el of all('[data-instr]')) el.setAttribute('aria-pressed',String(d.instrument === el.dataset.instr))
        for (const el of all('[data-style]')) el.setAttribute('aria-pressed',String(d.style === Number(el.dataset.style)))
        btn('styles').setAttribute('aria-pressed',String(!d.custom))
        btn('custom').setAttribute('aria-pressed',String(d.custom))
        if (d.custom) body.append(settings)
        else get('.fg-bottom').prepend(settings)
        update()
    }

    async function check() {
        statusCheck?.abort()
        const request = statusCheck = new AbortController()
        const timeout = window.setTimeout(() => request.abort('timeout'), 8000)
        try {
            const data = await studioJson<MusicStatus>(studioRoutes['music/status'],{signal:request.signal,headers:localStemHeaders})
            if (!request.signal.aborted) {
                status = data
                statusError = ''
            }
        } catch (error) {
            if (!request.signal.aborted) {
                status = undefined
                statusError = error instanceof Error ? error.message : '无法查询平台音乐权限。'
            }
        }
        clearTimeout(timeout)
        if (request.signal.reason === 'timeout') {status = undefined; statusError = '查询平台音乐权限超时。'}
        if (!disposed && statusCheck === request) {connected = true; update()}
    }

    function clearReference() {
        readId++
        reading = false
        reference = undefined
        detached=false
        detected=[]
        relative.checked=false
        tail.checked=true
        picker.value = ''
    }
    function attachVersion(take:Take,range?:SimpleSelection) {
        clearReference()
        reference={name:take.name,songInfo:take.songInfo,stemClock:take.calibrated?.stemClock,version:take.version,history:take.history,duration:take.duration,
            position:range?.start??take.origin??take.start,range,audioOrigin:take.audioOrigin,part:take.part}
        const offset=range?take.placedOffset??0:0
        from.value=String(Math.round(offset*100)/100)
        to.value=String(Math.floor(Math.min(take.duration,offset+(range?take.placedLength??take.duration:take.duration))*100)/100)
        update()
    }
    function expireVersion(version:string){
        sources.expire(version)
        if(reference?.version===version)clearReference()
        for(const take of takes)if(take.version===version)take.version=undefined
    }
    async function attach(file?: File) {
        if (reading || active || !project) return
        if(!file&&(mode==='separate'||mode==='inspire'||mode==='extend'||singleStem()||lyriaHum()||usesMureka())){
            clearReference()
            message(useSource()?'':'请先选中有音频的片段。')
            update()
            return
        }
        const signed=!file&&sources.selected(project,selection,true)?.version
        if(!file&&['edit','arrange'].includes(mode)&&!usesMureka()&&(signed||midiReference(project,selection))){
            clearReference()
            update()
            return
        }
        const version=signed&&selection.clipId&&takes.find(t=>t.version===signed&&t.clipId===selection.clipId&&
            Math.abs((t.placedLength??t.duration)-(selection.end-selection.start))<.02)
        if(version){
            attachVersion(version,{...selection})
            return
        }
        if(!file&&mode!=='separate'&&sources.find(project,selection)?.part==='Vocals'){
            message('Lyria 只接受纯器乐参考。人声编辑需要带签名的 Lyria 原版。')
            return
        }
        // A failed file replacement must not leave the previous recording armed.
        if(file)clearReference()
        const current = ++readId
        const range = {...selection}
        detected=[]
        if(file&&mode==='separate'){reference=undefined;detached=true;preference='auto'}
        message()
        reading = true
        update()
        try {
            const input = file ?? await selectedReference(service, range)
            if (current !== readId) return
            if (input.size > 128*1024*1024) throw new Error('参考文件超过 128 MB，请缩短片段或使用 MP3。')
            const allowM4a=lyriaHum()||usesMureka()||adaptive()||mode==='separate'&&status?.separation?.provider==='Mureka'
            if (!/\.(mp3|wav)$/i.test(input.name)&&!(allowM4a&&/\.m4a$/i.test(input.name)))
                throw new Error(allowM4a?'请使用 MP3 / M4A / WAV 文件。':'请使用纯器乐 MP3 / WAV 文件。')
            const buffer = await service.audioContext.decodeAudioData(await input.arrayBuffer())
            if (current !== readId) return
            if(lyriaHum()&&humDurationIssue(buffer.duration))throw Error(humDurationIssue(buffer.duration))
            if (buffer.duration < 2.999 || buffer.duration > 307.08) throw new Error('参考音频时长需在 3 至 307 秒内。')
            const tags=file?await readSongTags(file):undefined
            const local=await compactReference(input,buffer,adaptive()&&/\.m4a$/i.test(input.name))
            let voice:VoiceCheck|undefined
            if(adaptive()||singleStem()||!usesMureka()&&(mode==='separate'||mode==='inspire'||mode==='extend')){
                message('正在本机预判人声…')
                voice=await (adaptive()?inspectMusicVoice(buffer):checkStemVocals(buffer)).catch(()=>'unknown' as const)
            }
            if (current !== readId) return
            message()
            reference = {file: local,voice,songInfo:tags, name:local.name, duration:buffer.duration, position:file ? undefined : range.start,range:file ? undefined : range}
            from.value = '0'
            to.value = String(Math.floor(buffer.duration*10)/10)
            if(mode==='extend')d.length=requestedSeconds(d.text,mode,buffer.duration)??d.length
        } catch (e) {
            if (current === readId) message(e instanceof DOMException ? '无法读取参考音频。请重新选择。' : errorText(e))
        } finally {
            if (current === readId) {reading = false; picker.value = ''; update()}
        }
    }
    const spaceError=(e:unknown)=>/QuotaExceeded|no space (?:left|available)|out of (?:disk )?space|insufficient (?:disk )?space|exceeded the quota|storage quota|存储空间不足/i.test(String(e))
    function errorText(e: unknown) {
        if(spaceError(e))return '浏览器存储空间不足，请腾出空间并先查生成记录，勿重复提交。'
        return e instanceof Error ? e.message : String(e)
    }
    function downloadTake(take:Take){
        const link=document.createElement('a')
        const file=take.original??take.file
        link.href=URL.createObjectURL(file)
        link.download=take.name+extension(file)
        link.click()
        window.setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    }
    let recovery:HTMLElement|undefined
    function recoverStorage(items:Take[],p:Project,reviewMuted=false){
        if(p!==project||disposed||!items.length)return
        recovery?.remove()
        const note=recovery=document.createElement('section')
        note.className='fg-storage'
        note.setAttribute('role','alert')
        note.innerHTML='<strong>音频已生成，浏览器空间不足</strong><p>结果暂存在本页。请先下载，腾出磁盘空间后重新加入。请勿刷新、清除站点数据或再次创建。</p>'
        const files=document.createElement('select')
        files.ariaLabel='待下载音频'
        files.hidden=items.length===1
        for(const take of items)files.add(new Option(take.name))
        const button=(text:string,run:()=>void)=>{
            const b=document.createElement('button')
            b.type='button';b.textContent=text;b.onclick=run
            note.append(b)
            return b
        }
        note.append(files)
        button('下载原始音频',()=>downloadTake(items[files.selectedIndex]??items[0]))
        const retry=button('重新加入轨道',async()=>{
            if(active||importing||!options.canEdit()||recording())return options.tell('请在可编辑且无进行中任务时重试。')
            if(p!==project||items.some(t=>!takes.includes(t)))return options.tell('生成记录已变化，请先下载音频。')
            const pending=items.filter(t=>!t.placed)
            if(!pending.length){note.remove();return options.tell('这些结果已加入轨道。')}
            retry.disabled=true
            try{
                // Re-import retained blobs only. Never replay a paid request or overwrite a new selection.
                const valid=()=>!disposed&&project===p&&items.every(t=>takes.includes(t))&&options.canEdit()&&!recording()
                if(pending.length===1)await insert(pending[0],false,false,undefined,valid,undefined,undefined,undefined,reviewMuted)
                else await insertGroup(pending,[],valid)
                if(items.every(t=>t.placed)){
                    note.remove()
                    if(recovery===note)recovery=undefined
                    if(reviewMuted)options.tell('已在新轨恢复结果，默认静音，原轨未修改。')
                }
            }finally{retry.disabled=false}
        })
        button('关闭',()=>{note.remove();if(recovery===note)recovery=undefined})
        element.closest('.ft-simple')?.querySelector('.fs-main')?.append(note)
    }
    function markPending(area:SimpleSelection,label:string,signal:AbortSignal,below=false) {
        if(area.end<=area.start)return ()=>{}
        const done=options.begin(area,label,below)
        signal.addEventListener('abort',done,{once:true})
        return ()=>{signal.removeEventListener('abort',done);done()}
    }
    const recording=()=>options.recording()||service.engine.isRecording.getValue()||service.engine.isCountingIn.getValue()
    // Keep the submission guard strict for paid requests and edits of the original.
    // A finished, independent take can be added at its frozen time while the
    // musician works elsewhere. Never adopt it in another project or during a take.
    function newTrackTarget(p:Project,controller:AbortController,direct?:DirectCreation){
        const submitted={...selection}
        const current=()=>!disposed&&!controller.signal.aborted&&!direct?.signal.aborted&&project===p&&
            service.hasProfile&&service.project===p&&options.canEdit()
        const valid=()=>current()&&!recording()
        // A new song must not silently turn into the next request's selection.
        const standalone=!!direct?.pictureSpan||standaloneSong()
        const moved=()=>!sameArea(submitted,options.currentArea())
        return {valid,moved,preserveSelection:()=>standalone||moved(),async ready(){
            if(current()&&recording()){
                message(caption('录音结束后将自动加入新轨。'))
                while(current()&&recording())await new Promise(resolve=>setTimeout(resolve,200))
            }
            if(!valid())throw Error('工程已切换或不可编辑。')
        }}
    }
    const protect=(p:Project,signal:AbortSignal,direct?:DirectCreation)=>watchStudioTarget(p,selection,options.currentArea,
        ()=>!disposed&&!signal.aborted&&project===p&&service.hasProfile&&service.project===p&&options.canEdit()&&
            !recording()&&(!direct||direct.current()))
    async function recover(source:Reference,failed:string[],done:string[],check:()=>void,signal:AbortSignal,direct?:DirectCreation){
        const owner=project
        return recoverStems(status?.separation,failed,done,async()=>{
            // Timeline sources are already on the local clock. Render just the
            // requested interval, even if the signed original is much longer.
            if(source.range)return readMusicReference(await selectedReference(service,source.range,true,signal),true)
            if(source.file)return readMusicReference(source.file,true)
            const take=source.version&&takes.find(item=>item.version===source.version)
            if(!take)throw Error('当前选区没有可用的音频。')
            const file=new File([take.file],'Source'+extension(take.file),{type:take.file.type})
            return readMusicReference(file.size<=10485760?file:
                await compactReference(file,await service.audioContext.decodeAudioData(await file.arrayBuffer()),true),true)
        },()=>{check();if(!options.canEdit())throw Error('已切换为只读。')},signal,
            text=>{message(caption(text));direct?.progress?.(caption(text))},undefined,()=>{
                // The paid request was anchored before sending. Moving the
                // selection while it runs must not discard the completed WAV.
                if(disposed||!owner||owner!==project||!service.hasProfile||service.project!==owner||!options.canEdit())
                    throw Error('工程已切换或不可编辑。')
            })
    }
    async function separate(source:Reference,context:NonNullable<ReturnType<typeof chooseContext>>,direct?:DirectCreation) {
        const queue=[...chosen], batch=++batchId
        const route=separationFor(source), mureka=route.provider==='Mureka'
        if(!displayedSplit||displayedSplit.provider!==route.provider||!sameStemInput(displayedSplit.source,source)){
            message('已选择的音频发生变化，请重新确认。')
            update()
            return false
        }
        if(source.duration<.05||source.range&&source.range.end-source.range.start<.05){
            message('请选择至少 0.05 秒的音频。')
            return false
        }
        const {dest,target,offset}=stemPlacement(!source.range&&selection.end>selection.start?{...source,range:selection}:source,context.start)
        const below=source.range?.trackId??selection.trackId
        const history=historyMode(source)
        const useHifi=hifi && capable('hifi')
        const controller=active=new AbortController()
        const guard=protect(project!,controller.signal,direct)
        const targetTrack=newTrackTarget(project!,controller,direct)
        const finish=markPending({...selection,clipId:undefined,start:dest,end:dest+target},'正在分轨',controller.signal)
        stop()
        update()
        let completed=0,clock:number|undefined,info:StemInfo|undefined,attempted=false
        const missing:string[]=[],rejected:string[]=[],filled:string[]=[],successful:string[]=[]
        const deliver=async(problem='')=>{
            attempted=true
            clearInterval(clock)
            await targetTrack.ready()
            const group=takes.filter(t=>t.batch===batch&&!t.placed).sort((a,b)=>queue.indexOf(a.part!)-queue.indexOf(b.part!))
            const unresolved=queue.filter(part=>!successful.includes(part)&&!missing.includes(part))
            const refusal=[filled.length?caption(recovered)+' · '+filled.map(p=>caption(p)).join(' / '):'',
                unresolved.length?caption(incomplete)+' · '+unresolved.map(p=>caption(p)).join(' / '):'',problem].filter(Boolean).join(' · ')
            if(!group.length)throw Error(refusal||'未检测到所选声部，未导入。')
            if(reference===source)clearReference()
            detected=[]
            message()
            const placed=await insertGroup(group,missing,targetTrack.valid,undefined,controller)
            if(placed){
                if(!targetTrack.moved()&&!unresolved.length)for(const instrument of queue)chosen.add(instrument)
                const note=(info?.cached?'已复用本机结果':filled.length?filled.length===completed?'Mureka':'Lyria + Mureka':route.provider)+' · 已对齐加入 '+group.length+' 轨'
                deliveryNote(note+(missing.length?'。未检出 '+missing.join('、')+'。':'。可一次撤销。')+(refusal?' '+refusal:''))
                if(refusal)options.tell(refusal)
            }else{
                if(output.hidden)message('分轨未加入工程，请从生成记录添加。')
                deliveryNote(output.textContent!)
            }
            return placed
        }
        detected=[]
        deliveryNote()
        try {
            checkSeparation(route,queue,route.provider)
            const range=source.range
            if(route.blocked)throw Error(route.blocked)
            const input=source.file
            if(!source.version&&(!input||!source.voice))throw Error('已选择的音频发生变化，请重新确认。')
            // Keep direct M4A for Mureka. An explicit switch to Lyria needs PCM.
            const prepared=input&&!mureka&&/\.m4a$/i.test(input.name)?
                await compactReference(input,await service.audioContext.decodeAudioData(await input.arrayBuffer()),true):input
            const audio=prepared?await readMusicReference(prepared,mureka):undefined
            controller.signal.throwIfAborted()
            const assertSource=()=>{
                guard.check()
                if(range&&(!sameArea(selection,range)||direct&&!direct.current()))throw Error('选区已变更，未提交。请核对后重试。')
                const current=range?timelineSource(true):reference
                if(!sameStemInput(source,current)||separationFor(current).provider!==route.provider)
                    throw Error('已选择的音频发生变化，请重新确认。')
            }
            let files:Map<string,Blob>|undefined
            if(mureka){
                assertSource()
                if(!audio||source.version)throw Error('Mureka 分轨需要音频文件或本地选区。')
                if(!options.canEdit())throw Error('已切换为只读。')
                const start=performance.now()
                let phase='正在提交 Mureka 分轨'
                const tick=()=>{if(active===controller)message(phase+' · '+Math.floor((performance.now()-start)/1000)+' 秒')}
                tick()
                clock=window.setInterval(tick,1000)
                files=await requestMurekaStems(audio,queue,AbortSignal.any([controller.signal,AbortSignal.timeout(1800000)]),undefined,result=>{
                    clearInterval(clock)
                    if(active!==controller)return
                    info=result
                    detected=result.available.filter(name=>route.parts.includes(name))
                    message((result.cached?'已复用本机结果':'已收到分轨结果')+' · 正在读取 WAV…')
                },label=>{phase=label;tick()})
            }
            const accept=async(instrument:string,raw:{file:Blob,version?:string},signal:AbortSignal,fallback=false)=>{
                signal.throwIfAborted()
                const aligned=!fallback&&source.stemClock?await alignSignedAudio(service,raw.file,raw.version,source.stemClock,signal):undefined
                const {version}=raw,file=aligned?.file??raw.file
                const buffer=aligned?.buffer??await service.audioContext.decodeAudioData(await file.arrayBuffer())
                signal.throwIfAborted()
                const audioOrigin:AudioOrigin|undefined=mureka||fallback?(instrument==='Vocals'?'mureka-voice':'mureka-instrument'):
                    route.provider==='Lyria'?(instrument==='Vocals'?'lyria-voice':'lyria-instrument'):undefined
                takes.unshift({file,version,calibrated:aligned?.calibrated,original:aligned?raw.file:undefined,history:fallback?'off':history,audioOrigin,part:instrument,created:Date.now(),name:caption(instrument)+' · '+(++serial),systemTitle:instrument+' · '+serial,batch,below,duration:buffer.duration,start:dest,
                    ...actualWindow({begin:dest,end:dest+target,target,offset:fallback?0:offset},buffer.duration),origin:fallback?dest:source.position,peaks:previewPeaks(buffer),
                    description:(fallback?'Mureka':route.provider)+' · '+time(dest)+' · '+source.name})
                if(takes.length>maxTakes)takes.pop()
                successful.push(instrument)
                completed++
                direct?.separated?.(instrument)
                if(!mureka)chosen.delete(instrument)
            }
            let problem=''
            for (const instrument of queue) {
                controller.signal.throwIfAborted()
                if(!options.canEdit())throw Error('已切换为只读。')
                if(!files)assertSource()
                if(files&&!files.has(instrument)){missing.push(instrument);continue}
                message((mureka?'正在读取 ':'正在分离 ')+instrument+' · '+(completed+rejected.length+1)+' / '+(files?.size??queue.length))
                const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(300000)])
                let raw:{file:Blob,version?:string}
                try{
                    raw=files?{file:files.get(instrument)!}:
                        await requestMusic({...context,kind:'separate',instrument,reference:audio,parent:source.version,history,
                            hifi:useHifi,key:'',style:'',prompt:''},signal,route.provider,project)
                }catch(error){
                    if(route.provider!=='Lyria'||!rejectedStem(error)){
                        // A later unavailable part cannot invalidate a previous
                        // confirmed refusal. Never resubmit the uncertain part.
                        if(!rejected.length||controller.signal.aborted)throw error
                        if(error instanceof Error&&'status' in error&&error.status===410)throw error
                        problem=errorText(error)
                        break
                    }
                    rejected.push(instrument)
                    continue
                }
                await accept(instrument,raw,signal)
            }
            if(rejected.length){
                try{
                    const rescue=await recover(source,rejected,successful,assertSource,controller.signal,direct)
                    for(const [part,file] of rescue){
                        await accept(part,{file},controller.signal,true)
                        filled.push(part)
                    }
                }catch(error){
                    controller.signal.throwIfAborted()
                    guard.check()
                    problem=[problem,errorText(error)].filter(Boolean).join(' · ')
                }
            }
            return await deliver(problem)
        } catch (error) {
            if(active===controller){
                const detail=error instanceof DOMException ? (error.name==='TimeoutError'?'请求超时，请先检查用量。':'返回的音频无法解码。') : errorText(error)
                const stale=source.version&&error instanceof Error&&'status' in error&&error.status===410
                if(stale&&source.version)expireVersion(source.version)
                // A later timeout or bad audio must not strand the usable members
                // of a batch in history. One attempt only, including failed imports.
                if(completed&&!attempted&&!controller.signal.aborted){
                    try{return await deliver(detail)}
                    catch(failure){if(active===controller)message(errorText(failure));return false}
                }
                const note=(stale?'签名已失效，请重新确认分轨服务。':detail)+(completed?' 已保留 '+completed+' 条结果，请打开生成记录。':'')
                message(note)
                if(!element.getClientRects().length)options.tell(note)
            }
            return false
        } finally {
            guard.terminate()
            clearInterval(clock)
            finish()
            if(active===controller){active=undefined;update()}
            if(!disposed&&requestedChoice()!==choice)musicChanged()
        }
    }
    async function generateMureka(source:Reference|undefined,context:NonNullable<ReturnType<typeof chooseContext>>,direct?:DirectCreation){
        const p=project!,area={...selection,...direct?.pictureSpan},task=mode,form={...d}
        if(backing()){
            if(!source)throw Error('当前选区没有可用的音频。')
            form.instrument='Instrumental'
            form.text=form.text.trim()||caption(backingPrompt)
        }
        if(intent==='remix')form.text=form.text.trim()||caption(remixPrompt)
        if((task==='song-gen'||smart()&&(intent==='hum'||intent==='extend'))&&!form.lyrics.trim())
            Object.assign(form,splitSongBrief(form.text))
        const standalone=!direct?.pictureSpan&&standaloneSong()
        const append=useRelative(source),title=direct?.pictureTitle??actionLabel(),quality=hifi
        if(area.end<=area.start)area.start=area.end=context.start
        const start=append?area.end:area.start
        const duration=standalone?0:task==='extend'?continuationLength(p,start):context.duration
        const region=task==='replace'?{start:source?.window?.offset??from.valueAsNumber,
            end:source?.window?source.window.offset+source.window.length:to.valueAsNumber}:undefined
        if(region&&(!source||!(region.start>=0&&region.end<=source.duration+.01&&region.end-region.start>=2.999))){
            message('Mureka 局部歌词编辑至少需要 3 秒选区。')
            return false
        }
        if(source?.version||source?.range&&!sameArea(source.range,area))throw Error('音源已变化，请重新选择。')
        const controller=active=new AbortController(),signal=controller.signal
        const timer=window.setTimeout(()=>controller.abort('timeout'),920000)
        const guard=protect(p,signal,direct)
        const targetTrack=newTrackTarget(p,controller,direct)
        const finish=markPending({...area,start,end:start+duration},title,signal)
        stop()
        deliveryNote()
        const report=(phase:string)=>{message(phase);direct?.progress?.(phase)}
        if(!standalone)report('正在准备音源…')
        update()
        try{
            // Original recordings are rendered from the chosen lane. Never use a
            // cached Lyria parent, a previous draft or an unselected neighbour.
            const audio=source?.window?await redrawReference(service,source.window,signal):
                source?.file??(source?.range?await selectedReference(service,source.range,false,signal):undefined)
            if(source&&!audio)throw Error('当前选区没有可用的音频。')
            const ref=audio?await readMusicReference(audio,true):undefined
            const guide=standalone?'':[context.bpm+' BPM',options.key(),musicHarmony(p,area.start,context.duration),...context.tracks.slice(0,8)].filter(Boolean).join(' · ')
            const payload=murekaInput(task,form,ref,quality,guide,region)
            if(!payload.prompt&&!payload.lyrics&&(payload.kind==='melody'||payload.kind==='extend')){
                payload.prompt=caption(payload.kind==='melody'?'为这段原创哼唱写一首完整的中文歌曲，包含主歌和副歌。':
                    '为歌曲续写一段中文歌词，包含主歌和副歌。')
            }
            guard.check()
            signal.throwIfAborted()
            message('正在生成 '+title+'…')
            direct?.progress?.('正在生成音乐')
            let modelLyrics:string|undefined
            const file=await requestMureka(payload,signal,localStemHeaders,report,value=>{modelLyrics=value})
            signal.throwIfAborted()
            const buffer=await service.audioContext.decodeAudioData(await file.arrayBuffer())
            signal.throwIfAborted()
            const fullSong=['song-gen','arrange','inspire','edit'].includes(task)
            if(fullSong)report('正在识别成曲调号…')
            const songKey=fullSong?await generatedSongKey(buffer,context.bpm,signal).catch(()=>''):''
            signal.throwIfAborted()
            const part=task==='stem'?form.instrument:undefined
            let sourceDuration=source?.duration??0
            if(task==='extend'&&audio){
                const prefix=await service.audioContext.decodeAudioData(await audio.arrayBuffer())
                sourceDuration=continuationOffset(prefix,buffer,sourceDuration)
                signal.throwIfAborted()
            }
            const name=['Mureka',caption(title),part&&caption(part),++serial].filter(Boolean).join(' · ')
            const take:Take={name,systemTitle:['Mureka',title,part,serial].filter(Boolean).join(' · '),part,songKey,
                songInfo:{origin:'studio',prompt:form.text,lyrics:payload.lyrics,modelLyrics},
                description:[form.text,songKey,!standalone&&context.bpm+' BPM'].filter(Boolean).join(' · '),file,history:'off',
                duration:buffer.duration,target:buffer.duration,peaks:previewPeaks(buffer),start,below:area.trackId,
                origin:source?.window?.position??source?.position??area.start,trim:false,
                audioOrigin:form.instrumental||part&&part!=='Vocals'?'mureka-instrument':'mureka-voice'}
            takes.unshift(take)
            if(takes.length>maxTakes)takes.pop()
            Object.assign(take,murekaWindow(task,buffer.duration,area,{whole:form.whole,tail:append||area.start===area.end,
                sourceDuration,editStart:region?.start,editDuration:region?region.end-region.start:undefined}))
            await targetTrack.ready()
            message()
            await insert(take,false,false,undefined,targetTrack.valid,undefined,controller,targetTrack.preserveSelection)
            if(take.placed&&task==='extend')deliveryNote('新轨起点 · '+areaTime(take.start)+' · '+take.target.toFixed(1)+' s')
            return !!take.placed
        }catch(e){
            if(active===controller)message(signal.aborted?'请求超时，请检查用量后再试。':errorText(e))
            return false
        }finally{
            clearTimeout(timer)
            finish()
            guard.terminate()
            if(active===controller)active=undefined
            update()
            if(!disposed&&requestedChoice()!==choice)musicChanged()
        }
    }
    function repairReview({before,after,total,windows}:HumRepair){
        if(!total)return caption('旋律待核对')+' · '+caption('修正片段')+' '+windows.length
        const rate=(n:number)=>Math.round(100*n/total)+'%'
        const local=windows.filter(w=>w.source==='local').length
        return caption('旋律命中率')+' '+rate(before)+(windows.length?' → '+rate(after):'')+
            ' · '+after+' / '+total+(local?' · '+caption('本机校音')+' × '+local:'')+
            (windows.length>local?' · Lyria × '+(windows.length-local):'')
    }
    function repairedTake(repair:HumRepair,start:number,below?:string):Take{
        const {mix}=repair,title='主唱修正版'
        // A splice belongs to neither signed parent. Only its printed float
        // WAV can be played, downloaded or adopted again from history.
        const take:Take={name:caption(title)+' · '+(++serial),systemTitle:title+' · '+serial,
            file:new Blob([WavFile.encodeFloats(mix)],{type:'audio/wav'}),history:'off',
            start,below,duration:mix.duration,target:mix.duration,trim:false,created:Date.now(),
            audioOrigin:'lyria-voice',description:repairReview(repair),peaks:previewPeaks(mix)}
        takes.unshift(take)
        if(takes.length>maxTakes)takes.pop()
        return take
    }
    async function lockMelody(){
        const p=project
        if(!p||active||importing||reading||disposed||!options.canEdit()||choice!=='lyria'||
            requestedChoice()!==choice||!status?.configured||!capable('isolate'))return
        const target=humTarget(p,selection)
        if(!target||!sameArea(selection,options.currentArea()))throw Error('选区已变更，请核对后重新提交。')
        const rows=liteTracks(p),row=rows.find(r=>r.id===target.trackId)
        const clip=takeRegion(p,target.clipId)
        if(!row||!(clip instanceof AudioRegionBoxAdapter)||p.audioUnitFreeze.isFrozen(row.unit))
            throw Error('工程已切换或不可编辑。')
        const controller=active=new AbortController(),signal=controller.signal
        const guard=protect(p,signal)
        const timer=window.setTimeout(()=>controller.abort('timeout'),920000)
        const finish=markPending({...selection},'按 MIDI 修正主唱',signal)
        const progress=(stage:string)=>{if(active===controller&&!signal.aborted)message(stage)}
        stop();deliveryNote();update()
        try{
            guard.check()
            progress('正在准备音源…')
            const mix=await originalHumMix(service,target.clipId,signal)
            guard.check()
            const repair=await lockHumSong(service,{...target,mix},{signal,valid:guard.valid,progress})
            guard.check()
            const report=repairReview(repair)
            if(!repair.windows.length){
                const notice=report+' · '+caption('未采用修正，原曲保持不变。')
                message(notice);options.tell(notice)
                return
            }
            const take=repairedTake(repair,target.origin,target.trackId)
            take.songInfo=songInfo(p,target.clipId)
            // Mute only the original performance, preserving other material a
            // musician may have since put on the same channel.
            await insert(take,false,false,undefined,guard.valid,()=>{
                if(rows.every(r=>r.unit!==row.unit||r.clips.every(c=>c.id===target.clipId)))row.unit.box.mute.setValue(true)
                else clip.box.mute.setValue(true)
            },controller)
            if(take.placed&&active===controller&&p===project){
                const notice=report+' · '+caption('已保留并静音签名原版，修正版已加入新轨。')
                active=undefined
                message();deliveryNote(notice)
                options.tell(notice)
            }
        }catch(e){
            if(active===controller)message(signal.aborted?'请求超时，请检查用量后再试。':errorText(e))
        }finally{
            clearTimeout(timer);guard.terminate();finish()
            if(active===controller)active=undefined
            update()
            if(!disposed&&requestedChoice()!==choice)musicChanged()
        }
    }
    async function generateHum(source:Reference,context:NonNullable<ReturnType<typeof chooseContext>>,direct?:DirectCreation){
        const p=project!,form={...d},title=smartTasks.hum[0]
        if(source.range&&!sameArea(source.range,selection))throw Error('音源已变化，请重新选择。')
        const area=source.range?{...source.range}:{start:context.start,end:context.start+source.duration,trackId:selection.trackId}
        const brief=form.lyrics.trim()?{text:form.text,lyrics:form.lyrics}:splitSongBrief(form.text)
        const controller=active=new AbortController(),signal=controller.signal
        const timer=window.setTimeout(()=>controller.abort('timeout'),920000)
        const guard=protect(p,signal,direct)
        const finish=markPending(area,title,signal)
        stop()
        deliveryNote()
        update()
        try{
            const song=await createHumSong(service,{source,area,key:options.key(),style:brief.text,lyrics:brief.lyrics,
                full:form.whole,hifi:hifi&&capable('hifi'),isolate:capable('isolate'),signal,valid:guard.valid,
                progress:phase=>{if(active===controller&&!signal.aborted){message(phase);direct?.progress?.(phase)}}})
            if(disposed||p!==project)return false
            // A later cancellation, selection change or failed import must
            // never discard the paid original or overwrite its signature.
            const repair=song.repair,corrected=!!repair?.windows.length
            const systemTitle=title+' · '+(++serial)
            const take:Take={name:caption(title)+' · '+serial,systemTitle,created:Date.now(),below:area.trackId,
                songInfo:{origin:'studio',prompt:brief.text||song.prompt,lyrics:brief.lyrics,modelLyrics:song.songInfo?.lyrics,plan:song.songInfo?.plan},
                file:song.file,history:'signed',version:song.version,audioOrigin:'lyria-voice',cues:song.cues,
                duration:song.mix.duration,target:form.whole||corrected?song.mix.duration:Math.min(song.mix.duration,source.duration),
                start:area.start,trim:!corrected&&!form.whole&&song.mix.duration>source.duration+.001,
                description:[song.review,brief.text].filter(Boolean).join(' · '),peaks:previewPeaks(song.mix)}
            takes.unshift(take)
            if(takes.length>maxTakes)takes.pop()
            if(!results.hidden)renderTakes()
            signal.throwIfAborted()
            const songKey=guard.valid()?await generatedSongKey(song.mix,context.bpm,signal).catch(()=>''):''
            signal.throwIfAborted()
            if(!guard.valid())throw Error('工程已变化，请从生成记录重新试听。')
            if(songKey){take.songKey=songKey;take.description+=' · '+songKey}
            message()
            if(repair&&corrected){
                const fixed=repairedTake(repair,area.start,area.trackId)
                fixed.songInfo=take.songInfo
                await insertGroup([fixed,take],[],guard.valid,{controller,companion:song.companion,songKey})
            }else await insert(take,false,false,undefined,guard.valid,song.companion,controller)
            if(take.placed&&p===project&&active===controller){
                active=undefined
                const notice=[repair?repairReview(repair):song.review,
                    corrected?caption('已保留并静音签名原版，修正版已加入新轨。'):'',
                    caption('钢琴轨已静音。取消静音即可试听。')].filter(Boolean).join(' · ')
                direct?.melodyReview?.(notice)
                deliveryNote(notice)
                options.tell(notice)
            }
            return !!take.placed
        }catch(e){
            if(active===controller)message(signal.aborted?'请求超时，请检查用量后再试。':errorText(e))
            return false
        }finally{
            clearTimeout(timer)
            finish()
            guard.terminate()
            if(active===controller)active=undefined
            update()
            if(!disposed&&requestedChoice()!==choice)musicChanged()
        }
    }
    async function generate(direct?:DirectCreation) {
        if(options.needsMusicChoice?.())throw Error('Suno 暂不可用，请先在音乐菜单重新选择模型。')
        update()
        const context = direct?.pictureSpan&&project?musicContext(project,direct.pictureSpan,0,true):chooseContext()
        if (!options.canEdit() || !project || !context || btn('submit').disabled || active) return
        if(requestedChoice()!==choice){musicChanged();throw Error('工作台状态已变化，请重新确认。')}
        let source = useSource()
        if(source?.blocked||editing()&&!source){update();return}
        if(mode==='separate'){
            if(source && chosen.size)return await separate(source,context,direct)
            return
        }
        if(lyriaHum()&&source)return generateHum(source,context,direct)
        if(usesMureka())return generateMureka(source,context,direct)
        const task = mode
        const standalone=!direct?.pictureSpan&&standaloneSong()
        const fullSong=standalone&&!d.bars&&!d.length
        deliveryNote()
        const history=historyMode(source)
        const preset = styles[d.style]
        const instrument = get('.fg-instruments').hidden ? ''
            : d.instrument === 'Others' ? d.other.trim() : d.instrument
        const input: MusicInput = {
            ...context, key: standalone?'':options.key(), kind: task, instrument,
            prompt: d.custom ? d.text.trim() : preset[1], style: d.custom || !d.style ? '' : preset[0],
            hifi: hifi && capable('hifi'),history,parent:source?.version,contextual:!standalone
        }
        const song=task==='song-gen'?lyriaSongText(input.prompt,d.lyrics,d.instrumental):undefined
        const lyricEdit=lyriaLyrics()
        if(lyricEdit){
            if(!source?.version||!source.window||!d.lyrics.trim())return
            input.lyricEdit=true
            input.lyrics=d.lyrics.trim()
            input.prompt=''
        }
        if(task==='arrange'&&source?.version&&!input.prompt)input.prompt=caption(remixPrompt)
        if(source?.version&&source.range&&['extend','inspire','edit','arrange'].includes(task)){
            const offset=source.cutAt??0
            input.sourceRange={offset,length:source.range.end-source.range.start}
        }
        // For a short MIDI continuation the first samples of the WAV are silence.
        // Skip that prefix in the reply, but anchor to the actual DAW selection end.
        const padJoin=task==='extend'&&source?.midi&&source.duration<2.999
        if(padJoin&&source)source={...source,duration:4,file:undefined}
        if (task === 'extend') {
            if(selection.end<=selection.start||useRelative(source))input.duration=continuationLength(project,useRelative(source)?selection.end:context.start)
            const join=input.sourceRange?input.sourceRange.offset+input.sourceRange.length:source?.duration??0
            if(join+input.duration>307.08){message('扩写后总时长不能超过 307 秒，请缩短追加时长。');return}
        }
        if (task === 'extend' && !input.prompt) input.prompt = 'Continue in the same style and instrumentation.'
        if (task === 'replace') {
            input.start = source?.window?.offset??from.valueAsNumber
            input.duration = source?.window?.length??(to.valueAsNumber-input.start)
            if (!source || !Number.isFinite(input.start) || input.start < 0 || input.start+input.duration > source.duration+.01) {
                message('请在参考音频的实际长度内指定起止位置。')
                return
            }
        }
        if (!fullSong&&(!Number.isFinite(input.duration) || input.duration < .09999 || input.duration > (variableLength()?300:307.08))) {
            message('请选择 0.1 秒至 300 秒的有效时长。')
            return
        }
        const area={...selection,...direct?.pictureSpan}
        if(area.end<=area.start)area.start=area.end=context.start
        const placement=planPlacement(input,area,source,useRelative(source))
        if(input.sourceRange){
            const {offset,length}=input.sourceRange
            if(task==='extend')placement.offset=offset+length
            if(task==='arrange'||task==='edit')placement.offset=offset
        }
        const {begin,end}=placement
        const stemEdit=singleStem()&&!!source
        const layer=adding()&&!!source
        if(layer)input.layerRange={offset:placement.offset,length:placement.target}
        const layerScore=layer&&source?.range?captureScore(project,begin,end,placement.offset):undefined
        const score=task==='replace'&&!lyricEdit&&scoreLock.checked?captureScore(project,begin,end,input.start):undefined
        let grid=task==='inspire'?captureScore(project,begin,end,0):undefined
        let sourceAttack:number|undefined
        let firstTempo:Take['firstTempo']
        let reviewSource=source?.file
        const description=lyricEdit?input.lyrics!:task==='extend'&&!d.text.trim()?caption('延续原有风格与配器。'):input.prompt
        let prefix:AudioBuffer|undefined
        let guideLabel=''
        const controller = active = new AbortController()
        const signal = controller.signal
        const redraw=task==='replace'&&!lyricEdit&&source?.window && (source.range?.trackId??area.trackId)
        const finish=redraw
            ?markPending({trackId:redraw,start:begin,end},caption('Lyria · 正在重绘'),signal,true)
            :markPending({...area,start:begin,end},'正在生成音乐',signal)
        const namedPart=source?.window?source.part:instrument
        const operationName=lyricEdit?smartTasks.lyrics[0]:lyriaAction(task,!!source)[0]
        const name = direct?.pictureTitle?caption(direct.pictureTitle):[namedPart&&d.instrument!=='Others'?caption(namedPart):namedPart, caption(operationName), caption(input.style)].filter(Boolean).join(' ')
        stop()
        if(!standalone)direct?.progress?.('正在准备音源…')
        message('正在生成 '+name+'…')
        update()
        const timer = window.setTimeout(() => controller.abort('timeout'), score?900000:grid||layer&&task==='stem'?540000:300000)
        const p=project,guard=protect(p,signal,direct)
        const targetTrack=newTrackTarget(p,controller,direct)
        const valid=guard.valid
        // Once submitted, a different selection must not move the take. Only
        // allow punching when the project (including remote edits) is unchanged.
        const canPlace=redraw?()=>targetTrack.valid()&&guard.unchanged():valid
        try {
            if(source?.midi&&source.range&&!grid&&!stemEdit&&!padJoin&&!source.file){
                message('正在准备音源…')
                await inspect(source,signal)
                guard.check()
                const current=timelineSource(false)
                if(!current?.midi||!sameArea(selection,source.range)||!current.file)
                    throw Error(current?.blocked||'已选择的音频发生变化，请重新确认。')
                source=current
            }
            if(source?.midi&&source.voice==='vocals')
                throw Error('含人声的选区无法直接参考创作，请分轨后选择器乐片段。')
            if(stemEdit&&source&&!source.version){
                if(source.range&&!source.file){
                    guard.check()
                    message('正在本机预判人声…')
                    const file=await selectedReference(service,source.range,true,signal)
                    const pcm=await service.audioContext.decodeAudioData(await file.arrayBuffer())
                    const voice=await checkStemVocals(pcm,signal).catch(()=>'unknown' as const)
                    source={...source,file,voice}
                    guard.check()
                }
                if(!source.file)throw Error('当前选区没有可用的音频。')
                if(source.voice==='vocals'||source.audioOrigin?.endsWith('-voice'))
                    throw Error('含人声的选区无法直接参考创作，请分轨后选择器乐片段。')
            }
            if(task==='extend'&&source&&!source.version){
                if(source.range&&!source.file){
                    message('正在本机预判人声…')
                    guard.check()
                    const wav=await selectedReference(service,source.range,!!source.midi,signal,'start')
                    const buffer=await service.audioContext.decodeAudioData(await wav.arrayBuffer())
                    prefix=buffer
                    const voice=await checkStemVocals(buffer,signal).catch(()=>'unknown' as const)
                    source={...source,file:wav,voice}
                }
                if(source.voice==='vocals'||source.audioOrigin?.endsWith('-voice'))
                    throw Error(hummingHint)
                if(!source.file)throw Error('当前选区没有可用的音频。')
                prefix??=await service.audioContext.decodeAudioData(await source.file.arrayBuffer())
                if(source.midi)placement.offset=prefix.duration
                guard.check()
            }
            if(grid&&source&&!source.version){
                if(source.range){
                    message('正在本机预判人声…')
                    await inspect(source,signal)
                    signal.throwIfAborted()
                    if(!sameArea(selection,source.range))throw Error('选区已变更，未提交。请核对后重试。')
                    const current=timelineSource(false)
                    if(!current?.file)throw Error(current?.blocked||'当前选区没有可用的音频。')
                    source=current
                }
                if(source.voice==='vocals'||source.audioOrigin?.endsWith('-voice'))
                    throw Error('含人声的选区无法直接参考创作，请分轨后选择器乐片段。')
                const local=source.file
                if(!local)throw Error('当前选区没有可用的音频。')
                if(local){
                    message('正在识别参考音频的速度、拍号和重拍…')
                    const base=await detectReference(service,local,grid.bpm,signal).catch(()=>undefined)
                    sourceAttack=base?.attack
                    signal.throwIfAborted()
                    const meter=base&&detectedMeter(base)
                    const range=source.range
                    const sourceId=range?.clipId??(range&&liteTracks(p).find(row=>row.id===range.trackId)?.clips.find(c=>c.start<range.end&&c.end>range.start&&!c.region.mute)?.id)
                    if(base&&meter&&usableGrid(base)&&begin===0&&(!range||sourceId&&range.start===0)&&canSeedReference(p,sourceId)){
                        const onset=sourceId&&base.downbeats[0]>.018?base.downbeats[0]:0
                        firstTempo={bpm:base.bpm,...meter,onset,sourceId}
                        grid=initialScore(end-begin,base.bpm,meter.n,meter.d,onset)
                    }
                    if(base&&usableGrid(base)&&!firstTempo&&Math.abs(base.bpm-grid.bpm)>2&&!hasTempoLane(p))
                        guideLabel='参考约 '+base.bpm+' BPM · 工程 '+grid.bpm+' BPM，原轨如未对齐请先校准速度'
                }
            }
            if(!standalone&&!lyricEdit&&!['isolate','remove'].includes(task)){
                message('正在分析选区与其他声部的节拍、和弦和旋律…')
                let harmony=await analyzeStudioHarmony(service,{...area,start:begin,end:Math.min(end,begin+299.99)},signal)
                if(task==='extend'&&source?.range){
                    const tail=source.range
                    const before=await analyzeStudioHarmony(service,{...tail,start:Math.max(tail.start,tail.end-30)},signal)
                    if(!harmony.tracks.length&&!harmony.chords.length)harmony=before
                    else input.guide='Selected phrase leading into the extension: '+scoreContext(before,true,false).slice(0,900)
                    if(useRelative(source))input.bpm=p.tempoMap.getTempoAt(Math.round(p.tempoMap.secondsToPPQN(begin)))
                }
                signal.throwIfAborted()
                if(!options.canEdit())throw Error('已切换为只读。')
                const clock=source?.stemClock
                const mapped=clock&&source?.window?originalRequest(input,clock):undefined
                const purpose=source?.window?redrawGuide(mapped?{...source.window,offset:mapped.start,length:mapped.duration,
                    duration:originalTime(clock,source.window.duration)}:source.window,source.part??''):
                    task==='extend'?'Harmonic and rhythmic context for the continuation only.':''
                const locked=score||layerScore?originalScore((score??layerScore)!,clock):undefined
                const contextGuide=scoreContext(locked||grid?{...harmony,chords:locked?.chords.length?[]:harmony.chords,
                    projectBpm:grid?.bpm??locked?.bpm??harmony.projectBpm,meter:grid?.meter??locked?.meter??harmony.meter,
                    confidence:{...harmony.confidence,bpm:0,key:input.key?0:harmony.confidence.key}}:harmony,!locked&&!grid,!!source?.window)
                input.guide=locked?[scoreGuide(locked),purpose,'Ensemble:',contextGuide].filter(Boolean).join(' '):
                    [grid&&referenceGuide(grid),input.guide,purpose,contextGuide].filter(Boolean).join(' ')
                input.tracks=harmony.tracks
                if(task!=='extend'||!useRelative(source))input.bpm=grid?.bpm??locked?.bpm??harmony.bpm
                if(harmony.confidence.key>.4&&(!locked||!input.key))input.key=harmony.key
                guideLabel=grid?guideLabel||grid.bpm+' BPM · '+grid.meter+' · 跟随重拍':harmony.summary
                message('生成中 · '+guideLabel)
            }
            if(source?.window&&!source.version){
                message('正在准备同轨前后句 · '+guideLabel)
                const wav=await redrawReference(service,source.window,signal)
                reviewSource=wav
                input.reference=await readMusicReference(wav)
                message('正在重绘选区 · '+guideLabel)
            }else if (!input.parent&&source?.file) input.reference = await readMusicReference(source.file)
            signal.throwIfAborted()
            if(source?.midi&&(!input.reference||!source.range||!sameArea(selection,source.range)))
                throw Error('已选择的音频发生变化，请重新确认。')
            if(stemEdit&&(!input.parent&&!input.reference||source?.range&&!sameArea(selection,source.range)))
                throw Error('已选择的音频发生变化，请重新确认。')
            if(source?.version&&source.range&&(!sameArea(selection,source.range)||useSource()?.version!==source.version))
                throw Error('已选择的音频发生变化，请重新确认。')
            if(grid&&source?.range&&!source.version&&(!sameArea(selection,source.range)||direct&&!direct.current()||timelineSource(false)?.file!==source.file))
                throw Error('已选择的音频发生变化，请重新确认。')
            if(!options.canEdit())throw Error('已切换为只读。')
            guard.check()
            direct?.progress?.('正在生成音乐')
            const clock=source?.stemClock
            const request=originalRequest(song?{...input,...song}:input,clock)
            if(clock&&task==='extend'&&request.sourceRange)placement.offset=request.sourceRange.offset+request.sourceRange.length
            let rescued=false
            const raw:Awaited<ReturnType<typeof requestMusic>>=await requestMusic(request,signal,undefined,p).catch(async error=>{
                if(task!=='isolate'||!source||!instrument||!rejectedStem(error))throw error
                const activeSource=source
                const stems=await recover(activeSource,[instrument],[],()=>{
                    guard.check()
                    if(activeSource.range&&!sameArea(selection,activeSource.range))throw Error('选区已变更，未提交。请核对后重试。')
                },signal,direct)
                const file=stems.get(instrument)
                if(!file)throw error
                placement.offset=0
                rescued=true
                return {file,version:undefined,songInfo:undefined}
            })
            const aligned=!rescued&&clock&&task!=='extend'&&task!=='inspire'?await alignSignedAudio(service,raw.file,raw.version,clock,signal):undefined
            const first=aligned?{...raw,file:aligned.file}:raw
            let {file,version}=first
            let calibrated=aligned?.calibrated
            let passed=true,report=rescued?caption(recovered)+' · '+caption(instrument):''
            if(score){
                direct?.progress?.('正在检查生成结果…')
                try{
                    if(source?.window){
                        const ids=source.window.parts
                        const row=liteTracks(p).find(r=>r.id===(source?.range?.trackId??area.trackId))
                        if(row?.clips.some(c=>!ids.includes(c.id)&&!c.region.mute&&c.start<end-.001&&c.end>begin+.001))
                            throw Error('选区含重叠片段，请先确认要替换的演奏。')
                    }
                    const checked=await reviewRedraw({service,score,begin,trackId:source?.range?.trackId??area.trackId,
                        input,reference:reviewSource,first,signal,valid:canPlace,canRetry:valid,clock,progress:s=>{message(s);options.tell(s)}})
                    passed=checked.passed
                    report=checked.summary
                    file=checked.file
                    version=checked.version
                }catch(error){
                    signal.throwIfAborted()
                    passed=false
                    report='复核未完成 · '+errorText(error)
                }
            }
            signal.throwIfAborted()
            let buffer = await service.audioContext.decodeAudioData(await file.arrayBuffer())
            signal.throwIfAborted()
            if(task==='extend'&&prefix)placement.offset=continuationOffset(prefix,buffer,placement.offset)
            if(grid&&valid()){
                direct?.progress?.('正在检测新轨重拍并对齐小节线…')
                message('正在检测新轨重拍并对齐小节线…')
                try{
                    const result=await alignReference(service,buffer,grid,signal,message,sourceAttack)
                    report=result.summary
                    if(result.offset!==undefined)placement.offset=result.offset
                    if(result.file){
                        file=result.file
                        buffer=result.buffer
                        // Tempo alignment is a time mapping, not a new signed recording.
                        // Added leading silence has no matching interval in the original.
                        if(result.stemClock&&version&&projectVersion(version))
                            calibrated={version,duration:result.stemClock.at(-1)!.source,stemClock:result.stemClock}
                        else {version=undefined;calibrated=undefined}
                    }
                }catch(error){
                    signal.throwIfAborted()
                    report='未能确认重拍 · '+errorText(error)+' · 保留原速，请试听'
                }
            }
            let songKey=''
            if(task==='song-gen'){
                message('正在识别成曲调号…')
                songKey=await generatedSongKey(buffer,input.bpm,signal).catch(()=>'')
                signal.throwIfAborted()
            }
            const level=layer?layerLevel(buffer,placement.offset,placement.target,task==='add-part'):undefined
            const incomplete=buffer.duration+.002<placement.offset+placement.target
            if((lyricEdit||redraw)&&incomplete){
                passed=false
                report='生成结果未覆盖请求区间。已保留原始音频，请先在生成记录中试听。'
            }
            if(level?.quiet){passed=false;report='新增声部几乎无声，已保留在生成记录中。'}
            const strictTarget=redraw||score||lyricEdit||direct?.pictureTitle
            if(!canPlace()){
                firstTempo=undefined
                // Never mute or edit a changed source. Independent takes keep their own anchor.
                if(strictTarget){passed=false;report='工程已变化，请重新核对选区。'}
            }
            // Keep the creator's words verbatim. Only localize Studio's status fields.
            const label=[report,description,songKey&&'成曲调号 '+songKey,standalone?'':guideLabel||input.bpm+' BPM',guideLabel?'':input.key,
                !rescued&&history!=='off'&&!version?(first.version?grid?'已校时，下载可取回原版':'局部合成音频':'未取得续编凭据，请保留原音频。'):''].map((s,i)=>i===1?s:caption(s)).filter(Boolean).join(' · ')
            // An explicitly typed instrument name is creator text, never a translation key.
            const systemTitle=direct?.pictureTitle?direct.pictureTitle+' · '+(serial+1):d.instrument==='Others'&&namedPart?undefined:
                [namedPart,operationName,input.style,serial+1].filter(Boolean).join(' · ')
            const take:Take={systemTitle,songKey,part:source?.window?source.part:task==='stem'?instrument:undefined,created:Date.now(),below:redraw||area.trackId||source?.range?.trackId,name:name+' · '+(++serial),file,version,history:rescued?'off':history,
                songInfo:{origin:'studio',prompt:song?splitSongBrief(input.prompt).text:input.prompt,style:input.style,lyrics:song?song.lyrics:input.lyrics||splitSongBrief(input.prompt).lyrics,
                    modelLyrics:first.songInfo?.lyrics,plan:first.songInfo?.plan},
                layer,mixed:task==='add-part',trimDb:level?.trimDb,audioOrigin:rescued?(instrument==='Vocals'?'mureka-voice':'mureka-instrument'):generatedOrigin(task,instrument||source?.part,song?.prompt??description,source?.audioOrigin),
                firstTempo,calibrated:version&&calibrated?{...calibrated,version}:undefined,original:aligned||grid&&file!==raw.file?raw.file:undefined,duration:buffer.duration,peaks:previewPeaks(buffer),target:buffer.duration,
                start:begin,origin:source?.position??begin,trim:false,description:label}
            takes.unshift(take)
            if (takes.length > maxTakes) takes.pop()
            const longerEdit=!source?.window&&!direct?.pictureSpan&&editHasTail(task,buffer.duration,placement.target,placement.offset,source?.duration)
            try{Object.assign(take,actualWindow(placement,buffer.duration,fullSong||longerEdit))}
            catch(e){
                take.description=caption(errorText(e))+' '+label
                update()
                throw e
            }
            if (!passed){
                take.name+=' · '+caption('待复核')
                if(take.systemTitle)take.systemTitle+=' · 待复核'
            }
            if (passed&&reference === source) clearReference()
            message()
            if(!passed){
                if(redraw&&!incomplete&&canPlace()){
                    await insert(take,false,false,undefined,canPlace,undefined,controller,targetTrack.preserveSelection,true)
                    if(take.placed){
                        const note=report+' · 已放入下方静音轨，原轨保持不变。'
                        direct?.redrawResult?.(note)
                        message(note);options.tell(note)
                        return true
                    }
                }
                const note=level?.quiet?report:report+'。已保留在生成记录，未自动入轨。'
                message(note);options.tell(note)
                return false
            }
            await targetTrack.ready()
            const punch=(redraw||lyricEdit)&&source?.window&&take.below?
                {end:Math.round(p.tempoMap.secondsToPPQN(end)),valid:canPlace,parts:source.window.parts}:undefined
            await insert(take,false,false,punch,strictTarget?canPlace:targetTrack.valid,undefined,controller,targetTrack.preserveSelection)
            if(take.placed&&longerEdit)deliveryNote('已按完整返回时长加入新轨 · '+time(take.duration))
            if(take.placed&&punch)direct?.redrawResult?.('已加入下方新轨，仅静音原选区。一次撤销可恢复。')
            if(take.placed&&layer&&take.duration>(take.offset??0)+take.target+.025){
                const tail=take.duration-(take.offset??0)-take.target
                const notice=caption('已保留完整音频。向右拖动片段右边缘可延长。')+' (+'+tail.toFixed(2)+' s)'
                deliveryNote(notice)
                if(direct)options.tell(notice)
            }
            if(take.placed&&task==='extend')deliveryNote('新轨起点 · '+areaTime(take.start)+' · '+take.target.toFixed(1)+' s')
            if(take.placed&&grid)deliveryNote(report)
            if(take.placed&&take.mixed)options.tell(caption('混音已加入新轨，默认静音。请单独试听。'))
            if(take.placed&&report)options.tell(report+(punch?' · 已静音原选区，可撤销':' · 已加入新轨道'))
            return !!take.placed
        } catch (e) {
            if(source?.version&&e instanceof Error&&'status' in e&&e.status===410)expireVersion(source.version)
            if (active === controller) message(signal.aborted ? '请求超时，请检查用量后再试。'
                : e instanceof DOMException ? '服务返回的音频无法解码。' : errorText(e))
        } finally {
            guard.terminate()
            finish()
            clearTimeout(timer)
            if (active === controller) {active = undefined; update()}
            if(!disposed&&requestedChoice()!==choice)musicChanged()
        }
        return false
    }

    const player = new Audio()
    let playing: Take | undefined, audioURL = '', previewId = 0
    // Keep at most one decoded cut in memory. Layer clips use native trims on the timeline.
    let cut: {take: Take, file: Promise<Blob>} | undefined
    function audibleFile(take: Take) {
        if (!take.trim) return Promise.resolve(take.file)
        if (cut?.take === take) return cut.file
        const file = take.file.arrayBuffer().then(data => service.audioContext.decodeAudioData(data))
            .then(buffer => trimMusic(buffer, take.target, take.offset))
            .catch(error => {if (cut?.take === take) cut = undefined;throw error})
        cut = {take, file}
        return file
    }
    function stop() {
        player.pause()
        player.ontimeupdate = player.onended = player.onerror = null
        player.removeAttribute('src')
        if (audioURL) URL.revokeObjectURL(audioURL)
        audioURL = ''
        playing = undefined
        previewId++
        for (const control of all('.fg-take-play')) {
            control.innerHTML = icon('play')
            control.ariaLabel = '试听'
        }
    }
    async function audition(take: Take, row: HTMLElement) {
        const control = row.querySelector<HTMLButtonElement>('.fg-take-play')!
        const seek = row.querySelector<HTMLInputElement>('[type=range]')!
        if (playing === take && !player.paused) {
            player.pause()
            control.innerHTML = icon('play')
            control.ariaLabel = '继续试听'
            return
        }
        if (service.engine.isRecording.getValue() || service.engine.isCountingIn.getValue()) {
            options.tell('请先结束录音。')
            return
        }
        if (service.engine.isPlaying.getValue()) service.engine.stop()
        if (playing !== take) {
            stop()
            const id = previewId
            try {
                const file = await audibleFile(take)
                if (id !== previewId) return
                audioURL = URL.createObjectURL(file)
                player.src = audioURL
                player.volume=10**((take.trimDb??0)/20)
                playing = take
            } catch {
                if (id === previewId) options.tell('无法读取音频，请下载原始音频。')
                return
            }
        }
        const limit = take.trim ? take.target : take.duration
        const paint = (seconds: number) => {
            seek.value = String(seconds)
            row.style.setProperty('--fg-played', 100 * seconds / limit + '%')
            row.querySelector<HTMLElement>('.fg-elapsed')!.textContent = time(seconds)+' / '+time(limit)
        }
        const offset = seek.valueAsNumber < limit ? seek.valueAsNumber : 0
        player.currentTime = offset
        player.ontimeupdate = () => {
            if (player.currentTime >= limit) {paint(0); stop()}
            else paint(player.currentTime)
        }
        player.onended = () => {paint(0); stop()}
        player.onerror = () => {stop(); options.tell('试听失败，请下载原始音频。')}
        try {
            await player.play()
            if (playing === take) {control.innerHTML = icon('pause'); control.ariaLabel = '暂停试听'}
        } catch {
            if (playing === take) {stop(); options.tell('无法播放这次生成的音频。')}
        }
    }
    function revealNew(p:Project,id?:string){
        if(!id)return
        const row=liteTracks(p).find(r=>r.clips.some(c=>c.id===id))
        const start=row?.clips.find(c=>c.id===id)?.start
        if(row)requestAnimationFrame(()=>{if(p===project&&!disposed)options.reveal(row.id,start)})
    }
    async function acceptAudio(file:Blob,area:SimpleSelection,name:string,description:string,valid:()=>boolean):Promise<void> {
        const p=project
        if(disposed||!options.canEdit()||!p||!service.hasProfile||service.project!==p)throw Error('工程已切换或不可编辑。')
        const buffer=await service.audioContext.decodeAudioData(await file.arrayBuffer())
        if(disposed||project!==p||!service.hasProfile||service.project!==p)throw Error('工程已切换。')
        const target=area.end>area.start?Math.min(buffer.duration,area.end-area.start):buffer.duration
        const tags=await readSongTags(file)
        if(disposed||project!==p||!service.hasProfile||service.project!==p)throw Error('工程已切换。')
        const take:Take={file,name:name+' · '+(++serial),description,
            songInfo:{...tags,origin:'studio',prompt:description,lyrics:tags?.lyrics||splitSongBrief(description).lyrics},peaks:previewPeaks(buffer),duration:buffer.duration,
            target,trim:buffer.duration>target,start:area.start,below:area.trackId}
        takes.unshift(take)
        if(takes.length>maxTakes)takes.pop()
        update()
        if(!results.hidden)renderTakes()
        await insert(take,false,false,undefined,valid)
        if(!take.placed)throw Error('本次生成已保留，请在可编辑状态下从生成记录加入新轨。')
    }
    async function insert(take: Take, atPlayhead: boolean, saveToAssets: boolean, punch?:RedrawPunch,valid?:()=>boolean,companion?:()=>void,session?:AbortController,preserveSelection?:()=>boolean,reviewMuted=false) {
        const p = project
        if (!options.canEdit() || !p || importing || active!==session || !service.hasProfile || service.project !== p) return
        if(recording()){
            options.tell('录音结束后可从生成记录添加此版本。')
            return
        }
        stop()
        importing = true
        renderTakes()
        const manual=!valid&&!saveToAssets
        const guard=manual?protect(p,new AbortController().signal):undefined
        valid??=guard?.valid
        const placed=manual?selectedTake(take,selection):take
        const anchor=!placed.trim&&placed.offset?placed.origin??placed.start:placed.start
        const pulse = atPlayhead&&placed===take ? timelinePosition(p) : Math.round(p.tempoMap.secondsToPPQN(anchor))
        try {
            if(valid&&!valid())throw Error('选区或音轨已变化，请从生成记录重新试听。')
            const {stored,sourceWindow}=takeMedia(placed,saveToAssets)
            const blob = await audibleFile(stored)
            if (p !== project || disposed || !service.hasProfile || service.project !== p) return
            const file = new File([blob], take.name + extension(blob), {type: blob.type})
            if(!options.canEdit())return
            const firstKey=take.songKey&&!saveToAssets&&!keyName(MetaData.read(p.rootBox,songKeyId))?take.songKey:undefined
            let keepFocus=false
            const id=await importMedia(service, file, {kind: saveToAssets ? 'assets' : 'new',preserveSelection:()=>keepFocus=!!preserveSelection?.(),
                below:placed.below,songKey:firstKey,punch,valid,companion,audioOrigin:take.audioOrigin,systemTitle:take.systemTitle,muted:reviewMuted||take.mixed,
                songInfo:take.songInfo,sourceWindow,lyriaLink:projectLink(stored),trimDb:take.trimDb,firstTempo:!saveToAssets&&!atPlayhead&&placed===take?take.firstTempo:undefined}, pulse)
            if(!saveToAssets){
                take.placed=true
                if(id){
                    sources.placed(p,id,stored,sourceWindow?.offset)
                    take.clipId=id
                    take.placedLength=placed.trim?placed.target:placed.duration
                    take.placedOffset=placed.trim?placed.offset:0
                }
                revealNew(p,id)
            }
            // An undo removes the placement. Redo and other takes must keep access to the sample.
            if (service.hasProfile && service.project===p) {
                const region=takeRegion(p,id)
                if(region instanceof AudioRegionBoxAdapter)region.box.file.targetAddress.ifSome(file=>p.keepSampleInStorage(file.uuid))
            }
            if (p !== project || disposed || !service.hasProfile || service.project !== p) return
            if (!saveToAssets && !keepFocus && !service.engine.isPlaying.getValue()) seekTimeline(p,pulse)
            if(!reviewMuted&&(!session||preserveSelection))options.tell(punch?'已加入新轨道，原选区已静音，可撤销。':saveToAssets ? '已加入工程素材库。' : take.mixed?'混音已加入新轨，默认静音。请单独试听。':firstKey&&MetaData.read(p.rootBox,songKeyId)===firstKey?
                '已加入新轨道 · 识别调号 '+firstKey+'，已同步到 Chords 和顶部。':'已加入新轨道，原轨保持不变。')
        } catch (e) {
            if(!session||active===session){
                if(spaceError(e)&&!take.placed&&!saveToAssets&&takes.includes(take))recoverStorage([take],p,reviewMuted||!!punch)
                if(session)message(errorText(e))
                options.tell(errorText(e))
            }
        }
        finally {guard?.terminate();importing = false; renderTakes(); update()}
    }
    async function insertGroup(group:Take[],missing:string[]=[],valid?:()=>boolean,hum?:{controller:AbortController,companion:()=>void,songKey?:string},session=hum?.controller){
        const p=project
        if(!group.length||!options.canEdit()||!p||importing||active!==session||!service.hasProfile||service.project!==p)return
        if(recording()){
            message('录音结束后可从生成记录添加分轨。')
            options.tell('录音结束后可从生成记录添加分轨。')
            return
        }
        importing=true
        renderTakes()
        const guard=valid?undefined:protect(p,new AbortController().signal)
        const layers=valid?group:group.map(take=>selectedTake(take,selection))
        valid??=guard?.valid
        try {
            if(valid&&!valid())throw Error('选区或音轨已变化，请从生成记录重新试听。')
            const files:File[]=[]
            const media=layers.map(t=>takeMedia(t,false))
            for(const {stored:take} of media){
                const file=await audibleFile(take)
                if(disposed||project!==p||!service.hasProfile||service.project!==p)return
                files.push(new File([file],take.name+extension(file),{type:file.type}))
            }
            if(!options.canEdit())return
            const preserveSelection=!hum&&(!!session||hasAudioArea())
            const ids=await importStemGroup(service,files,layers[0].start,layers[0].below,layers.map(t=>t.audioOrigin),valid,layers.map(t=>t.systemTitle),media.map(m=>projectLink(m.stored)),hum,layers.map(t=>t.songInfo),media.map(m=>m.sourceWindow),preserveSelection)
            group.forEach((take,i)=>{
                take.placed=true
                take.clipId=ids[i]
                const placed=layers[i]
                take.placedLength=placed.trim?placed.target:placed.duration
                take.placedOffset=placed.trim?placed.offset:0
                sources.placed(p,ids[i],media[i].stored,media[i].sourceWindow?.offset)
            })
            revealNew(p,ids[0])
            if(hum){
                if(project===p&&!disposed&&!service.engine.isPlaying.getValue())
                    seekTimeline(p,Math.round(p.tempoMap.secondsToPPQN(layers[0].start)))
            }else options.tell('已对齐加入 '+files.length+' 条新轨，可一次撤销。'+(missing.length?'Mureka 未检出 '+missing.join('、')+'。':''))
            return true
        } catch(error){
            if(spaceError(error)&&group.every(t=>!t.placed))recoverStorage(group,p)
            if(!hum||active===hum.controller){message(errorText(error));options.tell(errorText(error))}
            return false
        }
        finally {guard?.terminate();importing=false;renderTakes();update()}
    }
    // Changing the work area only changes the destination. Keep the active
    // preview, seek position and audio URL alive while the user moves the range.
    let refreshDestinations:(()=>void)[]=[]
    const expandedTakes=new WeakSet<Take>()
    function renderTakes() {
        stop()
        refreshDestinations=[]
        const root = get('.fg-takes')
        root.replaceChildren()
        const seen=new Set<number>()
        for (const take of takes) {
            if(take.batch && !seen.has(take.batch)){
                seen.add(take.batch)
                const group=takes.filter(item=>item.batch===take.batch).reverse()
                if(group.length>1){
                    const add=document.createElement('button')
                    add.type='button'
                    add.className='fg-group'
                    add.disabled=importing||!!active
                    refreshDestinations.push(()=>{
                        add.textContent=(group.every(t=>t.placed)?'再次加入 ':'全部加入 ')+group.length+' 条新轨 · '+time(selection.end>selection.start?selection.start:take.start)
                    })
                    add.onclick=()=>void insertGroup(group)
                    root.append(add)
                }
            }
            const row = document.createElement('div')
            row.className = 'fg-take'
            const cropped = take.target < take.duration - .001
            const offset = take.trim?(take.offset??0):0
            const limit = take.trim?take.target:take.duration
            const peaks=take.peaks.slice(Math.floor(offset/take.duration*take.peaks.length),Math.ceil((offset+limit)/take.duration*take.peaks.length))
            row.style.setProperty('--fg-limit','100%')
            row.innerHTML = `
              <div><button type="button" class="fg-disclose"><b></b></button>
                <button type="button" title="下载原始音频" aria-label="下载原始音频">${icon('download')}</button>
                <button type="button" title="删除试听记录" aria-label="删除试听记录">${icon('trash')}</button></div>
              <div><button type="button" class="fg-take-play" aria-label="试听">${icon('play')}</button>
                <div class="fg-wave">
                  <div>${peaks.map(v=>'<i style="height:'+Math.max(2,v*100)+'%"></i>').join('')}</div>
                  <input type="range" min="0" max="${limit}" step=".01" value="0" aria-label="试听位置">
                </div><span class="fg-elapsed">0:00.0 / ${time(limit)}</span></div>
              <section class="fg-options"><p></p>
                <label ${cropped ? '' : 'hidden'}><input type="checkbox" ${take.trim ? 'checked' : ''}> 裁至 ${take.target.toFixed(1)} s</label>
              <div><select aria-label="添加到">
                <option value="anchor"></option>
                <option value="cursor">新轨道 · 当前播放头</option>
                <option value="asset">工程素材库</option>
              </select><button type="button" class="fg-add">${icon('add')}${take.placed?'再添加':'采用'}</button></div></section>`
            row.querySelector('b')!.textContent = take.systemTitle?caption(take.systemTitle):take.name
            const summary=row.querySelector('p')!
            if(take.placed){
                const badge=document.createElement('span')
                badge.textContent='已添加过 · '
                summary.append(badge)
            }
            summary.append(take.description)
            row.querySelector('p')!.title = take.description
            const [toggle,save,remove,play,add] = row.querySelectorAll('button')
            const panel=row.querySelector<HTMLElement>('.fg-options')!
            const show=(open:boolean)=>{
                panel.hidden=!open
                toggle.setAttribute('aria-expanded',String(open))
                if(open)expandedTakes.add(take)
                else expandedTakes.delete(take)
            }
            show(expandedTakes.has(take))
            toggle.title=caption('生成详情与添加选项')
            toggle.onclick=()=>show(panel.hidden)
            const select = row.querySelector('select')!
            const cursor=select.querySelector<HTMLOptionElement>('option[value="cursor"]')!
            refreshDestinations.push(()=>{
                const ranged=selection.end>selection.start
                if(ranged&&select.value==='cursor')select.value='anchor'
                cursor.hidden=cursor.disabled=ranged
                select.options[0].textContent=caption('新轨道')+' · '+time(ranged?selection.start:!take.trim&&take.offset?take.origin??take.start:take.start)
            })
            const [seek,trim] = row.querySelectorAll('input')
            for (const control of [remove,play,add,trim]) control.disabled = importing || !!active
            save.onclick = () => downloadTake(take)
            remove.onclick = () => {
                if (cut?.take === take) cut = undefined
                // Removing a preview must not orphan the placed track's signed original.
                takes.splice(takes.indexOf(take), 1)
                displayHistory(takes.length > 0)
            }
            play.onclick = () => void audition(take, row)
            if(take.cues?.length){
                const cues=document.createElement('aside')
                cues.className='fg-check-notes'
                cues.textContent=caption('试听待核对处')
                for(const at of take.cues){
                    const jump=document.createElement('button')
                    jump.type='button'
                    jump.textContent=time(at)
                    jump.disabled=importing||!!active
                    jump.onclick=()=>{
                        seek.valueAsNumber=Math.max(0,at-.5)
                        if(playing===take&&!player.paused)player.currentTime=seek.valueAsNumber
                        else void audition(take,row)
                    }
                    cues.append(jump)
                }
                summary.after(cues)
            }
            seek.oninput = () => {
                if (take.trim && seek.valueAsNumber > take.target) seek.value = String(take.target)
                row.style.setProperty('--fg-played', 100 * seek.valueAsNumber / limit + '%')
                row.querySelector<HTMLElement>('.fg-elapsed')!.textContent = time(seek.valueAsNumber)+' / '+time(take.trim ? take.target : take.duration)
                if (playing === take) player.currentTime = seek.valueAsNumber
            }
            trim.onchange = () => {take.trim = trim.checked; renderTakes()}
            add.onclick = () => void insert(take,select.value === 'cursor',select.value === 'asset')
            if(take.duration>take.target+.025){
                const full=document.createElement('button')
                full.type='button'
                full.className='fg-branch'
                full.textContent='完整音频加入新轨 · '+time(take.duration)
                full.disabled=importing||!!active
                full.title='包含选区外的原始内容，不裁切，不重新生成'
                const pinned=project
                full.onclick=()=>void insert({...take,trim:false,placed:false},false,false,undefined,()=>project===pinned&&takes.includes(take))
                panel.append(full)
            }
            if(take.version){
                const branch=document.createElement('button')
                branch.type='button'
                branch.className='fg-branch'
                branch.disabled=importing||!!active
                branch.textContent='以完整版本续编 · '+time(take.duration)
                branch.onclick=()=>{
                    if(engine==='mureka')options.chooseMusic?.('lyria')
                    open('edit')
                    attachVersion(take)
                    text.focus()
                }
                panel.append(branch)
            }
            root.append(row)
        }
        refreshDestinations.forEach(refresh=>refresh())
    }
    function displayHistory(show: boolean) {
        stop()
        body.hidden = show
        results.hidden = !show
        get('.fg-bottom').hidden = show
        get('.fg-info').hidden = true
        if (show) {renderTakes(); results.scrollTop = 0}
        update()
    }

    function cancel() {
        if (!active) return
        active.abort()
        active = undefined
        message('已停止等待。服务端可能已经计费，重试前请先查看用量。')
        update()
    }
    function musicChanged(){
        if(disposed||active||importing||requestedChoice()===choice)return
        const was=choice
        choice=requestedChoice()
        clearReference()
        invalidate()
        preference='auto'
        syncModes()
        const common=intent==='backing'&&choice!=='lyria'||['hum','lyrics'].includes(intent)&&choice!=='mureka'||['song-gen','separate','inspire','extend','stem'].includes(intent)
        // Same-named services use different edits for "arrange" and "replace".
        const alias=({arrange:'hum',replace:'lyrics',edit:'remix'} as const)
        const next:StudioAction=common?intent:was==='mureka'&&intent==='replace'?'lyrics':was==='mureka'&&(smart()||intent==='arrange')&&Object.hasOwn(alias,intent)?
            alias[intent as keyof typeof alias]:choice==='mureka'&&specialTask(intent)?smartTasks[intent][2]:
            choice==='mureka'&&hasAudioArea()?'arrange':'song-gen'
        open(next)
    }
    function open(next: StudioAction, load=true) {
        if (disposed||active||importing) return
        if((!smart()&&specialTask(next)&&!(choice==='mureka'&&next==='backing')&&!(choice==='lyria'&&(next==='hum'||next==='lyrics')))||(choice==='mureka'&&!specialTask(next)&&!murekaMode(next))){
            message('Mureka 暂不支持此操作，请在音乐工作台选择其他功能。')
            return
        }
        if(intent!==next){
            const keep=(next==='arrange'||next==='edit')&&!!reference?.version&&!reference.range&&choice!=='mureka'||smart()&&sourceTask(intent)&&sourceTask(next)&&!!reference?.file&&!reference.range&&next!=='lyrics'&&intent!=='lyrics'
            relative.checked=false
            tail.checked=true
            if(!keep&&(intent==='hum'||next==='hum'||next==='song-gen'||smart()||choice==='mureka'||['separate','inspire','extend'].includes(intent)||['separate','inspire','extend'].includes(next)))clearReference()
            if(keep&&adaptiveTask(next)&&!reference?.version&&!reference?.voice){
                const file=reference!.file!
                clearReference()
                queueMicrotask(()=>{if(!disposed&&smart()&&intent===next&&!reading&&!active&&!reference&&!hasAudioArea())void attach(file)})
            }
        }else if(next==='separate'&&hasAudioArea()&&(reference||reading||detached))clearReference()
        intent=next
        const route=musicRoute(intent,choice,smartSource(),status)
        engine=route.engine
        mode=route.mode
        d=drafts.get(draftId())??newDraft()
        drafts.set(draftId(),d)
        message()
        expanded=false
        body.scrollTop=0
        displayHistory(false)
        layout()
        if(load)void check()
    }
    function toggleSettings() {
        expanded=!expanded
        layout()
        if(expanded&&d.custom)body.scrollTop=body.scrollHeight
    }
    fillLyrics.onclick=()=>{
        const lyrics=canvasSong?.lyrics
        if(!lyrics||fillLyrics.hidden||fillLyrics.disabled)return
        const field=hasLyrics()?words:text
        if(field.value){message('请先清空当前输入框，再填入原歌词。');field.focus();return}
        if(lyrics.length>field.maxLength){message('原歌词超过输入上限，请从歌曲资料中选取需要的段落。');return}
        field.value=lyrics
        field.dispatchEvent(new Event('input'))
        field.focus()
        field.select()
    }
    operation.onchange=()=>{
        const slot=operation.selectedOptions[0]?.dataset.slot as StudioAction|undefined
        if(!slot)return
        const route=musicMenuRoute(slot,choice)
        if(!route)return
        const to=route.switchTo
        if(to){
            const provider=choice,original=project
            syncSubAction(!!reference||hasAudioArea())
            const title=musicSlots.find(([id])=>id===slot)![1]
            confirmMusicSwitch(element,title,to,()=>{
                if(disposed||project!==original||choice!==provider||active||importing||reading)return
                options.chooseMusic?.(to)
                musicChanged()
                if(choice!==to)return
                open(route.action)
                element.dispatchEvent(new Event('change'))
            })
            return
        }
        open(route.action==='add-part'&&!reference&&!hasAudioArea()?'stem':route.action)
    }
    subAction.onchange=()=>open(subAction.value as StudioAction)
    for(const slot of all('[data-separator]'))slot.onclick=()=>{
        preference=slot.dataset.separator as StemChoice
        detected=[]
        message()
        update()
    }
    picker.onchange = () => {const file=picker.files?.[0]; if (file) void attach(file)}
    other.oninput = () => {d.other = other.value;update()}
    text.oninput = () => {
        songFields(d).prompt.edit()
        d.text = text.value
        if(adding()&&!d.picked&&!d.other.trim()){
            const inferred=requestsVocalPart(d.text)?'Vocals':draft(mode).instrument
            if(inferred!==d.instrument){d.instrument=inferred;layout();return}
        }
        update()
    }
    words.oninput=()=>{songFields(d).words.edit();d.lyrics=words.value;update()}
    whole.onchange=()=>{d.whole=whole.checked;update()}
    tail.onchange=()=>{d.bars=0;update()}
    length.onchange = () => {
        d.bars = 0
        d.length = Number.isFinite(length.valueAsNumber) ? Math.max(.1,Math.min(300,length.valueAsNumber)) : standaloneSong()?0:10
        length.value = d.length?String(d.length):''
        update()
    }
    for (const chip of ['Warm', 'Acoustic', 'Syncopated', 'Minimal', 'Vintage', 'Wide stereo']) {
        const el = document.createElement('button')
        el.type = 'button'
        el.textContent = chip
        el.onclick = () => {
            d.text = text.value = [d.text.trim(),chip].filter(Boolean).join(', ').slice(0,text.maxLength)
            text.focus()
            update()
        }
        get('.fg-suggestions').append(el)
    }
    element.onclick = event => {
        const control = (event.target as Element).closest<HTMLButtonElement>('button')
        if (!control || control.disabled) return
        const {g, instr, style, bars, part} = control.dataset
        if(control.dataset.engine){
            const id=control.dataset.engine as ModeChoice
            if(options.music?.()!==id)options.chooseMusic?.(id)
            musicChanged()
            return
        }
        if(control.dataset.intent&&smart()){
            open(control.dataset.intent as StudioAction)
            element.dispatchEvent(new Event('change'))
            return
        }
        if(g==='vocal'||g==='instrumental'){d.instrumental=g==='instrumental';layout();return}
        if(part){
            if(chosen.has(part))chosen.delete(part)
            else chosen.add(part)
            update()
            return
        }
        if (instr) {
            d.instrument=instr
            d.picked=true
            if(instr==='Vocals'&&adding())d.custom=true
            layout()
        }
        else if (bars) {
            if(selection.end>selection.start&&!useRelative(useSource()))options.adjustArea(Number(bars))
            else {
                d.bars=Number(bars)
                if(standaloneSong())d.length=0
                update()
            }
        }
        else if (style) {d.style = Number(style);layout()}
        else switch (g) {
            case 'lock-melody':void lockMelody().catch(e=>message(errorText(e)));break
            case 'hum':{
                const file=reference?.file
                open('hum')
                if(file&&!hasAudioArea())void attach(file)
                break
            }
            case 'info': get('.fg-info').hidden = !get('.fg-info').hidden;break
            case 'models': options.models();break
            case 'history': displayHistory(true);break
            case 'back': displayHistory(false);break
            case 'close': stop();options.close();break
            case 'hifi': hifi = !hifi;update();break
            case 'custom': case 'styles':
                d.custom = g === 'custom';expanded = false;layout();body.scrollTop = 0
                if (d.custom) text.focus()
                break
            case 'settings': toggleSettings();break
            case 'free-song': options.adjustArea(0);break
            case 'browse': picker.click();break
            case 'all-parts': {
                const list=separationFor(useSource()).parts
                const reset=chosen.size===list.length
                chosen.clear()
                if(!reset)for(const name of list)chosen.add(name)
                update()
                break
            }
            case 'detected':
                chosen.clear()
                for(const name of detected)chosen.add(name)
                detected=[]
                message('已选中上次检出的声部，确认后再导入。')
                update()
                break
            case 'clip': void attach();break
            case 'detach': clearReference();detached=true;message();update();break
            case 'submit': if (active) cancel(); else void generate().catch(e=>message(errorText(e)));break
        }
    }
    element.onkeydown = event => {
        event.stopPropagation()
        if (event.key === 'Escape') {
            if (!get('.fg-info').hidden) get('.fg-info').hidden = true
            else if (!results.hidden) displayHistory(false)
            else {stop();options.close()}
        }
    }
    function refresh(s: SimpleSelection,main=false,source?:SongInfo|null) {
        if (disposed) return
        const next = service.hasProfile ? service.project : undefined
        if(source!==undefined||project!==next)canvasSong=source??undefined
        const cleared=selection.end>selection.start&&s.end<=s.start
        const free=main&&intent!=='song-gen'&&cleared&&
            !active&&!importing&&!reading&&results.hidden&&(!reference||!!reference.range)
        // Keep the brief, lyrics and vocal choice. A previous range or length
        // must not reappear when switching back to another provider's draft.
        if(cleared){
            for(const [id,form] of drafts){
                if(id.endsWith('/song-gen'))Object.assign(form,{length:0,bars:0,whole:false})
            }
            if(mode==='song-gen'){length.value='';whole.checked=false}
        }
        const changed=!sameArea(s,selection)
        if (changed){
            invalidate()
            preference='auto'
            if(lyriaLyrics()&&!active){d.lyrics='';words.value=''}
            if(reference?.range||reading||mode==='separate'||mode==='inspire'||s.end>s.start)clearReference()
            if(!reference){detached=false;detected=[]}
            if(!active)message()
        }
        selection = {...s}
        if(changed&&!results.hidden&&project===next)refreshDestinations.forEach(refresh=>refresh())
        if (project !== next) {
            recovery?.remove();recovery=undefined
            refreshDestinations=[]
            invalidate()
            preference='auto'
            project = next
            cancel()
            clearReference()
            cut = undefined
            takes.length = 0
            deliveryNote()
            serial = 0
            drafts.clear()
            d = newDraft()
            drafts.set(draftId(),d)
            message()
            displayHistory(false)
            get('.fg-takes').replaceChildren()
            layout()
        } else if(free)open('song-gen',false)
        else if (element.getClientRects().length) update()
        else syncSongDraft()
    }
    async function prepareAction(action:StudioAction,prompt:string,request=prompt,parts:string[]=[],direct?:DirectCreation,stemChoice?:StemChoice) {
        if(active||importing||reading||pictureChoice)throw Error('请先等当前任务结束。')
        if(!direct?.pictureSpan)return prepare(action,prompt,request,parts,direct,stemChoice)
        // Keep the shared generation history and insertion logic, but never write
        // a film prompt or a provider preference into the composer's song draft.
        const previous={choice,intent}
        pictureChoice=action==='sample'?'lyria':direct.music??'lyria'
        try{
            choice=pictureChoice
            engine=choice==='mureka'?'mureka':'lyria'
            syncModes()
            return await prepare(action,prompt,request,parts,{...direct,music:pictureChoice})
        }finally{
            pictureChoice=undefined
            if(!disposed){
                choice=previous.choice
                engine=choice==='mureka'?'mureka':'lyria'
                syncModes()
                open(previous.intent,false)
                musicChanged()
            }
        }
    }
    async function prepare(action:StudioAction,prompt:string,request:string,parts:string[],direct?:DirectCreation,stemChoice?:StemChoice){
        const original=project,origin={...selection},startChoice=choice
        const validate=()=>{
            direct?.signal.throwIfAborted()
            if(disposed||!original||original!==project||!service.hasProfile||service.project!==original||
                !sameArea(origin,options.currentArea())||intent!==action||startChoice!==choice||!options.canEdit()||direct&&!direct.current())throw Error('工程或选区已变化，请核对后再创建。')
        }
        if(direct?.music&&direct.music!==choice)throw Error('工作台状态已变化，请重新确认。')
        if(action==='separate')preference=direct?.choice??stemChoice??'auto'
        if(direct){
            // A file attached to an earlier sidebar draft was never selected for this request.
            clearReference()
            open(action,false)
            await check()
            validate()
            if(!status)throw Error(statusError||'连接生成服务失败，请检查网络。')
            if(adaptive()){
                const input=smartSource()
                if(input?.range&&musicRoute(action,choice,input,status).inspect){
                    direct.progress?.('正在本机预判人声…')
                    await inspect(input,direct.signal)
                    validate()
                    const verified=smartSource()
                    if(!verified?.file)throw Error(verified?.blocked||'选区已变更，未提交。请核对后重试。')
                    update()
                }
            }
            if(active||importing||reading||reference)throw Error('工作台状态已变化，请重新确认。')
            if(action==='separate'){
                const choice=preference
                const route=await getSeparationOptions(choice)
                validate()
                if(choice!==preference||active||importing||reading||reference||detached)
                    throw Error('工作台状态已变化，请重新确认。')
                if(route.blocked)throw Error(route.blocked)
                checkSeparation(route,parts,direct.provider)
            }
            else if(usesMureka()){
                if(!status?.mureka?.configured)throw Error('当前账号未开通 Mureka。')
            }
            else if(!status?.configured)throw Error('当前账号未开通 Lyria。')
            if(!capable(mode))throw Error('当前服务暂不支持这项操作。')
        }else if(intent!==action)open(action)
        const kind=mode
        // Keep explicit menu choices separate from free text, e.g. swap Guitar for Keys.
        const infer=(text:string)=>kind==='separate'?requestedSplitParts(text,currentRoute().provider):requestedParts(text)
        const requested=parts.length?parts:infer(request)
        const targets=requested.length?requested:infer(prompt)
        const target=targets.at(0)??'Others'
        const instrument=usesMureka()?murekaParts.find(name=>name===target)??'Instrumental':instruments.find(name=>name===target)??'Others'
        // Seconds or bars in a song brief can describe an intro, a cue or a
        // lyric. Leave those words to the model. Only a selected time span or
        // an explicit workbench length should cut a returned song.
        const lengthBrief=kind==='song-gen'?'':request
        const count=Number(lengthBrief.match(/(\d+)\s*(?:个?小节|bars?\b)/i)?.[1])
        const editLyrics=(usesMureka()||lyriaLyrics())&&kind==='replace'
        const brief=kind==='song-gen'||(smart()||lyriaHum()||lyriaLyrics())&&['hum','lyrics','extend'].includes(action)?splitSongBrief(prompt):{text:prompt,lyrics:''}
        const words=editLyrics?(intent==='lyrics'?brief.lyrics:prompt):kind==='song-gen'||usesMureka()||lyriaHum()?brief.lyrics:''
        if(words.length>(kind==='extend'||editLyrics?3000:5000))throw Error('歌词超出长度限制，请缩短后再试。')
        if(usesMureka()&&!editLyrics&&!words&&brief.text.length>1024)throw Error('请将创作描述缩短至 1024 字以内。')
        const previousDraft=d
        const prepared=d={...newDraft(),picked:!!parts.length,custom:true,text:editLyrics?'':lyriaHum()?brief.text.slice(0,5000):usesMureka()?brief.text.slice(0,1024):kind==='song-gen'?brief.text:prompt.slice(0,12000),
            instrument:backing()?'Instrumental':instrument,lyrics:words,
            instrumental:(kind==='song-gen'||usesMureka()&&kind==='inspire')&&target==='Instrumental',
            other:instrument!=='Others'?'':target==='Others'?(hasPreset()?'Instrumental':''):target,
            bars:variableLength()||kind==='extend'?Math.min(128,count||0):0}
        // Direct requests are based exclusively on the submitted bar input.
        // Opening a form, however, keeps its existing lyrics and edit ownership.
        if(kind==='song-gen'){
            if(direct||pictureChoice){
                songFields(d).prompt.edit()
                songFields(d).words.edit()
            }else if(!words && intent==='song-gen'){
                d.lyrics=previousDraft.lyrics
                songFields(d).words=songFields(previousDraft).words
            }
        }
        drafts.set(draftId(),d)
        if(selection.end>selection.start&&(selection.trackId||selection.clipId)){
            if(kind==='replace'||kind==='separate'||kind==='inspire'||reference?.range&&!sameArea(reference.range,selection))clearReference()
            if(editing()&&kind!=='replace'&&!useSource())await attach()
        }
        if(direct)validate()
        if(disposed||mode!==kind||d!==prepared){
            if(direct)throw Error('生成设置已变化，请重新确认。')
            return
        }
        if(kind==='separate'&&(targets.length||stemChoice)){
            chosen.clear()
            for(const part of targets)chosen.add(part)
        }
        const seconds=requestedSeconds(lengthBrief,kind,useSource()?.duration)
        if(seconds!==undefined){d.length=seconds;d.bars=0}
        if(kind==='replace'&&!useSource()?.window){
            const range=request.match(/(\d+(?:\.\d+)?)\s*秒?\s*(?:到|至|[-–~～]|to)\s*(\d+(?:\.\d+)?)\s*(?:秒|s\b|seconds?\b)/i)
            if(range){from.value=range[1];to.value=range[2]}
        }
        layout()
        const source=useSource()
        if((editing()||backing())&&!source){
            if(output.hidden)message('请先在轨道上框选音频，或在生成设置中选择参考音源。')
            if(direct)throw Error(output.textContent!)
            return
        }
        if(!direct){
            message(source?.window?'':'已带入创作指令，点击下方按钮提交。')
            return
        }
        if(source?.blocked)throw Error(source.blocked)
        if(source&&(!source.range||!sameArea(source.range,selection)))throw Error('音源已变化，请重新选择。')
        if(!usesMureka()&&kind==='replace'&&scoreLock.checked!==direct.scoreLock)throw Error('重绘设置已变化，请核对后再创建。')
        if(kind==='separate'){
            checkSeparation(separationFor(source),parts,direct.provider)
            if(parts.some(part=>!chosen.has(part)))throw Error('可分离的声部已变化，请重新选择。')
        }
        if(usesMureka()){
            const issue=murekaIssue(kind,source?.window?.length??source?.duration)
            if(issue)throw Error(issue)
        }
        if(lyriaHum()&&humDurationIssue(source?.duration))throw Error(humDurationIssue(source?.duration))
        if(btn('submit').disabled)throw Error(get('.fg-instruments').hidden?'请先填写创作描述。':'请选择乐器或填写创作描述。')
        message()
        direct.signal.addEventListener('abort',cancel,{once:true})
        try{
            const placed=await generate(direct)
            direct.signal.throwIfAborted()
            if(!placed)throw Error(output.textContent||'音频未加入工程，请查看生成记录。')
        }finally{direct.signal.removeEventListener('abort',cancel)}
    }
    const playback = service.engine.isPlaying.subscribe(state => {if (state.getValue()) stop()})
    refresh(selection)
    return {
        element, open, refresh, cancel, musicChanged, get operation(){return intent}, hide:stop,prepareAction,acceptAudio,refreshStatus:check,
        getSeparationOptions,scoreLock,get working(){return !!active||importing||reading},
        history(){displayHistory(true);if(!takes.length)get('.fg-takes').textContent='还没有生成记录。'},
        settings(){expanded=true;layout()},
        fromSelection(){
            if(active || importing)throw Error('请先等当前任务结束。')
            clearReference()
            void attach()
        },
        preparePrompt(prompt:string) {return prepareAction('stem',prompt)},
        dispose() {
            disposed = true
            recovery?.remove();recovery=undefined
            thumbnails.disconnect()
            statusCheck?.abort()
            active?.abort()
            active = undefined
            invalidate()
            clearReference()
            stop()
            songPanel.stop()
            playback.terminate()
            cut = undefined
            takes.length = 0
            element.remove()
        }
    }
}
