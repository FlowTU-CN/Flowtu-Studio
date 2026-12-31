import {draftField} from './canvas-draft'
import {dialogueMode} from './ola-dialogue.ts'
import {createOlaPlanner,previewSteps} from './ola-planner.ts'
import {localEdit,localMixer} from './ola-local.ts'
import {requestAssistant} from './studio-api.ts'
import {freeSongPrompt} from './FreeSong'
import type {Project} from '@opendaw/studio-core'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import type {SimpleSelection} from './simple-types'
import type {BeginGeneration} from './GenerationPulse'
import {takeRegion} from './scoring-model'
import {projectExtent} from './work-area'
import {timelinePosition} from './timeline-seek'
import {glyph} from './WorkbenchShell'
import {audioToStudioMidi,createStudioMidiFromPrompt,type StudioMidiResult,type StudioMidiModel} from './StudioMidi'
import {isStudioMidiRevision,prepareMidiRevision,reviseStudioMidi} from './StudioMidiRevision'
import {analyzeStudioHarmony} from './StudioHarmony'
import {applyDawTools,toolSnapshot,wantsDawTools,wantsMidiWrite,type DawPlan} from './StudioDawTools'
import {pickupInfo} from './StudioConductor'
import {isMixRequest,mixSnapshot,prepareMix,type MixPlan} from './StudioMixPlan'
import {scoreContext,studioAction,isWorkbenchCommand} from './StudioActions'
import {NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import './studio-agent.css'
import {liteTracks} from './lite-track-edit'
import {areaBars,areaDescription,barSpan} from './StudioArea'

import {createStudioModels,type Thinking,type Music} from './StudioModels'
import {lyriaAction,requestedParts,requestedSplitParts,requestsVocalPart,selectionAction} from './lyria-actions'
import {createCreationBar} from './StudioCreationBar'
import {specialTask,smartTasks,type StudioAction} from './smart-music'
import {barIntent,namedMusic,smartForm,creationPrompt,murekaModes,murekaForm,isHummingPrompt,lyriaHumIntent,lyriaHumForm,hummingHint,unsupportedMureka,checkSeparation,isAudioMode,needsReference,type DirectCreation,type SeparationOptions} from './studio-creation'
import {sameArea} from './StudioRedraw'
import {watchStudioTarget} from './StudioTarget'
import {PPQN} from '@opendaw/lib-dsp'
import {caption} from './workbench-copy'
import {recallConsole,type MixReceipt} from './producer-controls.mjs'
import {confirmMusicTask,routeProducer,runProducer,type Intent} from './StudioProducer'
import {olaShortcut,olaWorkbench} from './ola-workbench'
import {murekaMode} from './mureka-workbench'
type Turn={role:'user'|'assistant',content:string}
type Plan=DawPlan|MixPlan|{kind:'chat',message:string}|{kind:'lyria',prompt:string,message:string}|({kind:'midi',message:string}&StudioMidiModel)
type API={
    effects:(prompt:string)=>void,chat:(open:boolean)=>void,
    currentArea:()=>SimpleSelection,run:(s:string)=>void,canEdit:()=>boolean,key:()=>string,select:(s:SimpleSelection)=>void,reveal:(id:string)=>void,
    begin:BeginGeneration,recording:()=>boolean,tell:(s:string)=>void,
    prepare:(s:SimpleSelection,text:string,kind:StudioAction,request:string,parts:string[],options:DirectCreation)=>Promise<void>,
    scoreLock:HTMLInputElement,separation:(choice?:SeparationOptions['choice'])=>Promise<SeparationOptions>,history:()=>void,edit:()=>void,
    settings:(kind:StudioAction,prompt:string,parts:string[],choice?:SeparationOptions['choice'],olaMusic?:Music)=>Promise<void>,
    musicChanged:(id:Music)=>void
}
const prompts=[
    ['写 MIDI','按工程和弦写两小节 MIDI 贝斯，节奏带一点切分。'],
    ['配贝斯','帮我配一段贝斯'],
    ['配和声','根据选中的主旋律，配一段 MIDI 和声'],
    ['分析和弦','分析这段的和弦、调性和速度'],
    ['轨道混音','把选中轨道的推子降低 2 dB，挂一个轻微的压缩器。']
]

// An instrument extracted from an audio selection is a stem. Leave explicit
// Lyria edits and MIDI commands alone. The bar resolves actual parts against
// the active separator before the user confirms the request.
export function agentSelectionAction(text:string,occupiedAudio:boolean,wantMidi:boolean,revision:boolean){
    const kind=selectionAction(text,occupiedAudio,wantMidi,revision)
    if(!occupiedAudio||wantMidi||/\blyria(?:\s*[-.]?\d+)?\b/i.test(text))return kind
    if(kind==='isolate'||(!kind&&/\b(?:extract|separate)\b/i.test(text))){
        if(!/旋律|和弦|节拍|速度|melody|chords?|tempo/i.test(text)&&requestedSplitParts(text,'Mureka').length)return 'separate'
    }
    return kind
}

function onAudio(p:Project,area:SimpleSelection){
    if(area.placement||!(area.end>area.start))return false
    if(area.clipId)return takeRegion(p,area.clipId) instanceof AudioRegionBoxAdapter
    return !!area.trackId&&liteTracks(p).some(r=>r.id===area.trackId&&
        r.clips.some(c=>c.start<area.end&&c.end>area.start&&c.region instanceof AudioRegionBoxAdapter))
}

export function createStudioAgent(service:StudioService,api:API){
    const element=document.createElement('section')
    element.className='ft-agent'
    element.ariaLabel='FlowTU 创作助手'
    const box=document.createElement('section')
    box.className='ft-ola'
    box.id='ft-ola'
    box.ariaLabel='OLA'
    box.hidden=true
    box.innerHTML=`
        <div class="fa-top"><strong>OLA</strong><button type="button" class="fa-clear">清空对话</button><button type="button" class="fa-close" aria-label="收起对话">×</button></div>
        <div class="fa-chat-tools"><div class="fa-chat-model"></div><button class="fa-config" type="button">${glyph('sliders')}模型与账号</button></div>
        <div class="fa-welcome">${glyph('dialogue')}<span>想在这个工程里做什么？</span></div>
        <div class="fa-turns" role="log" aria-label="OLA"></div>
        <div class="fa-prompts"></div>
        <form class="fa-chat-form">
          <div class="fa-scope">${glyph('clip')}<span></span></div>
          <textarea rows="3" maxlength="1800" aria-label="给 OLA 发送消息" placeholder="给 OLA 发送消息"></textarea>
          <button type="submit" class="fa-chat-send" aria-label="发送">${glyph('send')}</button>
        </form>`
    element.innerHTML=`
      <div class="fa-area" hidden role="group" aria-label="选区操作">
        <div><strong></strong><span></span></div>
        <section>${areaBars.map(n=>`<button data-area="${n}" type="button">${n} 小节</button>`).join('')}</section>
        <section><button data-area="loop" type="button">循环</button><button data-area="agent-midi" type="button">生成 MIDI</button>
        <button data-area="agent-replace" type="button" hidden>局部重绘</button><button data-area="agent-stem" type="button">生成音频</button><button data-area="0" type="button">取消选区</button></section>
      </div>
      <div class="fa-hints"><button class="fa-target" type="button" aria-expanded="false">${glyph('clip')}<span></span>${glyph('down')}</button></div>
      <div class="fa-cost" hidden><label class="fa-lock" hidden><input type="checkbox">跟随和弦与节拍</label><span aria-live="polite"></span></div>
      <form>
        <button class="fa-mode" type="button" aria-haspopup="menu" aria-expanded="false"></button>
        <button class="fa-part" type="button" aria-haspopup="menu" aria-expanded="false"></button>
        <input class="fa-prompt" aria-label="创作指令" maxlength="1800" autocomplete="off" spellcheck="false">
        <div class="fa-models"></div>
        <button class="fa-send" title="创建 · 回车" aria-label="创建" type="submit">${glyph('spark')}<span>创建</span></button>
      </form>
      <div class="fa-picker" role="menu" hidden></div>
      <div class="fa-choices" role="menu" hidden></div>
      <button class="fa-fold" type="button" aria-label="收起创作助手" title="收起创作助手">${glyph('down')}</button>`
    const get=<T extends HTMLElement=HTMLElement>(sel:string)=>element.querySelector<T>(sel)!
    const input=get<HTMLInputElement>('.fa-prompt'),target=get<HTMLButtonElement>('.fa-target'),hints=get('.fa-hints')
    const chat=<T extends HTMLElement=HTMLElement>(sel:string)=>box.querySelector<T>(sel)!
    const turns=chat('.fa-turns'),chatInput=chat<HTMLTextAreaElement>('textarea'),chatForm=chat<HTMLFormElement>('form')
    const chatSend=chat<HTMLButtonElement>('.fa-chat-send'),clear=chat<HTMLButtonElement>('.fa-clear')
    const send=get<HTMLButtonElement>('.fa-send'),form=get<HTMLFormElement>('form')
    const musicInput=input,fold=get('.fa-fold')
    const controller=new AbortController()
    // OLA owns the conversation. The creation bar has no chat transcript and
    // only shares the live project and selection with the assistant.
    let job:AbortController|undefined, musicJob:AbortController|undefined
    let lastMidi:string|undefined,barMidi:string|undefined,barVariation=0
    const rewrite=document.createElement('button')
    rewrite.type='button';rewrite.className='fa-rewrite';rewrite.hidden=true
    rewrite.title='结合本轨前后句、其他声部和和弦走向，重绘选区并保留原轨'
    rewrite.textContent='Replace · 局部重绘'
    rewrite.dataset.short='重绘'
    rewrite.onclick=()=>{if(!musicJob)api.run('agent-replace')}
    hints.append(rewrite)
    const score=document.createElement('button')
    score.className='fa-score';score.hidden=true
    score.onclick=()=>api.tell(score.title)
    const revise=document.createElement("button")
    revise.className='fa-revise';revise.textContent="简单一点";revise.hidden=true
    revise.onclick=()=>{if(!musicJob){creation.choose('auto');input.value=caption('简单一点');show()}}
    const models=createStudioModels(element,controller.signal,id=>{
        suggested=undefined
        creation.musicChanged()
        drawTarget()
        api.musicChanged(id)
    },box)
    let project:Project|undefined
    let suggested:{kind:StudioAction,prompt:string,request:string}|undefined
    let canvasPrompt=draftField()
    input.oninput=()=>{suggested=undefined;canvasPrompt.edit()}
    let selection:SimpleSelection={start:0,end:0},contextLabel='',tint='',variation=0,hasMaterial=false
    // Retain only the latest safe audition. Rejected takes stay outside the project graph.
    let lastConsole:MixReceipt=[]
    let audition:HTMLAudioElement|undefined
    function clearAudition(){
        if(!audition)return
        audition.pause();URL.revokeObjectURL(audition.src);audition.remove();audition=undefined
    }
    const planner=createOlaPlanner()
    let discardProposal:(()=>void)|undefined
    function resetPlanner(){
        discardProposal?.()
        planner.clear()
    }
    const history:(Turn&{provider:Thinking})[]=[]
    const areaMenu=get('.fa-area')
    function setArea(open:boolean){
        areaMenu.hidden=!open
        target.setAttribute('aria-expanded',String(open))
    }
    function dismissMenus(){
        setArea(false)
        creation.close()
        models.closeMenu()
    }
    let dismissed:AbortController|undefined
    function setChat(open:boolean){
        if(box.hidden===!open)return
        dismissMenus()
        box.hidden=!open
        dismissed=open?undefined:job
        if(open){
            turns.scrollTop=turns.scrollHeight
            chatInput.focus({preventScroll:true})
        }
    }
    function showReply(){
        if(box.hidden&&(!job||dismissed!==job))api.chat(true)
        turns.scrollTop=turns.scrollHeight
    }
    const isBarCommand=(text:string)=>isWorkbenchCommand(text)||isMixRequest(text)||wantsDawTools(text)||
        /^(?:请|帮我|请帮我)?(?:识别|分析|校准|匹配音色|按乐器拆分|打开|撤销|重做|保存工程|剪切|剪开|移动音轨|删除音轨)|转(?:成|为|换为)?\s*midi|提取旋律|to midi/i.test(text)
    const freeSong=(text:string)=>freeSongPrompt(text)&&!wantsMidiWrite(text)&&!isBarCommand(text)
    const creation=createCreationBar(element,controller.signal,{freeSong,
        scoreLock:api.scoreLock,separation:api.separation,music:()=>models.music,
        ready:()=>dismissMenus(),effects:api.effects,history:api.history,clearDraft:models.clearDraft,
        details:kind=>{
            if(kind==='hum'&&creation.lyriaHum)models.preferForDraft('lyria')
            void api.settings(kind,creationPrompt(kind,creation.parts,input.value,models.music),creation.parts,
                kind==='separate'?creation.split?.choice??'auto':undefined).catch(creationError)
        }
    })
    const originalSend=send.innerHTML
    function drawTarget(){
        const span=target.querySelector('span')!
        const ranged=selection.end>selection.start
        const info=ranged&&project?areaDescription(project,selection):undefined
        const occupied=ranged&&hasMaterial
        const canRedraw=occupied&&models.music!=='mureka'
        rewrite.hidden=!canRedraw
        get('[data-area="agent-replace"]').hidden=!canRedraw
        const name=selection.placement==='footer'?'新轨':contextLabel||'全局'
        const label=info?'选区 '+info.time+' · '+info.length:'播放头'
        if(span.textContent!==label)span.textContent=label
        const scope=chat('.fa-scope span')
        if(scope.textContent!==label)scope.textContent=label
        target.dataset.active=String(ranged)
        target.style.setProperty('--part',ranged?tint||'#efb573':'#aaa')
        target.title=info?name+' · '+label+' · 调整选区、循环或生成':'从播放头开始，选择小节数'
        const heading=areaMenu.querySelector('strong')!
        const hasName=!!info&&selection.placement!=='footer'&&!!contextLabel
        heading.toggleAttribute('data-user-name',hasName)
        heading.textContent=info?name:'从播放头开始'
        areaMenu.querySelector('span')!.textContent=info?info.time:'选择长度'
        for (const button of areaMenu.querySelectorAll<HTMLButtonElement>('button[data-area]')){
            const action=button.dataset.area!
            if(Number(action)>0)button.setAttribute('aria-pressed',String(Number(action)===info?.bars))
            else button.disabled=!info||!!musicJob
            if(action==='loop')button.textContent=project?.timelineBox.loopArea.enabled.getValue()?'关闭循环':'循环选区'
        }
    }
    function refresh(p:Project|undefined,s:SimpleSelection,label='',color='',occupied=!!s.clipId,hasAudio=!!p&&onAudio(p,s),originalPrompt?:string){
        hasMaterial=occupied
        if(p!==project){
            resetPlanner();abortAll();suggested=undefined;job=musicJob=undefined
            barMidi=undefined;barVariation=0;score.textContent=score.title=''
            creation.choose('auto');busy(false);musicBusy(false)
            canvasPrompt=draftField()
            project=p;lastMidi=undefined;revise.hidden=score.hidden=true;clearAudition();lastConsole=[];history.length=0;turns.replaceChildren();chatInput.value='';input.value='';variation=0;dismissMenus()
        }
        const changed=!sameArea(s,selection)
        if(changed)setArea(false)
        const recent=!!barMidi&&barMidi===s.clipId
        score.hidden=!recent||!score.textContent
        revise.hidden=!recent
        hints.classList.toggle('fa-recent',recent)
        selection={...s};contextLabel=label;tint=color;drawTarget()
        const prompt=canvasPrompt.sync(input.value,originalPrompt?.replace(/[\r\n]+/g,' '),input.maxLength)
        if(input.value!==prompt)input.value=prompt
        creation.target(occupied&&s.end>s.start,changed,hasAudio,s.end>s.start)
    }
    function say(role:Turn['role'],content:string,editId?:string,provider:Thinking=models.thinking){
        const row=document.createElement('div')
        row.className='fa-'+role
        row.textContent=content
        if(editId){
            const edit=document.createElement('button')
            edit.textContent='编辑音符 ↗'
            edit.onclick=()=>{
                if(!project)return
                const clip=takeRegion(project,editId)
                if(!clip){api.tell('这个片段已移除。');return}
                api.select({clipId:editId,start:project.tempoMap.ppqnToSeconds(clip.position),end:project.tempoMap.ppqnToSeconds(clip.complete)})
                dismissMenus();api.edit()
            }
            row.append(edit)
        }
        turns.append(row);history.push({role,content,provider})
        if(history.length>24){if(audition&&turns.firstElementChild?.contains(audition))clearAudition();history.shift();turns.firstElementChild?.remove()}
        turns.scrollTop=turns.scrollHeight
        return row
    }
    function abortAll(){
        discardProposal?.()
        job?.abort()
        musicJob?.abort()
    }
    function busy(on:boolean){
        box.setAttribute('aria-busy',String(on))
        chatInput.readOnly=clear.disabled=on
        chatSend.innerHTML=on?'<i></i>':glyph('send')
        chatSend.ariaLabel=on?'取消任务':'发送'
        models.busy(on,'thinking')
    }
    function musicBusy(on:boolean){
        element.setAttribute('aria-busy',String(on))
        send.innerHTML=on?'<i></i><span>取消</span>':originalSend
        send.title=on?'取消任务':'创建 · 回车';send.ariaLabel=on?'取消任务':'创建'
        if(on)creation.close()
        creation.busy(on);models.busy(on,'music')
    }
    function show(){
        element.classList.remove('fa-small')
        fold.ariaLabel=fold.title=caption('收起创作助手')
        input.focus()
    }
    function preset(type:'midi'|'audio'|'replace',text:string){
        if(musicJob)return
        suggested=undefined;dismissMenus()
        if(type==='replace'&&models.music==='mureka'){api.tell('局部重绘请在音乐工作台选择 Lyria。');return}
        creation.choose(type==='audio'?'stem':type)
        if(text)input.value=text
        show();input.select()
    }
    function added(result:StudioMidiResult,summary='',source:'ola'|'bar'='ola'){
        const message=[summary,result.message].filter(Boolean).join('\n')
        if(source==='ola'){
            lastMidi=result.selection.clipId
            chatInput.blur()
            say('assistant',message,result.selection.clipId)
        }else{
            if(result.selection.clipId!==barMidi){
                score.textContent=summary.split(' · ').slice(0,2).join(' · ').replace(/调性 |工程 /g,'')
                score.title=summary
            }
            barMidi=result.selection.clipId
            revise.hidden=!barMidi
            input.blur()
        }
        api.select(result.selection)
        const id=result.selection.trackId!
        requestAnimationFrame(()=>{if(!controller.signal.aborted)api.reveal(id)})
        api.tell(message)
        dismissMenus()
    }
    function creationError(error:unknown){
        api.tell(error instanceof Error?error.message:'操作失败，请重试。')
    }
    const handleError=(error:unknown,provider:Thinking=models.thinking)=>{
        const message=error instanceof Error ? error.message : '操作失败，请重试。'
        say('assistant',message,undefined,provider);showReply()
    }
    const protect=(p:Project,origin:SimpleSelection,signal:AbortSignal)=>watchStudioTarget(p,origin,api.currentArea,
        ()=>!signal.aborted&&project===p&&service.hasProfile&&service.project===p&&api.canEdit()&&!api.recording())
    async function transcribe(area:SimpleSelection){
        if(!project||job||!api.canEdit()||api.recording())return
        if(!area.clipId)return api.tell('请先点选一段单旋律音频。')
        const task=job=new AbortController()
        busy(true)
        const finish=api.begin(area,'正在提取 MIDI 旋律')
        const guard=protect(project,area,task.signal)
        try{
            const result=await audioToStudioMidi(service,area.clipId,task.signal,area,guard.valid)
            if(!task.signal.aborted)added(result)
        }catch(e){if(!task.signal.aborted)handleError(e)}
        finally{guard.terminate();finish();if(job===task){job=undefined;busy(false)}}
    }
    async function createAudio(p:Project,kind:StudioAction,text:string){
        if(models.needsChoice)return api.tell('Suno 暂不可用，请先在音乐菜单重新选择模型。')
        const area={...selection},parts=specialTask(kind)?[]:creation.parts
        if(!sameArea(area,api.currentArea()))return api.tell('选区已变更，请核对后重新提交。')
        const split=creation.split
        const completed=new Set<string>()
        const selected=models.music
        const lyriaHum=kind==='hum'&&selected==='lyria'
        let melodyReview='',redrawResult=''
        if(selected==='flowtu'||lyriaHum||kind==='lyrics'&&selected==='lyria'||kind==='backing'&&selected==='mureka'){
            const source=specialTask(kind)?onAudio(p,area):hasMaterial
            if(lyriaHum?lyriaHumForm(source,text):smartForm(kind,source)){
                // A missing source opens the same operation with an upload slot.
                // Lyric edits are reviewed before changing any words.
                dismissMenus()
                try{await api.settings(kind,text,parts)}catch(error){creationError(error)}
                return
            }
        }else if(specialTask(kind)){
            return api.tell('工作台状态已变化，请重新确认。')
        }else if(selected==='mureka'){
            if(!murekaModes.includes(kind))return api.tell(unsupportedMureka)
            // Form-based operations are drafts only. Even if the source or lyric is
            // missing, open the correct editor without charging for a text-only song.
            if(murekaForm(kind)){
                dismissMenus()
                try{await api.settings(kind,text,parts)}catch(error){creationError(error)}
                return
            }
        }else if(kind!=='separate'&&kind!=='arrange'&&needsReference(kind)&&isHummingPrompt(text)&&
            !(kind==='add-part'&&(parts[0]==='Vocals'||requestsVocalPart(text))))return api.tell(hummingHint)
        if(needsReference(kind)&&(!hasMaterial||area.end<=area.start)){
            api.tell('请先在要编辑的轨道上框选一段音乐。');return
        }
        if(kind==='separate'){
            if(!split){api.tell('正在检查分轨服务，请稍候。');return}
            try{checkSeparation(split,parts,split.provider)}
            catch(error){api.tell((error as Error).message);return}
        }else if(!text&&!specialTask(kind)){
            api.tell(kind==='swap'?'请选择原乐器，再描述新的音色。':'请描述想要的音乐，或选择乐器。');show();return
        }
        const label=specialTask(kind)?smartTasks[kind][0]:selected==='mureka'?murekaMode(kind)![1]:lyriaAction(kind,hasMaterial)[0]
        const request=suggested?.kind===kind&&suggested.prompt===input.value?suggested.request:input.value.trim()
        const task=musicJob=new AbortController()
        const guard=protect(p,area,task.signal)
        dismissMenus();musicBusy(true);input.blur()
        try{
            await api.prepare(area,text,kind,request,parts,{signal:task.signal,provider:split?.provider,
                music:kind==='separate'?undefined:selected,
                choice:split?.choice,separated:part=>completed.add(part),
                melodyReview:message=>{melodyReview=message},
                redrawResult:message=>{redrawResult=message},
                progress:phase=>{
                    if(musicJob===task&&!task.signal.aborted)creation.progress(caption(phase))
                },
                scoreLock:api.scoreLock.checked,current:guard.valid})
            if(task.signal.aborted||p!==project)return
            input.value='';suggested=undefined;creation.choose('auto')
            api.tell(label+' · '+(redrawResult||melodyReview|| (kind==='add-part'?'混音已加入新轨，默认静音。请单独试听。':
                '已加入新轨，原轨保持不变。')))
        }catch(error){
            // Refresh stale signatures on failure, but never queue a second paid
            // Lyria request for parts already available in the local history.
            if(kind==='separate'&&musicJob===task&&p===project&&sameArea(area,selection))
                creation.refreshAfterSplitError(completed)
            if(task.signal.aborted||p!==project)return
            creationError(error)
            if(error instanceof Error&&error.message.includes('未开通 Lyria'))models.open('lyria')
            if(error instanceof Error&&error.message.includes('未开通 Mureka'))models.open('mureka')
        }finally{
            guard.terminate()
            if(musicJob===task){musicJob=undefined;musicBusy(false)}
        }
    }

    // No provider history, GPT producer, or editor commands on this path.
    async function submitCreation(){
        if(musicJob){
            musicJob.abort()
            if(isAudioMode(creation.mode)||barIntent(input.value,hasMaterial))
                api.tell('已停止等待，已提交的请求仍可能计费。')
            return
        }
        const p=project,mode=creation.mode
        if(!p||!api.canEdit()||api.recording())return
        const text=creationPrompt(mode,creation.parts,input.value,models.music)
        const named=namedMusic(text)
        if(named==='suno')return api.tell('Suno 暂不可用，请选择其他音乐模型。')
        if(creation.lyriaHum){
            models.preferForDraft('lyria')
            if(mode==='auto')creation.choose('hum')
            return createAudio(p,'hum',text)
        }
        if(isAudioMode(mode))return createAudio(p,mode,text)
        if(!text)return show()
        const occupied=onAudio(p,selection)
        if(mode==='auto'&&isBarCommand(text))return api.tell('请在 OLA 中输入工作台操作或分析指令。')
        const midi=mode==='midi'||wantsMidiWrite(text)||/midi|音符|钢琴卷帘/i.test(text)
        const revision=isStudioMidiRevision(text)
        if(!midi&&!revision){
            if(selection.end<=selection.start&&freeSong(text)){
                if(named)models.preferForDraft(named)
                return createAudio(p,'song-gen',text)
            }
            const intent=barIntent(text,occupied)
            if(intent&&(models.music==='flowtu'||models.music==='lyria'&&intent==='lyrics'||models.music==='mureka'&&intent==='backing'))
                return createAudio(p,intent,text)
            if(isHummingPrompt(text)&&!requestsVocalPart(text)&&!/分析|识别|提取|分离|分轨|拆轨|转写|如何|怎么|不要|不用|别|[?？]/i.test(text)){
                if(models.music==='flowtu'&&named==='mureka')models.preferForDraft('mureka')
                if(models.music==='lyria'||models.music==='flowtu'&&named==='lyria')return api.tell(hummingHint)
                if(models.music==='mureka'){
                    creation.choose('arrange')
                    return createAudio(p,'arrange',text)
                }
            }
        }
        const kind=agentSelectionAction(text,occupied,midi,revision)
        const clip=selection.clipId
        const edit=revision&&!occupied&&(!kind||!!clip&&takeRegion(p,clip) instanceof NoteRegionBoxAdapter)
        if(!edit&&!midi&&(kind||!/贝[斯司]|低音线|bass|钢琴|键盘|旋律|和声|和弦|伴唱|二声部|piano|chords?|harmony|melody/i.test(text))){
            stageMusic(text,text,named??models.music,kind,occupied)
            return
        }
        const origin={...api.currentArea()}
        if(!sameArea(origin,selection))return api.tell('选区已变更，请核对后重新提交。')
        const task=musicJob=new AbortController()
        const guard=protect(p,origin,task.signal)
        let finish:(()=>void)|undefined
        musicBusy(true)
        try{
            const here=p.tempoMap.ppqnToSeconds(timelinePosition(p))
            let area=origin.start===origin.end?{...origin,start:here,end:here}:origin
            if(edit){
                const id=clip&&takeRegion(p,clip) instanceof NoteRegionBoxAdapter?clip:
                    origin.start===origin.end&&(!origin.trackId||liteTracks(p).some(r=>
                        r.id===origin.trackId&&r.clips.some(c=>c.id===barMidi)))?barMidi:undefined
                if(!id)throw Error('请先选中要修改的 MIDI 片段。')
                added(reviseStudioMidi(p,id,text,undefined,area),'','bar')
            }else{
                if(!area.clipId&&area.start===area.end){
                    const at=Math.max(here,p.tempoMap.ppqnToSeconds(pickupInfo(p).first))
                    area={...area,start:at,end:at}
                }
                finish=api.begin(area.end>area.start?area:{...barSpan(p,area.start,1),placement:'footer'},'正在编写 MIDI')
                const harmony=await analyzeStudioHarmony(service,area,task.signal)
                guard.check()
                const result=await createStudioMidiFromPrompt(service,area,text,undefined,barVariation++,task.signal,harmony,guard.valid)
                if(task.signal.aborted||project!==p)return
                added(result,harmony?.summary,'bar')
            }
            input.value='';creation.choose('auto')
        }catch(error){
            if(!task.signal.aborted&&p===project)creationError(error)
        }finally{
            guard.terminate();finish?.()
            if(musicJob===task){musicJob=undefined;musicBusy(false)}
        }
    }

    function stageMusic(text:string,prompt:string,sound:Music,kind:StudioAction|undefined,occupied:boolean){
        const mureka=sound==='mureka',parts=requestedParts(text)
        const action=mureka&&kind==='edit'&&/歌词|lyrics/i.test(text)?'replace':
            mureka&&(kind==='arrange'||/\bremix\b/i.test(text))?'edit':
            kind??(mureka&&(!occupied||!parts.length)||!hasMaterial&&!parts.length?'song-gen':'stem')
        if(mureka&&action!=='backing'&&!murekaModes.includes(action))throw Error(unsupportedMureka)
        if(models.needsChoice)throw Error('请先在音乐菜单选择可用的音乐模型。')
        models.preferForDraft(sound)
        creation.choose(action,action==='separate'?[]:parts.slice(0,1),action==='separate'?text:'')
        musicInput.value=prompt
        suggested={kind:action,prompt:musicInput.value,request:text}
        creation.refresh()
        show()
        api.tell('请核对下方的创作设置后再提交。')
    }
    // An explicit transfer is the only way OLA may populate a creation draft.
    function offerCreation(text:string,prompt:string,sound:Music,kind?:StudioAction){
        const p=project,origin={...selection}
        const row=say('assistant','音乐生成请在底部创作栏确认。')
        const transfer=document.createElement('button')
        transfer.type='button';transfer.textContent='转到创作栏'
        transfer.onclick=()=>{
            if(!p||p!==project||!api.canEdit()||api.recording())return
            if(musicJob||musicInput.value.trim()||creation.mode!=='auto'||creation.parts.length)
                return api.tell('请先处理创作栏中的任务或草稿。')
            if(!sameArea(origin,api.currentArea()))return api.tell('选区已变更，请核对后重新提交。')
            try{
                stageMusic(text,prompt,sound,kind,onAudio(p,origin))
                transfer.remove()
            }catch(error){creationError(error)}
        }
        row.append(transfer)
        showReply()
    }
    async function direct(p:Project,text:string,entered:string,shortcut?:StudioAction):Promise<'done'|'midi'|'other'>{
        const input=chatInput
        const origin={...api.currentArea()}
        if(!sameArea(selection,origin)){api.tell('工程或选区已变化，请核对后再创建。');return 'done'}
        if(!models.ready('gpt')){models.open('gpt');return 'done'}
        const task=job=new AbortController(),signal=task.signal
        const guard=protect(p,origin,signal)
        const progress=(s:string)=>{if(job===task&&!signal.aborted)api.tell(caption(s))}
        const recent=history.filter(t=>t.provider==='gpt').slice(-8)
        const memory=recent.map(t=>t.role+' '+t.content).join('\n').slice(-2000)
        let finish:(()=>void)|undefined
        const release=()=>{
            guard.terminate();finish?.();finish=undefined
            if(job===task){job=undefined;busy(false)}
        }
        let announced=false
        function announce(){
            clearAudition()
            announced=true
            say('user',entered,undefined,'gpt')
            input.value='';input.blur();models.closeMenu()
        }
        busy(true)
        try{
            progress('GPT 正在确认意图与操作范围…')
            const binding=shortcut?undefined:recallConsole(text,lastConsole,mixSnapshot(p))
            const target=binding?{...origin,clipId:undefined,trackId:binding.id}:origin
            const intent:Intent=shortcut?{kind:'workbench',task:shortcut,scope:'focus',protectVoice:true,
                cloud:false,provider:'auto',purpose:''}:await routeProducer(p,target,text,memory,signal,binding)
            guard.check()
            if(intent.cloud)intent.provider=namedMusic(text)??intent.provider
            if(intent.cloud&&(models.needsChoice||intent.provider==='suno'))throw Error('请先在音乐菜单选择可用的音乐模型。')
            if(intent.kind==='midi')return 'midi'
            if(intent.kind==='other')return 'other'
            if(intent.kind==='workbench'){
                const kind=intent.task
                if(kind==='none'||kind==='tempo'||kind==='chords'||kind==='transcribe')throw Error('没有确定音乐操作。')
                const provider=namedMusic(text)??intent.provider
                if(provider==='suno'||models.needsChoice)throw Error('Suno 暂不可用，请在音乐菜单重新选择模型。')
                if(musicJob)throw Error('请先等待正在进行的创作任务结束。')
                const {action,music,parts,direct,prompt}=olaWorkbench(text,kind,provider==='auto'?models.defaultMusic:provider,onAudio(p,origin))
                announce()
                if(action==='separate'){
                    const choice=provider==='mureka'?'Mureka':provider==='lyria'?'Lyria':'auto'
                    const split=await api.separation(choice)
                    guard.check()
                    const targets=requestedSplitParts(text,split.provider)
                    await api.settings(action,text,targets,choice,music)
                    if(!signal.aborted&&p===project)say('assistant','已打开分轨设置，请核对声部后再提交。')
                }else if(direct){
                    const label='Mureka · 新增声部 · '+caption(parts[0])
                    if(!await confirmMusicTask(label,prompt,origin,signal)){
                        if(!signal.aborted){say('assistant','已取消，未提交生成任务。');showReply()}
                        return 'done'
                    }
                    guard.check()
                    if(musicJob)throw Error('请先等待正在进行的创作任务结束。')
                    await api.prepare(origin,prompt,action,text,parts,{music,ola:true,signal,current:guard.valid,
                        scoreLock:api.scoreLock.checked,progress})
                    if(!signal.aborted&&p===project){
                        say('assistant',label+' · 已加入新轨，原轨保持不变。')
                        showReply()
                    }
                }else{
                    await api.settings(action,prompt,parts,undefined,music)
                    if(!signal.aborted&&p===project)say('assistant','已打开音乐工作台，请核对设置后再提交。')
                }
                return 'done'
            }
            if(intent.kind==='analysis'){
                announce();dismissMenus();release()
                if(intent.task==='transcribe')await transcribe(origin)
                else if(intent.task==='tempo')api.run('calibrate-tempo')
                else if(intent.task==='chords')api.run(intent.scope==='project'?'analyze-all-chords':'analyze-chords')
                else api.tell('请指定要分析的音乐信息。')
                return 'done'
            }
            announce()
            if(intent.kind==='advice'){
                const answer=await requestAssistant<Plan>({
                    provider:'gpt',mode:'chat',prompt:text,history:recent.map(({role,content})=>({role,content})),
                    context:{channels:mixSnapshot(p,origin.trackId).map(m=>m.wire),key:api.key(),duration:origin.end-origin.start}
                },signal,'chat')
                guard.check()
                if(answer.kind!=='chat')throw Error('未收到建议。')
                say('assistant',answer.message);showReply()
                return 'done'
            }
            if(origin.end>origin.start&&intent.kind!=='listen')finish=api.begin(origin,'GPT · 制作与复听')
            const result=await runProducer(service,target,text,intent,{signal,binding,valid:guard.valid,check:guard.check,progress,history:memory,
                key:api.key(),ready:models.ready,music:models.defaultMusic})
            if(signal.aborted||p!==project)return 'done'
            if(result.receipt)lastConsole=result.receipt
            if(result.selection){
                lastConsole=[]
                api.select(result.selection)
                const id=result.selection.trackId
                if(id)requestAnimationFrame(()=>{if(p===project)api.reveal(id)})
            }
            say('assistant',result.summary,undefined,'gpt')
            clearAudition()
            if(result.candidate){
                audition=document.createElement('audio')
                audition.controls=true;audition.preload='metadata'
                audition.src=URL.createObjectURL(result.candidate)
                audition.ariaLabel='A/B · B'
                turns.lastElementChild?.append(audition)
            }
            if(result.details){
                const details=document.createElement('details'),title=document.createElement('summary'),content=document.createElement('div')
                title.textContent=caption('听感与实际参数')
                content.textContent=result.details
                details.className='fa-inspection';details.append(title,content)
                turns.lastElementChild?.append(details)
            }
            showReply()
        }catch(e){
            if(!signal.aborted&&p===project){
                if(announced&&!input.value)input.value=entered
                handleError(e,'gpt')
            }
        }finally{release()}
        return 'done'
    }
    // 远端规划只展示经校验的参数。点击应用前持续监控工程、协作版本、选区和会话。
    function propose(p:Project,origin:SimpleSelection,text:string,inventory:ReturnType<typeof toolSnapshot>,
        result:NonNullable<Awaited<ReturnType<typeof planner.plan>>>){
        if(!result.steps){say('assistant',result.advice);showReply();return}
        const plan:DawPlan={kind:'tools',steps:result.steps}
        const row=say('assistant','待确认的编辑方案\n'+previewSteps(plan.steps))
        const apply=document.createElement('button'),cancel=document.createElement('button')
        apply.textContent='应用方案 · 可撤销';cancel.textContent='取消方案'
        const watch=protect(p,origin,controller.signal)
        let closed=false
        function finish(applied=false){
            if(closed)return
            closed=true;window.clearTimeout(expiry);watch.terminate()
            apply.remove();cancel.remove();discardProposal=undefined
            result.receipt(applied)
            if(!applied)row.append(document.createTextNode('\n方案已失效，未执行。'))
        }
        const expiry=window.setTimeout(()=>finish(),12*60_000)
        discardProposal=()=>finish()
        cancel.onclick=()=>finish()
        apply.onclick=()=>{
            if(closed||job)return
            try{
                watch.check()
                const applied=applyDawTools(p,inventory,plan,origin,text,()=>watch.valid()&&result.valid())
                finish(true)
                say('assistant',applied.summary,undefined,'flowtu');showReply()
            }catch(error){finish();handleError(error,'flowtu')}
        }
        row.append(apply,cancel);showReply()
    }
    async function submitOla(){
        if(job){job.abort();return}
        const p=project,input=chatInput,entered=input.value.trim()
        if(!p||!entered||!api.canEdit()||api.recording())return
        const text=[...prompts.map(([,s])=>s),'简单一点'].find(s=>caption(s)===entered)??entered
        const named=namedMusic(text)
        if(named==='suno')return api.tell('Suno 暂不可用，请选择其他音乐模型。')
        const sound=named??models.defaultMusic
        discardProposal?.()
        if(isWorkbenchCommand(text)||localMixer(text)){
            say('user',entered);input.value=''
            try{
                const action=studioAction(p,text,selection.trackId,api.run,service.engine.isPlaying.getValue())
                if(action){say('assistant',action);api.tell(action)}
            }catch(error){handleError(error)}
            return
        }
        // 在任何远端状态检查之前处理完整的本地命令。选区自动化仍走专用工具。
        if(/轨|通道|track/i.test(text)){
            const origin={...api.currentArea()}
            if(!sameArea(selection,origin))return api.tell('选区已变化，请核对后再提交。')
            const local=localEdit(text,mixSnapshot(p,origin.trackId).map(c=>c.wire))
            if(local&&(! (origin.end>origin.start)||local.steps.every(s=>s.op==='rename'||s.op==='color'))){
                const snapshot=toolSnapshot(p,origin,text,true)
                const result=applyDawTools(p,snapshot,local,origin,text,()=>project===p&&service.hasProfile&&
                    service.project===p&&api.canEdit()&&!api.recording()&&sameArea(origin,api.currentArea()))
                say('user',entered);input.value='';models.closeMenu()
                say('assistant',result.summary);showReply()
                return
            }
        }
        const hum=lyriaHumIntent('auto',sound,text)
        const taskHint=hum?'hum':barIntent(text,onAudio(p,selection))
        // 有工程时先让 GPT 区分普通工作台任务和需要复听的制作任务。底部创作栏独立处理。
        const shortcut=models.thinking==='gpt'?olaShortcut(text):undefined
        const producer=models.thinking==='gpt'&&(!!shortcut||liteTracks(p).length>0)
        if(taskHint&&(hum||!producer)){
            say('user',entered);input.value=''
            offerCreation(text,text,hum?'lyria':specialTask(taskHint)?'flowtu':sound,taskHint)
            return
        }
        // 首次打开时等待模型状态，避免把尚未加载的 FlowTU 误判成需要个人密钥。
        if(models.pending){
            const waiting=job=new AbortController(),area={...selection}
            busy(true)
            try{
                await models.waitForStatus(waiting.signal)
            }finally{
                if(job===waiting){job=undefined;busy(false)}
            }
            if(waiting.signal.aborted||p!==project||input.value.trim()!==entered||!api.canEdit()||api.recording())return
            if(!sameArea(selection,area))return api.tell('选区已变更，请核对后重新提交。')
        }
        // 平台模型通过 tools / mix 协议规划多步编辑，不进入需要发送录音的 GPT 复听流程。
        const listen=/^(?:(?:请|帮我|请帮我|麻烦你)\s*)?(?:先听|听一下|听完|复听|试听对比|对比试听|盲听|listen to|listen first)/i.test(text)
        if(models.thinking==='flowtu'&&listen){
            return api.tell('FlowTU 可以根据工程参数编辑和混音。录音复听需要选择支持音频的 GPT 模型。')
        }
        let routed:'done'|'midi'|'other'|undefined
        const writeMidi=wantsMidiWrite(text)
        const tools=models.thinking!=='auto'&&wantsDawTools(text)&&
            !/lyria|suno|mureka|创作.*歌|生成.*(?:音频|歌曲)|录音|转写|分离|配乐|扩写/i.test(text)
        if(!shortcut&&tools&&!(producer&&listen))routed='other'
        else if(!shortcut&&writeMidi&&!(producer&&listen))routed='midi'
        else if(producer&&text&&
            !/^(播放|暂停|停止|撤销|重做|回到开头|play|pause|stop|undo|redo|匹配音色|按乐器拆分)[。!！]?$/i.test(text.trim())){
            routed=await direct(p,text,entered,shortcut)
            if(routed==='done'||job||p!==project||!api.canEdit()||api.recording())return
        }
        const presetMode=routed==='midi'?'midi':undefined
        const at=timelinePosition(p),here=p.tempoMap.ppqnToSeconds(at)
        const origin={...api.currentArea()}
        if(!sameArea(selection,origin)){api.tell('工程或选区已变化，请核对后再创建。');return}
        let area:SimpleSelection=origin.start===origin.end?{...origin,start:here,end:here}:{...origin}
        const provider=models.thinking
        const wantMidi=presetMode==='midi'||/midi|音符|钢琴卷帘/i.test(text)
        const occupiedAudio=onAudio(p,area)
        const revision=!tools&&isStudioMidiRevision(text)
        const kind=tools?undefined:agentSelectionAction(text,occupiedAudio,wantMidi,revision)
        const remote=provider!=='auto'&&!(occupiedAudio&&!wantMidi&&kind==='separate')
        const mixing=remote&&!tools&&!wantMidi&&!presetMode&&isMixRequest(text)
        const mix=mixing?mixSnapshot(p,selection.trackId):undefined
        const wantAudio=routed!=='midi'&&(!!kind||/lyria|mureka|suno|生成.{0,5}音频|音频版|真人演唱|真实录音|人声演唱|演唱版/i.test(text))
        const midiPhrase=!!area.clipId&&takeRegion(p,area.clipId) instanceof NoteRegionBoxAdapter
        const editMidi=revision&&!mixing&&(!presetMode||presetMode==='midi'&&midiPhrase)&&!occupiedAudio&&(!wantAudio||
            midiPhrase&&(kind==='replace'||kind==='isolate')&&!/lyria|mureka|suno|音频|人声|原声/i.test(text))
        let target:ReturnType<typeof prepareMidiRevision>|undefined
        const previous=history.filter(turn=>turn.provider===provider).slice(-10).map(({role,content})=>({role,content}))
        say('user',entered);input.value='';models.closeMenu()
        try{
            if(!editMidi&&/^(?:请|麻烦|帮我)*(?:不要|不用|别|不需要|不想|无需)/.test(text)){
                say('assistant','这次没有改动工程。');showReply();return
            }
            const tool=/^(?:请|帮我|请帮我)?(?:识别|分析)(?:这段|选区|全曲|整个工程)?(?:的)?(?:和声|和弦)[。！!]?$/.test(text)
                ?(/全曲|整个工程/.test(text)?'analyze-all-chords':'analyze-chords')
                :/^(?:请|帮我|请帮我)?(?:自动)?校准(?:速度|节拍|BPM)$/i.test(text)?'calibrate-tempo'
                :/^(?:请|帮我|请帮我)?(?:自动)?匹配音色$/.test(text)?'match-instruments'
                :/^(?:请|帮我|请帮我)?按乐器拆分(?:为?\s*MIDI)?$/i.test(text)?'split-instruments':undefined
            if(tool){input.blur();dismissMenus();api.run(tool);return}
            const action=!tools&&routed!=='midi'&&!mixing&&studioAction(p,text,selection.trackId,api.run,service.engine.isPlaying.getValue())
            if(action){say('assistant',action);input.blur();api.tell(action);dismissMenus();return}
            if(editMidi){
                const id=midiPhrase?area.clipId:
                    area.end===area.start&&(!selection.trackId||liteTracks(p).some(r=>
                        r.id===selection.trackId&&r.clips.some(c=>c.id===lastMidi)))?lastMidi:undefined
                if(!id)throw Error('请先配一段 MIDI，或选中一段 MIDI 再说「简单一点」。')
                if(!remote){added(reviseStudioMidi(p,id,text,undefined,area));return}
                target=prepareMidiRevision(p,id,area)
                area=target.selection
            }
        }catch(e){handleError(e);return}
        if(/转(?:成|为|换为)?\s*midi|提取旋律|to midi/i.test(text)){
            if(!area.clipId||!(takeRegion(p,area.clipId) instanceof AudioRegionBoxAdapter))return handleError(Error('请先选中要转换的音频片段。'))
            return transcribe(area)
        }
        if(remote&&!models.ready(provider)){
            input.value=text;models.open(provider);return
        }
        const task=job=new AbortController()
        busy(true)
        const guard=protect(p,origin,task.signal)
        const timer=window.setTimeout(()=>task.abort('timeout'),90000)
        let finish:(()=>void)|undefined
        try{
            let model:Plan|undefined
            // 本地动作、个人模型、创作和 MIDI 修改优先。闲聊不渲染音频，也不拼工程快照。
            const dialogue=remote&&provider==='flowtu'&&!target&&!wantAudio&&!writeMidi?dialogueMode(text):undefined
            let harmony:Awaited<ReturnType<typeof analyzeStudioHarmony>>|undefined
            if(dialogue){
                if(dialogue==='project'){
                    harmony=await analyzeStudioHarmony(service,area,task.signal)
                    guard.check()
                }
                const advice=await planner.chat(text,harmony?scoreContext(harmony):undefined,task.signal)
                if(task.signal.aborted||project!==p||service.project!==p)return
                if(advice){
                    say('assistant',advice,undefined,'flowtu');showReply()
                    return
                }
            }
            const inspect=!tools&&routed!=='midi'&&!target&&/分析|识别|读取|查看|什么调|多少(?:速度|bpm)|detect|analy[sz]e/i.test(text)&&!/生成|编配|配一|加一|写一|添加|创作/.test(text)
            if(inspect&&/全局|全曲|整首|整个工程|整段工程|全部音轨|全工程|和声轨|和弦轨/.test(text)){
                const end=p.tempoMap.ppqnToSeconds(projectExtent(p).end)
                if(end>0)area={start:0,end}
            }
            const midi=!!target||wantMidi||!wantAudio&&
                /贝[斯司]|低音线|bass|钢琴|键盘|旋律|和声|和弦|伴唱|二声部|piano|chords?|harmony|melody/i.test(text)
            const inventory=tools?toolSnapshot(p,origin,text):undefined
            if(!harmony&&!mixing&&(tools?writeMidi:inspect||midi||remote)){
                if((tools?writeMidi:midi)&&!area.clipId&&area.start===area.end){
                    const at=Math.max(here,p.tempoMap.ppqnToSeconds(pickupInfo(p).first))
                    area={...area,start:at,end:at}
                }
                const pulse=area.end>area.start?area:{...barSpan(p,area.start,1),placement:'footer' as const}
                finish=api.begin(pulse,inspect?'分析速度、调性与和弦':midi?'正在编写 MIDI':'正在准备音乐')
                harmony=await analyzeStudioHarmony(service,area,task.signal)
            }
            if(p!==project||task.signal.aborted||!service.hasProfile||service.project!==p||!api.canEdit()||api.recording())return
            if(!mixing)guard.check()
            if(inspect&&harmony&&!remote){
                say('assistant',harmony.summary+'\n参考声部 · '+(harmony.tracks.join('、')||'仅工程节拍')+
                    (harmony.chords.length?'\n'+harmony.chords.slice(0,48).map(c=>'第 '+Number((1+c.beat).toFixed(2))+' 拍 '+c.name).join('  ·  '):''))
                showReply();return
            }
            if(remote&&inventory&&provider==='flowtu'&&!wantMidi&&!writeMidi){
                const result=await planner.plan(text,inventory,task.signal)
                if(result){
                    try{guard.check();propose(p,origin,text,inventory,result)}
                    catch(error){result.receipt(false);throw error}
                    return
                }
            }
            if(remote){
                const start=Math.round(p.tempoMap.secondsToPPQN(area.start))
                const beat=p.timelineBoxAdapter.signatureTrack
                const musicalTick=Math.max(start,pickupInfo(p).first)
                const context={destination:inventory?.destination,inventory:inventory?.inventory,controls:inventory?.controls,range:inventory?.range,channels:inventory?.channels??mix?.map(m=>m.wire),key:api.key(),bpm:p.tempoMap.getTempoAt(musicalTick),meter:beat.signatureAt(musicalTick).join('/'),
                    duration:area.end-area.start||undefined,bars:Math.max(0,(p.tempoMap.secondsToPPQN(area.end)-musicalTick)/beat.barLengthAt(musicalTick))||undefined}
                const beats=(Math.round(p.tempoMap.secondsToPPQN(area.end))-start)/PPQN.Quarter
                const limit=beats>0?'Fixed selection: '+Number(beats.toFixed(5))+
                    ' quarter beats. Beat 0 is its start. Keep both boundaries even if text or history suggests another length. ':''
                const prompt=text+(harmony?'\n[Selection] '+limit+scoreContext(harmony,false,!!target):'')
                model=await requestAssistant<Plan>({
                    provider,prompt:prompt+(target?.guide(4000-prompt.length)??''),
                    mode:tools?'tools':mixing?'mix':inspect?'chat':midi?'midi':wantAudio?'lyria':'auto',
                    context,history:previous
                },task.signal,'chat')
                if(p!==project || task.signal.aborted || !service.hasProfile || service.project!==p || !api.canEdit() || api.recording())return
            }
            if(!mixing)guard.check()
            if(target){
                if(model?.kind!=='midi')throw Error('模型未返回修改后的音符，原轨未改动。')
                added(target.apply(model),harmony?.summary)
                return
            }
            if(model?.kind==='tools'){
                if(!inventory)throw Error('未请求混音修改。')
                const result=applyDawTools(p,inventory,model,area,text,guard.valid)
                if(result.midi)added(result.midi,result.summary)
                else {say('assistant',result.summary);api.tell(result.summary.split('\n')[0]);showReply()}
                return
            }
            if(model?.kind==='mix'){
                if(!mix)throw Error('未请求混音修改。')
                const plan=prepareMix(p,mix,model.steps)
                say('assistant',model.message)
                turns.lastElementChild?.append(document.createTextNode('\n'+plan.preview))
                const apply=document.createElement('button')
                apply.type='button';apply.textContent='应用混音 · 可撤销'
                apply.onclick=()=>{
                    if(job||p!==project||!service.hasProfile||service.project!==p||!api.canEdit()||api.recording())return
                    try{
                        plan.apply()
                        const message='已应用 '+model.steps.length+' 项混音调整，可一次撤销。'
                        api.tell(message);say('assistant',message)
                    }catch(error){handleError(error)}
                    apply.remove()
                }
                turns.lastElementChild?.append(apply);showReply();turns.scrollTop=turns.scrollHeight
                return
            }
            if(model?.kind==='chat'){say('assistant',model.message);showReply();return}
            if(model?.kind==='midi'||!model&&midi){
                added(await createStudioMidiFromPrompt(service,area,text,model?.kind==='midi'?model:undefined,variation++,task.signal,harmony,guard.valid),harmony?.summary)
            }else{
                input.blur()
                const prompt=model?.kind==='lyria'?model.prompt:text
                if(!sameArea(selection,origin))throw Error('选区已变更，请核对后重新提交。')
                if(!model&&!wantAudio&&!freeSong(text)){
                    say('assistant',models.platformIssue
                        ?models.platformIssue+'当前可使用本机操作、分析与 MIDI 编辑。请在对话模型菜单重新检查。'
                        :'当前为本机模式。需要自由对话时，请在 OLA 对话模型菜单选择 FlowTU。')
                    return
                }
                offerCreation(text,prompt,sound,kind)
            }
        }catch(e){
            if(!task.signal.aborted||task.signal.reason==='timeout'){
                input.value=text
                handleError(task.signal.aborted?Error('模型请求超时。'):e)
            }
        }finally{
            guard.terminate()
            clearTimeout(timer);finish?.()
            if(job===task){job=undefined;busy(false)}
        }
    }
    target.onclick=()=>{
        const open=areaMenu.hidden
        dismissMenus();drawTarget();setArea(open)
    }
    areaMenu.onclick=e=>{
        const action=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-area]')?.dataset.area
        if(!action)return
        setArea(false)
        api.run(/^\d+$/.test(action)?'area-'+action:action)
    }
    for(const host of [element,box])host.addEventListener('pointerdown',e=>{
        const at=e.target as Element
        if(!at.closest('.fa-target,.fa-area'))setArea(false)
        if(!at.closest('.fa-picker,.fa-mode,.fa-part'))creation.close()
        if(!at.closest('.fa-engine,.fa-choices'))models.closeMenu()
    },{signal:controller.signal})
    for(const [label,text] of prompts){
        const b=document.createElement('button')
        b.textContent=label;b.title=text
        if(label==='轨道混音')b.className='fa-remote'
        b.onclick=()=>{if(!job){chatInput.value=caption(text);chatInput.focus()}}
        chat('.fa-prompts').append(b)
    }
    hints.append(score,revise,get('.fa-cost'),fold)
    form.after(hints)
    form.onsubmit=e=>{e.preventDefault();void submitCreation().catch(creationError)}
    chatForm.onsubmit=e=>{e.preventDefault();void submitOla().catch(error=>handleError(error))}
    fold.onclick=()=>{
        dismissMenus()
        const small=element.classList.toggle('fa-small')
        fold.ariaLabel=fold.title=caption(small?'展开创作栏':'收起创作助手')
    }
    chat('.fa-config').onclick=()=>models.open()
    chat('.fa-close').onclick=()=>api.chat(false)
    clear.onclick=()=>{resetPlanner();lastMidi=undefined;variation=0;clearAudition();lastConsole=[];history.length=0;turns.replaceChildren();chatInput.value='';models.closeMenu()}
    for(const host of [element,box])host.onkeydown=e=>{
        e.stopPropagation()
        if(e.isComposing)return
        if(e.target===chatInput&&e.key==='Enter'&&!e.shiftKey){
            e.preventDefault()
            if(!job&&!e.repeat)chatForm.requestSubmit()
            return
        }
        if(e.key==='Escape'){
            const trigger=host.querySelector<HTMLButtonElement>('[aria-haspopup=menu][aria-expanded=true]')
            dismissMenus()
            if(trigger&&!trigger.closest('[hidden]'))trigger.focus()
            else if(host===box)api.chat(false)
            else input.blur()
        }
        const current=e.target as HTMLElement
        const arrow=e.key==='ArrowUp'||e.key==='ArrowDown'
        if(arrow&&current.matches('[aria-haspopup=menu]')&&current.getAttribute('aria-expanded')!=='true')current.click()
        const menu=host.querySelector<HTMLElement>('[role=menu]:not([hidden])')
        if(!menu||!(arrow||e.key==='Home'||e.key==='End')||current===input||current===chatInput)return
        const items=Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'))
        if(items.length){
            e.preventDefault()
            const at=items.findIndex(b=>b===current)
            const next=e.key==='Home'?0:e.key==='End'?items.length-1:at<0?0:at+(e.key==='ArrowUp'?-1:1)
            items[(next+items.length)%items.length].focus()
        }
    }
    window.addEventListener('pointerdown',e=>{if(!element.contains(e.target as Node)&&!box.contains(e.target as Node))dismissMenus()},{capture:true,signal:controller.signal})
    return {element,box,setChat,get needsMusicChoice(){return models.needsChoice},chooseMusic:models.chooseMusic,openModels:()=>models.open(),abort:abortAll,show,preset,refresh,transcribe,
        get working(){return !!job||!!musicJob},
        dispose(){clearAudition();controller.abort();abortAll();box.remove();element.remove()}}
}
