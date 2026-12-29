import type {StudioService} from '../service/StudioService'
import type {SimpleSelection} from './simple-types'
import type {EffectDraft} from './film-memory'
import type {FilmAnalysis} from './StudioFilmAnalysis'
import {effectTracks} from './sfx-tracks'
import type {BeginEffectPulses} from './sfx-pulses'
import type {BeginGeneration} from './GenerationPulse'
import {platformFetch,portalSession} from './studio-transport.mjs'
import {importMedia} from './media-import'
import {collabRevision} from './CollabProject'
import {effectSource} from './StudioAnalysis'
import {suggestedEffects,planEffects,millis,effectSeconds,effectKind,type Draft,type EffectItem} from './sfx-plan'
import './studio-effects.css'

const base='/api/e/me/studio/sound-effects'
type Options={area:()=>SimpleSelection,position:()=>number,canEdit:()=>boolean,begin:BeginGeneration,beginEffects:BeginEffectPulses,
    picture:()=>string|undefined,tell:(s:string)=>void,changed:()=>void}
type Video={span:SimpleSelection,parts:FilmAnalysis[],draft:string,prompt:string,settings?:EffectDraft,store:(d:EffectDraft)=>void}
type Mode='single'|'layers'|'base_audio'|'reference_audio'
type Batch={events:EffectItem[],enabled?:boolean}
type Source=ReturnType<typeof effectSource>
const errorText=(e:unknown)=>e instanceof Error?e.message:'音效请求未完成，请查看音效记录。'
const waiting=(e:EffectItem)=>['queued','dispatching','running','saving'].includes(e.status)
const statusName=(e:EffectItem)=>({queued:'排队中',dispatching:'提交中',running:'生成中',saving:'保存中',succeeded:'已完成',
    failed:e.reason==='rejected_429'?'上游限流':'生成失败',pending_review:'受理待核对，请勿重提'}[e.status]??'等待更新')
class EffectError extends Error{
    constructor(message:string,readonly status:number){super(message)}
}
async function request<T>(path:string,init:RequestInit={}):Promise<T>{
    const r=await platformFetch(path,{...init,signal:AbortSignal.timeout(45000)})
    const body=await r.json().catch(()=>null)
    if(!r.ok||!body?.ok)throw new EffectError(body?.message||body?.error||'音效服务暂不可用，请查看音效记录。',r.status)
    return body.data
}
async function download(e:EffectItem){
    const r=await platformFetch(base+'/'+e.batchId+'/'+e.eventId+'/audio',{signal:AbortSignal.timeout(60000)})
    if(!r.ok)throw Error('音效下载未完成，请在生成记录中重试。')
    return new File([await r.blob()],e.name+'.mp3',{type:'audio/mpeg'})
}

