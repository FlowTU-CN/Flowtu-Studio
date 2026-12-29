import {StudioApiError} from './studio-api.ts'
import {glyph} from './WorkbenchShell'
import {caption} from './workbench-copy'
import {formatTimelineTime,getFrameRate,FRAME_RATES,selectFrameRate} from './time-format'
import {timeSettings,setTimeSettings,subscribeTimeSettings} from './time-settings'
import {scoringSpan,stepPicture} from './picture-bounds'
import {videoCueHint} from './StudioVideoCues'
import {analyzeFilm,type FilmSource,type FilmAnalysis} from './StudioFilmAnalysis'
import {filmScope,type FilmMemory,type EffectDraft} from './film-memory'
import {videoFingerprint} from './project-blocks'
import {studioLanguage} from './studio-language'
import {filmDraft,filmTime,fitFilmDraft} from './film-draft'
import type {SimpleSelection} from './simple-types'
import type {ModeChoice} from './smart-music'
import './studio-picture.css'

type Picture=FilmSource & {filmId:string;notes:FilmMemory}
type API={
    effects:(text:string,video:{span:SimpleSelection,parts:FilmAnalysis[],draft:string;settings?:EffectDraft;store:(d:EffectDraft)=>void})=>void,
    filmChanged:(flush:boolean)=>void,
    video:HTMLVideoElement, picture:()=>Picture|undefined, popout:()=>void, dock:()=>void,
    isDetached:()=>boolean, openFile:()=>void, drop:(file:File)=>void, play:()=>void, seek:(s:number)=>void,
    position:()=>number, models:()=>void, tell:(message:string)=>void,
    area:()=>SimpleSelection, changed:()=>void, canEdit:()=>boolean,
    generate:(span:SimpleSelection,fx:boolean,text:string,music:ModeChoice,signal:AbortSignal,current:()=>boolean)=>Promise<void>
}
const action=(id:string,label:string,icon:keyof typeof icons,text=false)=>
    '<button type="button" data-screen="'+id+'" aria-label="'+label+'" title="'+label+'">'+icons[icon]+(text?'<span>'+label+'</span>':'')+'</button>'
const path=(d:string)=>'<svg class="wb-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>'
const icons={
    back:path('M5 5v14M19 5v14L8 12Z'),next:path('M19 5v14M5 5v14l11-7Z'),
    pop:path('M13 4h7v7m0-7L10 14M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4'),
    full:path('M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5'),
    fx:path('M2 12h3l2-5 3 12 4-16 3 13 2-4h3'),
    play:glyph('play'),close:glyph('x'),note:glyph('note'),import:glyph('import')
}

