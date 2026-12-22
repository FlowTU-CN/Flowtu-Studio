import {studioPath} from './studio-transport.mjs'
import {readStudioJson, templatePath, StudioSessionError} from './studio-api.ts'
import {MetaData} from '@opendaw/studio-adapters'
import {PPQN} from '@opendaw/lib-dsp'
import type {StudioService} from '../service/StudioService'
import {keyName,pickupInfo,songKeyId,tempoAt} from './StudioConductor'
import {studioLanguage,watchStudioLanguage} from './studio-language'
import {projectExtent} from './work-area'
import {areaFrames,exportArea,exportTracks} from './work-area-render'
import type {SimpleSelection} from './simple-types'
import {authorRequest,endpoint,communityText,isEntry,myTemplates,type Entry} from './community-access'
import {exportTemplateProject,templateLimit} from './TemplateProject'
import './community-publish.css'

const clock=(s:number)=>Math.floor(s/60)+':'+(s%60).toFixed(2).padStart(5,'0')
const lang=()=>studioLanguage()==='zh-CN'?'zh':studioLanguage()
const mine=()=>studioPath('community.html?view=mine&lang=')+lang()
type Preview={demo:Blob,archive?:Blob,seconds:number,bpm:number,key:string,onset:number,meter:readonly number[]}

export function mountMyTemplates(element:HTMLElement):()=>void{
    const life=new AbortController(),{signal}=life
    const section=document.createElement('section')
    section.className='ft-my-templates'
    section.dataset.noI18n=''
    section.hidden=true
    element.prepend(section)
    let revision=0
    function open(url:string,text:string){
        const link=document.createElement('a')
        link.href=url;link.textContent=text;link.target='_blank';link.rel='noopener noreferrer'
        return link
    }
    async function refresh(){
        const version=++revision,t=communityText(lang())
        const data=await myTemplates(signal).catch(error=>error instanceof StudioSessionError?error:undefined)
        if(signal.aborted||version!==revision)return
        section.hidden=!data
        section.replaceChildren()
        if(!data)return
        if(data instanceof StudioSessionError){section.textContent=t('login');return}
        const header=document.createElement('div'),title=document.createElement('strong'),list=document.createElement('div')
        title.textContent=t('templates')+' · '+data.items.length
        header.append(title,open(mine(),t('mine')+' ↗'))
        section.append(header,list)
        if(!data.items.length)list.textContent=t('empty')
        for(const item of data.items){
            const row=document.createElement('div'),meta=document.createElement('small')
            const query='?template='+item.id+'&lang='+lang()
            const name=open(studioPath('community.html')+query,'▶  '+item.title)
            meta.textContent=t(item.listed?'listed':'shared')+' · '+t(item.access)
            row.append(name,meta)
            if(item.access!=='demo')row.append(open(studioPath('create')+query,t('use')+' ↗'))
            list.append(row)
        }
    }
    const stop=watchStudioLanguage(refresh)
    window.addEventListener('focus',refresh,{signal})
    void refresh()
    return ()=>{life.abort();stop();section.remove()}
}