export function installSoundEffects(service:StudioService,root:HTMLElement,api:Options,signal:AbortSignal){
    const dialog=document.createElement('dialog')
    dialog.className='ft-sfx'
    dialog.setAttribute('data-no-i18n','')
    dialog.ariaLabel='SkyAudio 音效设置'
    dialog.innerHTML=`<header><strong>音效设置</strong><small>SkyAudio</small><button data-history>音效记录</button><button type="button" data-close aria-label="关闭音效设置" title="关闭音效设置（Esc）">×</button></header>
    <section><nav></nav><p class="sx-info"></p><div class="sx-list"></div>
    <button data-add>＋ 添加事件</button><label class="sx-consent"><input type="checkbox">同意将本次所选音频发送给 Mureka SkyAudio 处理</label></section>
    <div class="sx-results" hidden></div><footer><span role="status"></span><button type="button" data-dismiss>关闭</button><button data-go>生成音效</button></footer>`
    root.append(dialog)
    const get=<T extends HTMLElement=HTMLElement>(s:string)=>dialog.querySelector<T>(s)!
    const list=get('.sx-list'),results=get('.sx-results'),message=get('footer span'),nav=get('nav')
    const start=get<HTMLButtonElement>('[data-go]'),add=get<HTMLButtonElement>('[data-add]'),history=get<HTMLButtonElement>('[data-history]')
    const consent=get<HTMLInputElement>('.sx-consent input')
    let mode:Mode='single',single:Draft[],layers:Draft[],edit:Draft[],video:Video|undefined
    let range:SimpleSelection,origin=0,duration=0,session:string|null,film:string|undefined
    let project:StudioService['project'],source:Source|undefined,sourceValid=()=>false,unsubscribe=()=>{}
    let busy=false,review=false,serial=0,live:EffectItem[]=[]
    // 提交响应和查单同时中断时，同一页面对相同任务只重放原请求号。
    let uncertain:{key:string,id:string,account:string|null}|undefined
    let inserted=new Set<string>(),loading=new Set<string>(),urls=new Set<string>()
    function releaseAudio(){
        for(const player of results.querySelectorAll('audio'))player.pause()
        for(const url of urls)URL.revokeObjectURL(url)
        urls.clear()
    }
    signal.addEventListener('abort',()=>{unsubscribe();releaseAudio();dialog.remove()},{once:true})
    dialog.onclose=()=>{releaseAudio();if(!busy)unsubscribe()}
    get('[data-close]').onclick=get('[data-dismiss]').onclick=()=>dialog.close()
    // 遮罩点击的目标也是 dialog。只在按下、松开都在框外时关闭，避免拖选文字时误关。
    function outside(e:MouseEvent){
        if(e.target!==dialog)return false
        const rect=dialog.getBoundingClientRect()
        return e.clientX<rect.left||e.clientX>=rect.right||e.clientY<rect.top||e.clientY>=rect.bottom
    }
    let backdropDown=false
    dialog.onpointerdown=e=>{backdropDown=e.isPrimary&&e.button===0&&outside(e)}
    dialog.onpointercancel=()=>{backdropDown=false}
    dialog.onclick=e=>{
        if(backdropDown&&outside(e))dialog.close()
        backdropDown=false
    }
    // 保留原生对话框的 Esc 行为，避免同时关闭下面的工作台面板。
    dialog.onkeydown=e=>{if(e.key==='Escape')e.stopPropagation()}
    const current=()=>!signal.aborted&&api.canEdit()&&service.hasProfile&&service.project===project&&
        session===portalSession()&&(!video||film===api.picture())
    const usingAudio=()=>mode==='base_audio'||mode==='reference_audio'
    const drafts=()=>mode==='layers'?layers:usingAudio()?edit:single
    function plan(){
        if(usingAudio()&&!source)throw Error('请先在一条音频轨上选择 0.1 至 30 秒。')
        return planEffects(drafts(),usingAudio()?source!.area.start:origin,usingAudio()?30:video?duration:undefined,mode==='layers',mode==='base_audio')
    }
    function summary(){
        if(review||busy)return
        try{
            const events=plan()
            start.disabled=usingAudio()&&!consent.checked
            message.textContent=events.length+' 个音效 · 共 '+effectSeconds(events)+' 秒 · 测试期间不扣积分'
            start.textContent=mode==='base_audio'?'生成试听版':'生成 '+events.length+' 条音效'
        }catch(e){message.textContent=errorText(e);start.disabled=true}
    }
    function saveSettings(){
        if(!video||!current()||(mode!=='single'&&mode!=='layers'))return
        video.store({mode,single:structuredClone(single),layers:structuredClone(layers),prompt:video.prompt})
    }
    function draw(){
        review=false
        releaseAudio()
        get('section').hidden=false;results.hidden=true;start.hidden=false
        history.textContent='音效记录'
        nav.replaceChildren()
        const modes:[Mode,string][]=[['single','整段音效'],['layers','分事件生成']]
        if(!video)modes.push(['base_audio','编辑选区'],['reference_audio','参考选区'])
        for(const [id,name] of modes){
            const button=document.createElement('button')
            button.textContent=name;button.dataset.mode=id;button.ariaPressed=String(mode===id)
            button.onclick=()=>{mode=id;consent.checked=false;saveSettings();draw()}
            nav.append(button)
        }
        get('.sx-consent').hidden=!usingAudio()
        add.hidden=mode!=='layers'
        get('.sx-info').textContent=usingAudio()?
            mode==='base_audio'?'试听后可采用处理版。采用时仅静音原轨对应区间，可撤销。':'保留原轨，仅参考所选声音的音色，生成音效片段。':
            '从工程 '+origin.toFixed(3)+' 秒开始'+(video?' · 视频选区 '+duration.toFixed(3)+' 秒':'')+
            (mode==='layers'?'。起点相对此处。错开的音效共用一轨，重叠时自动分轨，环境底声单独放置。':'。多个声音将混合在一条音轨中。')
        list.replaceChildren()
        for(const d of drafts()){
            const row=document.createElement('article')
            row.innerHTML=`<div><input type="checkbox" aria-label="生成此项"><input aria-label="音效名称" maxlength="60">
              <label>起点 <input type="number" min="0" step="0.001" aria-label="起点"> s</label>
              <label>时长 <input type="number" min="0.1" max="300" step="0.001" aria-label="时长"> s</label>
              <button aria-label="移除事件">×</button></div>
              <textarea rows="2" maxlength="10000" aria-label="声音描述"></textarea>`
            const [check,name,offset,length]=row.querySelectorAll('input')
            const prompt=row.querySelector('textarea')!,remove=row.querySelector('button')!
            check.hidden=remove.hidden=mode!=='layers'
            check.checked=d.enabled;name.value=d.name;prompt.value=d.prompt
            prompt.placeholder=mode==='base_audio'?'例如，降低风声，保留近处脚步声':'例如，雨滴落在车窗上，近景，轻柔且连续'
            offset.value=String(d.offset);length.value=String(d.length)
            offset.disabled=mode!=='layers';length.disabled=usingAudio()
            remove.onclick=()=>{layers.splice(layers.indexOf(d),1);saveSettings();draw()}
            row.oninput=()=>{
                Object.assign(d,{enabled:check.checked,name:name.value,offset:offset.valueAsNumber,length:length.valueAsNumber,prompt:prompt.value})
                saveSettings();summary()
            }
            list.append(row)
        }
        summary()
    }
    add.onclick=()=>{
        layers.push({enabled:true,name:'拟音 '+(layers.length+1),prompt:'',offset:0,length:Math.min(2,duration)})
        saveSettings();draw();list.querySelector<HTMLTextAreaElement>('article:last-child textarea')?.focus()
    }
    consent.onchange=summary
    function open(prompt:string,picture?:Omit<Video,'prompt'>){
        if(!api.canEdit()||!service.hasProfile)return
        if(busy){if(!current())return api.tell('上一批音效仍在收尾，请稍候。');dialog.showModal();show(live);return}
        serial++;unsubscribe();session=portalSession();if(project!==service.project)inserted=new Set();project=service.project;film=api.picture();video=picture?{...picture,prompt}:undefined
        range={...(picture?.span??api.area())}
        const selected=range.end>range.start
        origin=selected?range.start:api.position()
        duration=selected?millis(range.end-range.start)/1000:5
        const make=(name:string,length:number,text:string):Draft=>({enabled:true,name,length,offset:0,prompt:text})
        single=[make('音效',Math.min(300,duration),prompt)]
        layers=suggestedEffects(picture?.parts??[],duration)
        mode=layers.length&&picture?.draft.trim()===prompt.trim()?'layers':'single'
        if(!layers.length)layers=[{...single[0]}]
        if(picture?.settings){
            const saved=structuredClone(picture.settings)
            for(const d of [...saved.single,...saved.layers]){
                if(d.offset===null)d.offset=NaN
                if(d.length===null)d.length=NaN
            }
            layers=saved.layers
            if(prompt===saved.prompt){single=saved.single;mode=saved.mode}
        }
        source=undefined
        let changed=false
        const rev=collabRevision(project)
        sourceValid=()=>!changed&&current()&&rev===collabRevision(project)
        if(!video&&range.trackId&&selected){
            try{source=effectSource(project,range)}catch{/* 手动生成无需源音频。 */}
        }
        if(source){
            const watch=project.editing.subscribe(()=>{changed=true})
            unsubscribe=()=>watch.terminate()
        }else unsubscribe=()=>{}
        edit=[make('选区音效',source?millis(source.area.end-source.area.start)/1000:duration,prompt)]
        consent.checked=false;live=[];draw();dialog.showModal()
        if(!prompt)list.querySelector('textarea')?.focus()
    }

    // 解码后再次检查，绝不把较短的结果拉伸到选区末尾。
    async function place(e:EffectItem,apply=false,batch?:ReturnType<typeof effectTracks>){
        if(inserted.has(e.eventId)||loading.has(e.eventId))return
        if(!current())throw Error('工程已切换，请从音效记录中手动加入。')
        const valid=current,original=project,run=serial
        const guard=()=>run===serial&&valid()&&(!apply||sourceValid())
        loading.add(e.eventId)
        try{
            const file=await download(e)
            if(!guard())throw Error('工程已变化，请从音效记录中手动加入。')
            if(e.role!=='base_audio'){
                const tracks=batch??effectTracks(original,[e])
                await tracks.insert(service,e,file,guard)
                inserted.add(e.eventId);api.changed()
                return
            }
            const decoded=await new OfflineAudioContext(2,1,44100).decodeAudioData(await file.arrayBuffer())
            if(!guard())throw Error('工程或素材已变化，未改动原轨。')
            const at=e.startMs/1000,length=Math.min(e.durationMs/1000,decoded.duration)
            const position=Math.round(original.tempoMap.secondsToPPQN(at))
            const punch=apply&&source?{end:Math.min(source.end,Math.round(original.tempoMap.secondsToPPQN(at+length))),parts:source.parts,valid:guard}:undefined
            await importMedia(service,file,{kind:'new',below:apply?source?.area.trackId:undefined,
                sourceWindow:{offset:0,length},punch,valid:guard,preserveSelection:()=>true},position)
            inserted.add(e.eventId);api.changed()
        }finally{loading.delete(e.eventId)}
    }
    // 失败标记只打开原位重试草稿；确认前不再次调用上游。
    function retry(e:EffectItem){
        if(busy){api.tell('请等本批生成结束，再重做这一项。');return}
        if(!current())return
        const text=e.prompt.replace(/\n只生成[^\n]*。$/u,'')
        if(!dialog.open)open(text)
        video=undefined;origin=e.startMs/1000;duration=e.durationMs/1000
        mode=effectKind(e)==='ambient'?'layers':'single'
        single=[{name:e.name,offset:0,length:duration,prompt:text,enabled:true}]
        layers=[{...single[0],ambient:mode==='layers'}]
        draw()
    }
    function show(items:EffectItem[]){
        review=true
        get('section').hidden=true;results.hidden=false;start.hidden=true
        history.textContent=busy?'生成中':'返回创作';history.disabled=busy
        releaseAudio();results.replaceChildren()
        message.textContent=busy?'已提交，可关闭窗口继续编辑。':'最近 7 天 · 保存工程后，已加入的片段随工程保留。'
        if(!items.length)results.textContent=busy?'正在提交…':'还没有音效记录'
        for(const e of items){
            const row=document.createElement('article'),title=document.createElement('strong')
            const status=busy&&e.status==='succeeded'&&e.role!=='base_audio'&&!inserted.has(e.eventId)?'正在加入轨道':statusName(e)
            title.textContent=e.name+'  ·  '+e.startMs/1000+' s  ·  '+status
            row.append(title)
            const action=(label:string,fn:()=>Promise<void>)=>{
                const b=document.createElement('button');b.textContent=label
                b.onclick=async()=>{b.disabled=true;try{await fn()}catch(error){message.textContent=errorText(error)}finally{b.disabled=false}}
                row.append(b)
            }
            if(!busy&&e.status==='succeeded'){
                action('试听',async()=>{
                    const n=serial,file=await download(e)
                    if(!dialog.open||n!==serial||!row.isConnected)return
                    releaseAudio()
                    results.querySelectorAll('audio').forEach(a=>a.remove())
                    const url=URL.createObjectURL(file);urls.add(url)
                    const player=new Audio(url);player.controls=true;row.append(player);await player.play()
                })
                const apply=e.role==='base_audio'&&live.includes(e)&&!!source&&sourceValid()
                if(inserted.has(e.eventId))row.append('已加入')
                else action(apply?'采用并静音原选区':e.role==='base_audio'?'另存为新轨（保留原声）':'加入时间线',async()=>{
                    await place(e,apply);if(dialog.open)show(items)
                })
            }
            if(!busy&&e.status==='failed'&&!e.role)action('只重做此项',async()=>retry(e))
            if(!busy&&e.status==='succeeded'&&inserted.has(e.eventId)){
                action('再次加入',async()=>{inserted.delete(e.eventId);await place(e);api.tell('已重新加入音效。')})
            }
            results.append(row)
        }
    }
    history.onclick=async()=>{
        if(review){draw();return}
        const n=serial
        try{
            const data=await request<Batch>(base)
            if(n===serial&&dialog.open&&!busy&&current())show(data.events)
        }catch(err){message.textContent=errorText(err)}
    }
    start.onclick=async()=>{
        if(busy||review||start.disabled)return
        if(!current()||!session){message.textContent='请登录并重新打开音效窗口。';return}
        let preview:ReturnType<BeginEffectPulses>|undefined
        let stopEdit:(()=>void)|undefined
        let submitted=false
        try{
            const events=plan()
            busy=true;live=[];start.disabled=true;show([])
            if(usingAudio()){
                if(!source||!consent.checked||!sourceValid())throw Error('选区已改变，请重新选择。')
                const wav=await source.wav(signal)
                if(!sourceValid())throw Error('选区已改变，请重新选择。')
                const {audioKey}=await request<{audioKey:string}>('/api/e/me/studio/analysis-audios',{
                    method:'POST',body:wav,headers:{'Content-Type':'audio/wav'}})
                if(!sourceValid())throw Error('选区已改变，请重新选择。')
                Object.assign(events[0],{audioKey,role:mode})
            }
            const key=JSON.stringify(events)
            const clientRequestId=uncertain?.key===key&&uncertain.account===session?uncertain.id:crypto.randomUUID()
            const path=base+'/'+clientRequestId
            uncertain={key,id:clientRequestId,account:session}
            const body=JSON.stringify({clientRequestId,events})
            let batch:Batch
            try{batch=await request<Batch>(base,{method:'POST',body,headers:{'Content-Type':'application/json'}})}
            catch(err){
                if(err instanceof EffectError&&err.status>=400&&err.status<500&&err.status!==408){
                    uncertain=undefined;throw err
                }
                if(!current())throw err
                try{batch=await request<Batch>(path)}catch{throw Error('提交状态未确认，请先查看音效记录，避免重复生成。')}
            }
            uncertain=undefined;submitted=true
            live=batch.events
            if(!current())return
            const tracks=effectTracks(project,live)
            if(mode==='base_audio'){
                // 编辑已有选区时只在来源范围内显示进度，不新建空轨。
                stopEdit=api.begin(source!.area,'生成试听版')
            }else{
                if(dialog.open)dialog.close()
                preview=api.beginEffects(tracks.assignments,retry)
            }
            const handled=new Set<string>()
            let misses=0
            while(current()){
                live=batch.events
                if(dialog.open)show(live)
                for(const e of live){
                    if(waiting(e)||handled.has(e.eventId))continue
                    handled.add(e.eventId)
                    if(e.status==='failed'&&!e.role){
                        preview?.fail(e.eventId)
                        continue
                    }
                    try{
                        if(e.status==='succeeded'&&e.role!=='base_audio')await place(e,false,tracks)
                    }catch(err){api.tell(errorText(err))}
                    finally{preview?.remove(e.eventId)}
                }
                if(!live.some(waiting))break
                await new Promise(resolve=>setTimeout(resolve,3000))
                if(!current())break
                try{batch=await request<Batch>(path);misses=0}catch(err){if(++misses>=3)throw err}
            }
            if(current()){
                const count=live.filter(e=>inserted.has(e.eventId)).length
                api.tell(mode==='base_audio'&&live[0]?.status==='succeeded'?'处理版已生成，请试听后采用。':count===live.length?'已加入 '+count+' 个音效片段。':count+' 条已加入，请在音效记录中核对其余结果。')
            }
        }catch(err){
            const msg=errorText(err)
            api.tell(msg)
            if(dialog.open){if(!submitted){busy=false;draw()};message.textContent=msg}
        }finally{
            stopEdit?.();preview?.finish()
            busy=false;history.disabled=false
            if(submitted&&dialog.open)show(live)
            if(!dialog.open)unsubscribe()
        }
    }
    return {open,get busy(){return busy}}
}