export function installStudioPicture(root:HTMLElement,api:API,signal:AbortSignal){
    const button=root.querySelector<HTMLButtonElement>('[data-do=picture]')!
    const panel=document.createElement('section')
    panel.className='fs-picture'
    panel.id='studio-picture'
    panel.hidden=true
    panel.ariaLabel='Video scoring'
    button.setAttribute('aria-controls',panel.id)
    panel.innerHTML=`
      <div class="sp-stage">
        <div class="sp-frame"></div>
        <button type="button" class="sp-import" data-screen="import">
            ${glyph('movie')}<strong>Import video</strong><small>Drop an MP4, MOV or WebM here</small>
        </button>
        <div class="sp-info"><b data-no-i18n></b><small data-no-i18n></small></div>
        <div class="sp-transport">
            ${action('back','Previous frame','back')}${action('play','Play or pause','play')}${action('next','Next frame','next')}
            <time data-no-i18n>00:00:00:00</time><select class="sp-fps" data-no-i18n></select>
        </div>
        <div class="sp-actions">${action('replace','Replace video','import')}${action('full','Full screen','full')}${action('pop','Pop out','pop',true)}</div>
      </div>
      <form class="sp-score">
         <header><strong>Video scoring</strong><button type="button" data-screen="analyze"><span>Analyze video</span></button>${action('close','Close monitor','close')}</header>
         <div class="sp-kind">${action('music','Film music','note',true)}${action('fx','Sound effects','fx',true)}</div>
         <div class="sp-scope"><span></span><time data-no-i18n></time></div>
         <div class="sp-field"><textarea data-no-i18n rows="2"></textarea>
         <footer><label class="sp-provider"><select class="sp-model">
            <option value="skyaudio" hidden>SkyAudio</option><option value="lyria">Lyria</option><option value="mureka">Mureka</option>
            <option value="flowtu">FlowTU 智能</option><option value="settings">模型与账号</option>
         </select></label>
         <button data-screen="sheet" type="button" title="Cue sheet">${icons.full}</button><button class="sp-run" type="submit">${glyph('spark')}<span></span></button></footer></div>
      </form>
      <div class="sp-resize" role="separator" tabindex="0" aria-orientation="horizontal" aria-label="Resize monitor"></div>`
    root.querySelector('.fs-main')!.prepend(panel)
    const get=<T extends HTMLElement=HTMLElement>(s:string)=>panel.querySelector<T>(s)!
    const ctrl=(id:string)=>get<HTMLButtonElement>('[data-screen="'+id+'"]')
    const stage=get('.sp-stage'),input=get<HTMLTextAreaElement>('textarea'),run=get<HTMLButtonElement>('.sp-run')
    const grip=get('.sp-resize'),clock=get('.sp-transport time')
    get('.sp-frame').append(api.video)
    let visible=false,source:Picture|undefined,fx=false,playing=false
    let task:AbortController|undefined,jobLabel='',lastURL='',height=0
    // Video scoring has its own preference. SFX cannot change the score provider.
    const model=get<HTMLSelectElement>('.sp-model')
    const modelKey='flowtu.video.score-model.v1'
    const isModel=(id:string|null):id is ModeChoice=>id==='lyria'||id==='mureka'||id==='flowtu'
    let scoreModel:ModeChoice='lyria'
    try{
        const saved=localStorage.getItem(modelKey)
        if(isModel(saved))scoreModel=saved
    }catch{/* Session-only preference in restricted browsers. */}
    const provider=()=>fx?'skyaudio' as const:scoreModel
    model.onchange=()=>{
        const picked=model.value
        model.value=provider()
        if(task||fx)return
        if(picked==='settings'){api.models();return}
        if(!isModel(picked))return
        scoreModel=picked
        try{localStorage.setItem(modelKey,picked)}catch{/* Session only. */}
        render()
    }
    const drafts=['','']
    const rate=()=>getFrameRate(timeSettings.fps)
    const fps=get<HTMLSelectElement>('.sp-fps')
    for(const r of FRAME_RATES)fps.add(new Option(r.label,r.id))
    fps.onchange=()=>{if(api.canEdit()){setTimeSettings({fps:fps.value});api.changed()}}
    let inspecting=false,step='',scope='',parts:FilmAnalysis[]=[]
    const generated=['','']
    let fingerprint='',identifying=false
    function remember(flush=false,clearSettings=false){
        if(!source||!scope||!api.canEdit())return
        const notes=source.notes
        const effects=clearSettings?undefined:notes.get(scope)?.effects
        notes.set(scope,{drafts:[...drafts],generated:[...generated],parts,effects})
        api.filmChanged(flush)
    }
    const dialog=document.createElement('dialog')
    dialog.className='sp-sheet'
    dialog.innerHTML='<header><strong></strong><button type="button">×</button></header><div class="sp-notes" data-no-i18n></div><textarea data-no-i18n></textarea><footer><small></small><button type="button"></button></footer>'
    root.append(dialog)
    const editor=dialog.querySelector('textarea')!
    dialog.querySelector<HTMLButtonElement>('header button')!.onclick=()=>dialog.close()
    dialog.querySelector<HTMLButtonElement>('footer button')!.onclick=()=>{
        input.value=drafts[Number(fx)]=editor.value;remember(true)
        dialog.close()
        render()
    }
    function openSheet(){
        const sheet=dialog.querySelector<HTMLElement>('.sp-notes')!
        sheet.replaceChildren()
        const title=caption(fx?'Sound effects':'Film music')+' · '+caption('Cue sheet')
        dialog.querySelector('strong')!.textContent=editor.ariaLabel=title
        dialog.querySelector<HTMLButtonElement>('header button')!.ariaLabel=caption('Cancel')
        dialog.querySelector<HTMLButtonElement>('footer button')!.textContent=caption('Apply')
        dialog.querySelector('small')!.textContent=caption('Time from range start')
        const origin=range()?.start??0
        for(const part of parts){
            const speech=part.speech
            if(speech.status!=='speech'){
                const note=document.createElement('small')
                note.textContent=caption(speech.status==='unavailable'?'Dialogue unavailable':speech.status==='none'?'No audio':'No clear speech')
                sheet.append(note)
            }
            for(const line of speech.lines){
                const mark=document.createElement('button')
                mark.type='button'
                mark.textContent=filmTime(line.start)+'–'+filmTime(line.end)+'  '+line.text
                mark.onclick=()=>{api.seek(origin+line.start)}
                sheet.append(mark)
            }
        }
        editor.value=input.value
        dialog.showModal();editor.focus();editor.setSelectionRange(0,0);editor.scrollTop=0
    }
    function clearDrafts(){
        if(dialog.open)dialog.close()
        fingerprint='';identifying=false;scope='';parts=[];generated.fill('');drafts.fill('');input.value=''
    }
    function syncScope(){
        const span=range()
        const next=span&&source&&fingerprint?filmScope(fingerprint,source.offset,span.start,span.end,rate().numerator/rate().denominator,studioLanguage()):''
        if(next===scope)return
        if(dialog.open)dialog.close()
        if(inspecting)task?.abort()
        scope=next
        const entry=source?.notes.get(scope)
        parts=entry?.parts??[]
        for(let i=0;i<2;i++){drafts[i]=entry?.drafts[i]??'';generated[i]=entry?.generated[i]??''}
        input.value=drafts[Number(fx)]
    }
    const time=(seconds:number)=>formatTimelineTime(seconds,'timecode',rate())
    const text=(el:HTMLElement,value:string)=>{if(el.textContent!==value)el.textContent=value}
    function tick(seconds:number,on:boolean){
        if(panel.hidden||!source)return
        text(clock,time(seconds))
        if(on!==playing){
            ctrl('play').innerHTML=glyph(on?'pause':'play')
            stage.classList.toggle('sp-playing',on)
            playing=on
        }
    }
    const range=()=>source&&scoringSpan(source,api.area())
    function render(){
        syncScope()
        const external=api.isDetached()
        panel.hidden=external||!visible
        button.setAttribute('aria-expanded',String(!panel.hidden))
        button.setAttribute('aria-pressed',String(visible||external))
        button.classList.toggle('sp-away',external)
        const title=caption(external?'Dock video':'Video scoring')
        if(button.title!==title)button.title=button.ariaLabel=title
        text(button.querySelector('span')!,title)
        if(panel.hidden)return
        stage.classList.toggle('sp-loaded',!!source)
        if(source){
            text(get('.sp-info b'),source.name)
            if(source.fps&&!Array.from(fps.options).some(o=>o.value===source?.fps))selectFrameRate(fps,source.fps)
            selectFrameRate(fps,timeSettings.fps)
            fps.disabled=!!task||!api.canEdit()
            fps.title=fps.ariaLabel=caption('Timeline frame rate')+(source.fps?' · '+caption('Video source')+' '+source.fps+' fps'+(source.variable?' VFR':''):'')
            text(clock,time(api.position()))
            text(get('.sp-info small'),[source.fps?source.fps+' fps'+(source.variable?' VFR':''):'',time(source.duration)].filter(Boolean).join('   ·   '))
        }
        const where=range()
        const selected=api.area().end>api.area().start
        const invalid=!where||where.end-where.start>300.002||where.end-where.start<.09999
        const label=!source?'Import video to start':!where?'Select a range inside the video':invalid?'Select 0.1–300 seconds':
            selected?'Selection':'Entire video'
        ctrl('analyze').disabled=inspecting?false:identifying||!!task||!api.canEdit()||!where||where.end-where.start<.09999||where.end-where.start>9000
        ctrl('analyze').title=caption(inspecting?'Cancel':'Send sample frames and audio to GPT · Billed per use')
        const again=parts.length>0&&!inspecting
        if(again)ctrl('analyze').title='已恢复此选区的分析结果。重新分析会再次调用模型。'
        text(ctrl('analyze').querySelector('span')!,identifying?'正在匹配视频…':again?'重新分析':caption(inspecting?'Cancel':'Analyze video'))
        ctrl('sheet').disabled=!!task||identifying
        ctrl('sheet').ariaLabel=ctrl('sheet').title=caption('Cue sheet')
        text(get('.sp-scope span'),inspecting?caption('Analyzing video')+' '+step:caption(task?(fx?'Creating SFX…':'Scoring…'):label))
        text(get('.sp-scope time'),where&&!invalid?[time(where.start),time(where.end)].join(' – '):'')
        if(model.value!==provider())model.value=provider()
        model.disabled=!!task||fx
        model.ariaLabel=fx?'音效模型':caption('音乐模型')
        model.title=fx?'SkyAudio':caption('Video score model')
        ctrl('music').ariaPressed=String(!fx)
        ctrl('fx').ariaPressed=String(fx)
        const placeholder=caption(fx?'Describe a sound, like rain on glass…':'Describe the mood and instruments…')
        if(input.placeholder!==placeholder)input.placeholder=input.ariaLabel=placeholder
        input.disabled=!!task||identifying
        ctrl('fx').disabled=ctrl('music').disabled=ctrl('replace').disabled=!!task
        run.disabled=identifying||inspecting||!task&&(!api.canEdit()||invalid)
        run.classList.toggle('sp-busy',!!task)
        text(get('.sp-run span'),caption(task&&!inspecting?jobLabel:fx?'设置音效':'Create score'))
    }
    function toggle(on=!visible){
        if(api.isDetached()){api.dock();return}
        visible=on
        render();api.changed()
    }
    function refresh(){
        source=api.picture()
        if(lastURL&&lastURL!==source?.url){task?.abort();clearDrafts()}
        if(source&&source.url!==lastURL){
            visible=true
            const film=source
            if(film.file){
                identifying=true
                void videoFingerprint(film.file).then(hash=>{
                    if(source?.url!==film.url)return
                    film.notes.bind(film.filmId,hash)
                    fingerprint=hash
                },()=>{
                    if(source?.url===film.url)api.tell('无法校验视频，分析结果暂时无法随工程保存。')
                }).finally(()=>{
                    if(source?.url===film.url){identifying=false;render()}
                })
            }
        }
        lastURL=source?.url??''
        render()
        // Hiding the monitor frees space without removing the reference track.
        return source
    }
    function reset(){
        task?.abort();task=undefined
        inspecting=false;clearDrafts();fx=false
        visible=false;lastURL='';source=undefined;height=0;panel.style.removeProperty('--picture-height');render()
    }
    async function analyze(automatic=false){
        if(task){if(inspecting)task.abort();return}
        if(identifying){
            if(!automatic||!source?.file)return
            const film=source
            try{await videoFingerprint(source.file)}catch{return}
            if(source?.url!==film.url)return
            syncScope()
        }
        if(parts.length&&(automatic||!window.confirm('此选区已有分析结果。重新分析会再次调用模型，成功后将替换原音效事件设置。继续吗？')))return
        const clip=source,area=range(),key=scope
        if(!clip||!area||!api.canEdit()||area.end-area.start<.09999||area.end-area.start>9000){
            if(clip&&api.canEdit())api.tell(caption('Select a range inside the video'))
            return
        }
        const job=task=new AbortController()
        inspecting=true;step='';render()
        try{
            const result=await analyzeFilm(clip,area,rate().numerator/rate().denominator,job.signal,(i,n)=>{
                if(job===task){step=i+' / '+n;render()}
            },true)
            if(job.signal.aborted||task!==job||scope!==key||!api.canEdit()||api.picture()?.url!==clip.url)return
            parts=result
            for(let i=0;i<2;i++){
                const prior=generated[i]
                const manual=prior&&drafts[i].endsWith(prior)?drafts[i].slice(0,-prior.length).trim():drafts[i].trim()
                generated[i]=filmDraft(parts,i===1,caption('Leave room for dialogue'))
                drafts[i]=[manual,generated[i]].filter(Boolean).join('\n\n')
            }
            input.value=drafts[Number(fx)]
            remember(true,true)
            input.scrollTop=0
            api.tell(caption(parts.some(p=>p.speech.status==='unavailable')?'Dialogue unavailable':'Music and SFX prompts ready'))
        }catch(error){
            if(!job.signal.aborted)api.tell(caption(error instanceof StudioApiError||
                error instanceof Error&&error.message==='Cannot read video'?error.message:'Video analysis failed'))
        }finally{if(task===job){task=undefined;inspecting=false;render()}}
    }
    async function submit(){
        if(task){task.abort();api.tell('已停止等待，已提交的请求仍可能计费。');return}
        const clip=source,area=range(),music=provider()
        if(!clip||!area||!api.canEdit()||run.disabled)return
        if(music==='skyaudio'){
            const key=scope
            api.effects(input.value,{span:area,parts,draft:generated[1],settings:clip.notes.get(key)?.effects,
                store:effects=>{
                    if(!key||source?.url!==clip.url||scope!==key||!api.canEdit())return
                    clip.notes.set(key,{drafts:[...drafts],generated:[...generated],parts,effects})
                    api.filmChanged(false)
                }})
            return
        }
        const job=task=new AbortController()
        const current=()=>task===job&&!job.signal.aborted&&api.canEdit()&&music===provider()&&api.picture()?.url===clip.url
        const selection=api.area()
        jobLabel='Cancel';render()
        try{
            const hint=parts.length?'':await videoCueHint(clip.url,area.start-clip.offset,area.end-clip.offset,job.signal)
            if(!current()||selection.start!==api.area().start||selection.end!==api.area().end||selection.trackId!==api.area().trackId||selection.clipId!==api.area().clipId)
                throw Error('工程或选区已变化，请核对后再创建。')
            const brief=
                'Instrumental film underscore. Leave room for dialogue. Shape the dynamics to picture, resolving at the end of this cue. No vocals.'
            const limit=music==='mureka'?1024:11000
            const head=[brief,hint].filter(Boolean).join(' ')
            const edited=input.value.trim(),auto=generated[Number(fx)]
            let prompt=edited
            if(edited.length+head.length+1>limit){
                const manual=auto&&edited.endsWith(auto)?edited.slice(0,-auto.length):edited
                const compact=auto&&edited.endsWith(auto)&&fitFilmDraft(auto,limit-head.length-manual.length-1)
                if(!compact)throw Error(caption('Shorten the prompt or selection'))
                prompt=manual+compact
                api.tell(caption('Shortened each cue for the model'))
            }
            await api.generate(area,false,[prompt,head].filter(Boolean).join('\n'),music,job.signal,current)
            if(current())api.tell('已加入新轨，原轨保持不变。')
        }catch(error){
            if(!job.signal.aborted)api.tell(error instanceof Error?error.message:String(error))
        }finally{if(task===job){task=undefined;render()}}
    }
    get('form').onsubmit=e=>{e.preventDefault();void submit()}
    input.oninput=()=>{drafts[Number(fx)]=input.value;remember();render()}
    input.onkeydown=e=>{
        if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!e.isComposing){e.preventDefault();if(!task&&!run.disabled)void submit()}
    }
    panel.onclick=e=>{
        const id=(e.target as Element).closest<HTMLButtonElement>('[data-screen]')?.dataset.screen
        switch(id){
            case 'analyze':void analyze();break
            case 'sheet':openSheet();break
            case 'import':case 'replace':api.openFile();break
            case 'pop':api.popout();break
            case 'full':
                if(document.fullscreenElement===stage)void document.exitFullscreen()
                else if(stage.requestFullscreen)void stage.requestFullscreen().catch(()=>api.tell('Full screen unavailable'))
                else api.tell('Full screen unavailable')
                break
            case 'play':api.play();break
            case 'back':case 'next':if(source)api.seek(stepPicture(source,api.position(),rate(),id==='next'?1:-1));break
            case 'close':toggle(false);button.focus();break
            case 'music':case 'fx':fx=id==='fx';input.value=drafts[Number(fx)];render();input.focus();break
        }
    }
    stage.ondragover=e=>{
        if(!e.dataTransfer?.types.includes('Files'))return
        e.preventDefault();e.stopPropagation();stage.classList.add('sp-drop')
    }
    stage.ondragleave=e=>{if(!stage.contains(e.relatedTarget as Node|null))stage.classList.remove('sp-drop')}
    stage.ondrop=e=>{
        e.preventDefault();e.stopPropagation();stage.classList.remove('sp-drop')
        const file=Array.from(e.dataTransfer?.files??[]).find(f=>f.type.startsWith('video/')||/\.(mp4|webm|mov|m4v)$/i.test(f.name))
        if(!file)return api.tell('Choose a video file')
        if(!task&&api.canEdit())api.drop(file)
    }
    const resize=(y:number)=>{
        height=Math.round(Math.max(170,Math.min(root.clientHeight*.65,y)))
        panel.style.setProperty('--picture-height',height+'px')
        grip.ariaValueNow=String(height)
    }
    grip.onpointerdown=e=>{
        if(e.button||!e.isPrimary)return
        e.preventDefault();grip.setPointerCapture(e.pointerId)
        const top=panel.getBoundingClientRect().top
        grip.onpointermove=event=>{if(grip.hasPointerCapture(event.pointerId))resize(event.clientY-top)}
    }
    grip.onlostpointercapture=()=>{grip.onpointermove=null}
    grip.ondblclick=()=>{height=0;panel.style.removeProperty('--picture-height');grip.removeAttribute('aria-valuenow')}
    grip.onkeydown=e=>{
        if(!['ArrowUp','ArrowDown'].includes(e.key))return
        e.preventDefault();e.stopPropagation();resize(panel.clientHeight+(e.key==='ArrowUp'?-16:16))
    }
    const unsubscribe=subscribeTimeSettings(()=>{if(source)render()})
    signal.addEventListener('abort',()=>{unsubscribe();task?.abort();dialog.remove();panel.remove()},{once:true})
    return {refresh,tick,toggle,reset,analyze,
        view:()=>({visible,fx,height}),
        restore(state:{visible:boolean;fx:boolean;height:number}){
            visible=state.visible;fx=state.fx
            if(state.height>0)resize(state.height)
            render();input.value=drafts[Number(fx)]
        },cancel:()=>task?.abort(),get open(){return visible},get working(){return !!task},
        detached(on:boolean){visible=on||!!api.picture();render();api.changed()}}
}