export function mountTemplatePanel(host:HTMLElement, service:StudioService, selected:()=>SimpleSelection, allowed:()=>boolean){
    const project=service.project, life=new AbortController()
    const link=(id?:string)=>location.origin+studioPath('community.html?lang=')+lang()+(id?'&template='+encodeURIComponent(id):'')
    const panel=document.createElement('div')
    panel.className='ft-publish'
    panel.innerHTML=`
        <label>模版名称<input name="title" maxlength="100" autocomplete="off"></label>
        <label>创作说明<textarea name="description" maxlength="2000" rows="2" placeholder="可选"></textarea></label>
        <label>Demo 范围<select name="range"><option value="selection">当前选区</option><option value="start">从工程开头</option></select></label>
        <div class="fp-time"><span></span><small>最长 60 秒</small></div>
        <label>可见范围<select name="visibility"><option value="link">仅持链接者</option><option value="listed">在社区展示</option></select></label>
        <label>使用权限<select name="access"><option value="demo">仅试听 Demo</option><option value="project" data-no-i18n></option></select></label>
        <div><small class="fp-policy"></small> <small class="fp-network"></small></div>
        <button type="button" class="fp-render">生成试听</button>
        <audio controls preload="metadata" hidden></audio>
        <button type="button" class="fp-publish" disabled>确认发布</button>
        <div role="status" aria-live="polite"></div>
        <div class="fp-list-head"><a class="fp-mine" target="_blank" rel="noopener noreferrer" data-no-i18n></a><a class="fp-gallery" target="_blank" rel="noopener noreferrer">浏览社区 ↗</a></div>
        <div class="fp-list"></div>`
    host.append(panel)
    const find=<T extends HTMLElement=HTMLElement>(selector:string)=>panel.querySelector<T>(selector)!
    const name=find<HTMLInputElement>('input'),desc=find<HTMLTextAreaElement>('textarea')
    const range=find<HTMLSelectElement>('[name=range]'),access=find<HTMLSelectElement>('[name=access]')
    const visibility=find<HTMLSelectElement>('[name=visibility]'),list=find('.fp-list')
    const render=find<HTMLButtonElement>('.fp-render'),publish=find<HTMLButtonElement>('.fp-publish')
    const policy=find('.fp-policy'),notice=find('[role=status]'),time=find('.fp-time span')
    const player=find<HTMLAudioElement>('audio'),gallery=find<HTMLAnchorElement>('.fp-gallery'),personal=find<HTMLAnchorElement>('.fp-mine')
    let text=communityText(lang())
    function language(){
        text=communityText(lang())
        access.options[1].textContent=text('allow')
        policy.classList.toggle('fp-warning',access.value==='project')
        policy.textContent=access.value==='project'?text('warning')+' '+text('scope'):'仅分享混音，原工程和分轨留在本机。'
        gallery.href=link()
        personal.href=mine()
        personal.textContent=text('mine')+' ↗'
    }
    name.value=service.profile.meta.name.slice(0,100)
    let preview:Preview|undefined, pending:AbortController|undefined
    let busy=false,writer=false,valid=false,signature='',update=0
    function state(){
        render.disabled=busy||!valid
        publish.disabled=busy||!writer||!preview||!name.value.trim()
        for(const el of [name,desc,visibility,access,range])el.disabled=busy
    }
    function clear(){
        preview=undefined
        if(player.hasAttribute('src')){
            player.pause()
            URL.revokeObjectURL(player.src)
            player.removeAttribute('src')
            player.load()
        }
        player.hidden=true
        notice.textContent=''
        state()
    }
    function area(){
        const s=selected(),map=project.tempoMap
        const has=s.end>s.start && s.start>=0
        range.options[0].disabled=!has
        if(!has)range.value='start'
        const use=range.value==='selection', from=use?s.start:0
        const start=Math.round(map.secondsToPPQN(from))
        const end=Math.min(Math.round(map.secondsToPPQN(from+60)),use?Math.round(map.secondsToPPQN(s.end)):projectExtent(project).end)
        return {start,end}
    }
    function refresh(){
        if(busy)return
        const {start,end}=area(),stamp=[start,end,access.value,range.value].join('/')
        if(stamp===signature)return
        signature=stamp
        valid=end>start
        time.textContent=valid?clock(project.tempoMap.ppqnToSeconds(start))+' – '+clock(project.tempoMap.ppqnToSeconds(end)):'—'
        language()
        clear()
    }
    function row(item:Entry){
        const div=document.createElement('div'),a=document.createElement('a'),remove=document.createElement('button')
        a.href=link(item.id);a.target='_blank';a.rel='noopener noreferrer';a.textContent=item.title;a.dataset.userName=''
        remove.type='button';remove.textContent='撤下'
        let armed=false
        remove.onclick=async()=>{
            if(!armed){armed=true;remove.textContent='确认撤下';return}
            remove.disabled=true
            try{
                const r=await authorRequest(templatePath(item.id),{method:'DELETE',signal:life.signal})
                if(!r.ok)throw Error()
                div.remove()
            }catch(error){
                if(error instanceof StudioSessionError){writer=false;state()}
                notice.textContent=error instanceof StudioSessionError?text('login'):'撤下失败，请重试。'
                remove.disabled=false
            }
        }
        remove.onblur=()=>{armed=false;remove.textContent='撤下'}
        const details=document.createElement('small')
        for(const value of [item.listed?'在社区展示':'仅持链接者',text(item.access)]){
            const label=document.createElement('span');label.textContent=value;details.append(label)
        }
        div.append(a,remove,details)
        return div
    }
    async function load(){
        const serial=++update
        try{
            const data=await myTemplates(life.signal)
            if(serial!==update||life.signal.aborted)return
            gallery.href=link()
            personal.hidden=!data
            writer=!!data
            find('.fp-network').textContent=writer?'访问分享链接需要登录 FlowTU。':''
            list.replaceChildren(...(data?data.items.map(row):[]))
            if(!data)list.textContent=text('restricted')
            else if(!data.items.length)list.textContent='还没有发布的模版'
        }catch(error){
            if(serial!==update||life.signal.aborted)return
            writer=false
            personal.hidden=true
            find('.fp-network').textContent=''
            list.textContent=error instanceof StudioSessionError?text('login'):'社区服务暂不可用，可在本机试听。'
        }
        state()
    }
    render.onclick=async()=>{
        if(busy||!allowed()){notice.textContent='请先结束录音和协作。';return}
        refresh()
        clear()
        const areaNow=area(),tracks=exportTracks(project)
        if(!tracks.length||!valid){notice.textContent='请选择有声音的范围。';return}
        const {from,to}=areaFrames(project,areaNow,48000)
        const full=access.value==='project'
        busy=true;state()
        const job=pending=new AbortController()
        const signal=job.signal
        const report=(f:number)=>{notice.textContent=Math.round(f*100)+'%'}
        // The range limits only the preview. Package the same uncut snapshot,
        // and only after the author has selected full project sharing.
        let snapshot:typeof project|undefined
        try{
            snapshot=project.copy()
            // A pickup has a short, artificial meter and tempo. Read the musical
            // grid after the lead-in and keep the downbeat's position in the WAV.
            const {start,end}=areaNow,grid=snapshot.timelineBoxAdapter.signatureTrack
            const music=Math.max(start,pickupInfo(snapshot).first)
            const bpm=tempoAt(snapshot,music),key=keyName(MetaData.read(snapshot.rootBox,songKeyId))
            const meter=grid.signatureAt(music),bar=grid.floorToBar(music)
            const next=bar===music?bar:bar+PPQN.Bar*meter[0]/meter[1]
            const onset=next<end?snapshot.tempoMap.intervalToSeconds(start,next):0
            const demo=await exportArea(snapshot,areaNow,'mix',true,signal,report)
            signal.throwIfAborted()
            if(!demo.size||demo.size>24*1024*1024||to-from>61*48000){
                notice.textContent='请将试听控制在 61 秒和 24 MiB 以内。'
                return
            }
            let archive:Blob|undefined
            if(full){
                notice.textContent=text('packing')
                try{archive=await exportTemplateProject(service,snapshot)}
                catch(error){
                    if(!signal.aborted)notice.textContent=text((error as {code?:string})?.code==='TEMPLATE_TOO_LARGE'?'oversize':'packError')
                    return
                }
                signal.throwIfAborted()
                if(archive.size>templateLimit){notice.textContent=text('oversize');return}
                if(!archive.size){notice.textContent=text('packError');return}
            }
            preview={demo,archive,seconds:(to-from)/48000,bpm,key,meter,onset}
            player.src=URL.createObjectURL(demo)
            player.hidden=false
            notice.textContent='试听后确认发布。'
        }catch{if(!signal.aborted)notice.textContent='试听生成失败，请检查音轨和范围。'}
        finally{snapshot?.terminate();busy=false;pending=undefined;state()}
    }
    publish.onclick=async()=>{
        if(!preview||busy||!writer||!name.value.trim())return
        if(!allowed()||service.project!==project){notice.textContent='请先结束录音和协作。';return}
        const {demo,archive,seconds,bpm,key,meter,onset}=preview
        if(!!archive!==(access.value==='project')){clear();return}
        const form=new FormData()
        form.set('meta',JSON.stringify({title:name.value.trim(),description:desc.value.trim(),seconds,bpm,key,meter,onset,
            listed:visibility.value==='listed',access:archive?'project':'demo'}))
        form.set('demo',demo,'demo.wav')
        if(archive)form.set('project',archive,'project.flowtu')
        busy=true;state();notice.textContent='正在发布…'
        try{
            const r=await authorRequest(endpoint,{method:'POST',body:form,signal:life.signal})
            if(r.status===403){writer=false;notice.textContent=text('restricted');return}
            if(r.status!==201)throw Error()
            const result=await readStudioJson(r)
            if(!isEntry(result))throw Error()
            if(life.signal.aborted)return
            update++
            clear()
            if(!list.children.length)list.replaceChildren()
            list.prepend(row(result))
            notice.textContent='已发布，点击下方作品查看试听页。'
        }catch(error){
            if(error instanceof StudioSessionError)writer=false
            notice.textContent=error instanceof StudioSessionError?text('login'):'发布失败，试听已保留。'
        }
        finally{busy=false;state()}
    }
    range.onchange=access.onchange=refresh
    name.oninput=state
    const stop=watchStudioLanguage(()=>{language();void load()})
    window.addEventListener('focus',()=>{if(!busy)void load()},{signal:life.signal})
    refresh()
    void load()
    return {refresh,dispose(){
        life.abort();stop();pending?.abort();clear();panel.remove()
    }}
}
