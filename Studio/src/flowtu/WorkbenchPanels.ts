import {studioJson, studioRoutes} from './studio-api.ts'
import {mountTemplatePanel,mountMyTemplates} from './CommunityTemplatePanel'
import {setPartTool} from './StudioRail'
import type {GenerationKind} from './lyria-actions'
import {displayNames} from './NightFerryLabels'
import {localStemHeaders} from './music-separation'
import {attachExtension} from './WorkbenchExtension'
import {timeSettings,setTimeSettings} from './time-settings'
import {FRAME_RATES,selectFrameRate,type TimeDisplayMode} from './time-format'
import {projectAssets} from './scoring-assets'
import {takeRegion} from './scoring-model'
import {MetaData} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import {wbButton as b,glyph} from './WorkbenchShell'
import {createTakeAudition} from './take-audition'
import {liteTracks} from './lite-track-edit'
import type {SimpleSelection} from './simple-types'
import {seekTimeline} from './timeline-seek'
import {installAssetDrag} from './asset-drag'
import {Terminator} from '@opendaw/lib-std'
import {drawMediaThumbnail} from './media-thumbnail'

const noteId='flowtu:workbench:notes'
const pending:Record<string,[string,string,string,string]> = {
    mastering:['Cloud Mastering','mastering','在线母带','也可以直接打开 Mix & Master，使用本机效果器。'],
    transcription:['Transcription','transcription','转写任务','对接语音或音乐转写服务。'],
    voice:['Voice Conversion','voice','选择音色','转换人声需要独立的音色模型。你可以先试听片段或打开人声效果器。'],
    amp:['Amp Modeler','amp','放大器模型','可试听吉他或贝斯干声，也可以在轨道效果器里处理。'],
    'voice-training':['Train Voice','voice-training','训练声音模型','训练需要授权的人声素材和独立模型服务。'],
    'amp-training':['Train Amp','amp-training','训练放大器模型','训练需要干声和经过设备处理的成对样本。'],
    remote:['Remote','remote','移动端遥控','设备配对尚未接入。当前工程可在这台电脑上使用键盘控制。']
}
export function createWorkbenchPanels(element:HTMLElement,service:StudioService,options:{
    select:(s:SimpleSelection)=>void,tell:(message:string)=>void,run:(s:string)=>void,music:()=>string
    canPublish:()=>boolean
    partTool:(kind:GenerationKind)=>readonly [string,string]|undefined
}) {
    const audition=createTakeAudition(service),mediaLife=new Terminator()
    let detach:(()=>void)|undefined
    let updateTemplate:(()=>void)|undefined
    let selection:SimpleSelection={start:0,end:0}
    const activity:string[]=[]
    const nav=(a:string,c:string)=>b(a,c,undefined,c)
    let page='',revision=0,cache='',owner=service.project
    const get=<T extends HTMLElement=HTMLElement>(s:string)=>element.querySelector<T>(s)!
    function log(text:string){
        activity.unshift(new Date().toLocaleTimeString()+'  '+text)
        if(activity.length>40)activity.pop()
        if(page==='activity')renderLog()
    }
    function renderLog(){
        const el=get('.wb-feed')
        el.replaceChildren()
        for(const s of activity.length?activity:['暂无通知']){
            const p=document.createElement('p');p.textContent=s;el.append(p)
        }
    }
    function library(){
        if(page!=='library'||!service.hasProfile)return
        const p=service.project,rows=liteTracks(p),list=get('.wb-library')
        const stored=projectAssets(p).filter(asset=>asset.stored).flatMap(asset=>{
            const region=takeRegion(p,asset.id)
            return region ? [{id:asset.id,region,start:0,end:asset.seconds}] : []
        })
        const display=displayNames(p)
        const groups=[{id:'',label:'素材库',clips:stored},...rows]
        const q=get<HTMLInputElement>('input[type=search]').value.toLowerCase().trim()
        const signature=JSON.stringify([q,groups.map(r=>[display(r.id,r.label),r.clips.map(c=>[c.id,c.start,c.end,display(c.id,c.region.label)])])])
        if(cache===signature)return
        cache=signature;mediaLife.terminate();list.replaceChildren()
        for(const row of groups){
            for(const c of row.clips){
                const track=display(row.id,row.label)
                const label=c.region.label?display(c.id,c.region.label):track
                if(!(label+' '+track+' '+c.region.label+' '+row.label).toLowerCase().includes(q))continue
                const tile=document.createElement('div')
                tile.className='wb-asset'
                tile.innerHTML=`<button type="button" title="试听" aria-label="试听">${glyph('play')}</button><button type="button" title="定位片段"><strong></strong><small></small></button><canvas width="122" height="52"></canvas>`
                tile.querySelector('strong')!.textContent=label
                tile.querySelector('small')!.textContent=track+' · '+(c.end-c.start).toFixed(1)+'s'
                const [play,locate]=tile.querySelectorAll('button')
                play.onclick=async()=>{
                    try{
                        list.querySelectorAll('[aria-pressed=true]').forEach(s=>s.setAttribute('aria-pressed','false'))
                        play.setAttribute('aria-pressed',String(audition.current()!==c.id))
                        await audition.play(c.id)
                    }catch{play.setAttribute('aria-pressed','false');options.tell('该片段暂时无法试听。')}
                }
                if(!row.id)locate.title='拖到时间线以使用'
                locate.onclick=()=>{
                    if(!row.id){options.tell('将素材拖到时间线中的音轨或空白处。');return}
                    audition.stop();seekTimeline(p,c.region.position)
                    options.select({trackId:row.id,clipId:c.id,start:c.start,end:c.end})
                }
                list.append(tile)
                mediaLife.own(installAssetDrag(tile,p,c.id))
                drawMediaThumbnail(tile.querySelector('canvas')!,c.region,mediaLife)
            }
        }
        if(!list.children.length)list.textContent=q?'没有匹配的片段':'导入音频或 MIDI 后，在此试听、定位或拖到时间线。'
    }
    function hide(){
        updateTemplate=undefined
        detach?.();detach=undefined;page='';revision++;mediaLife.terminate();audition.stop();cache='';element.hidden=true
    }
    function updatePartTools(){
        for(const kind of ['stem','add-part','isolate','remove','swap'] as const){
            const button=get<HTMLButtonElement>('[data-do="'+kind+'"]')
            const action=options.partTool(kind)
            if(button&&action)setPartTool(button,action)
        }
    }
    function show(id:string){
        const mureka=options.music()==='mureka',smart=options.music()==='flowtu'
        hide();page=id;owner=service.project;element.hidden=false
        const rev=revision
        const panel=(title:string,body:string)=>{
            element.innerHTML=`<header>${title} ${b('close','Close','x')}</header><div class="wb-body">${body}</div>`
        }
        if(id==='library'){
            panel('Library',`<div class="wb-line">${nav('import','Import')}${nav('video','Video')}${nav('open','Projects')}</div><div class="wb-templates"></div><input type="search" aria-label="Search library" placeholder="Search clips"><div class="wb-library"></div>`)
            get('input').oninput=library
            detach=mountMyTemplates(get('.wb-templates'))
            library()
        }else if(id==='notes'){
            panel('Project Notes',`<textarea placeholder="写下歌词、编曲想法或修改意见…" aria-label="工程笔记" maxlength="12000"></textarea><p>笔记保存在工程里。离开文本框后可撤销。</p>${nav('save','Save project')}`)
            const input=get<HTMLTextAreaElement>('textarea'),p=owner
            input.value=String(MetaData.read(p.rootBox,noteId)??'')
            input.onchange=()=>{if(service.hasProfile&&service.project===p)p.editing.modify(()=>MetaData.store(p.rootBox,input.value,noteId),true)}
        }else if(id==='activity'){
            panel('Notifications','<div class="wb-feed"></div>');renderLog()
        }else if(id==='settings'){
            panel('<span class="ft-settings-brand"><img class="ft-inline-logo" src="'+(import.meta.env?.BASE_URL ?? "/")+'flowtu-wordmark.png?v=26f" alt="FlowTU" draggable="false">Studio</span>',`<h3>Music provider</h3>${nav('music-workbench','音乐工作台')}<p class="wb-status">正在查询平台音乐权限…</p><p>Lyria 生成时会向 Google 发送指令、和弦走向、节拍及其他声部的音乐特征。局部重绘优先使用原签名版本。没有可用签名时，会自动附上目标轨的器乐选区和前后乐句。手动添加的参考音频也会随请求发送。按请求计费。音频分轨根据来源选择服务，提交前请核对接收方。</p><p>Mureka 支持哼唱成歌、歌曲续写和分轨。使用参考时会上传音频，提交前请确认模型与选区。</p>${nav('stem','Stem Generation')}${nav('separate','音频分轨')}${smart?nav('hum','哼唱成歌'):mureka?nav('arrange','哼唱成歌'):nav('hum','哼唱成歌')+nav('isolate','Instrumental edits')}<h3>Workspace</h3>${nav('keyboard-settings','快捷键与外观')}<div class="wb-clock-settings"><label>时间格式<select aria-label="时间格式"><option value="time">时间</option><option value="timecode">时间码</option><option value="frames">时间 + 帧</option></select></label><label>帧率<select aria-label="帧率"></select></label></div>${nav('models','模型与账号')}${nav('calibrate-tempo','校准速度')}${nav('guide','快捷键与操作')}`)
            const [format,fps]=element.querySelectorAll<HTMLSelectElement>('.wb-clock-settings select')
            const locale=document.createElement('label')
            locale.className='wb-locale-settings'
            locale.innerHTML='Language <select data-workbench-language></select>'
            get('.wb-body').prepend(locale)
            format.value=timeSettings.display
            FRAME_RATES.forEach(rate=>fps.add(new Option(rate.label,rate.id)))
            selectFrameRate(fps,timeSettings.fps)
            format.onchange=()=>setTimeSettings({display:format.value as TimeDisplayMode})
            fps.onchange=()=>setTimeSettings({fps:fps.value})
            void studioJson<{configured:boolean,mureka?:{configured:boolean}}>(studioRoutes['music/status'],{headers:localStemHeaders}).then(s=>{
                if(revision===rev){
                    const ready=[s.configured&&'Lyria',s.mureka?.configured&&'Mureka'].filter(Boolean)
                    get('.wb-status').textContent=ready.length?ready.join('、')+' · 平台已开通':'当前账号未开通音乐模型'
                }
            }).catch(e=>{if(revision===rev)get('.wb-status').textContent=e instanceof Error?e.message:'无法查询平台音乐权限。'})
        }else if(id==='tools'){
            panel('Studio tools',`<h3>分析与配器</h3>${nav('analyze-chords','分析和弦')}${nav('calibrate-tempo','校准速度')}${nav('split-instruments','按乐器拆分')}${nav('match-instruments','自动匹配音色')}${nav('models','模型与账号')}<h3>音乐工作台</h3>${nav('music-workbench','音乐工作台')}${smart?nav('hum','哼唱成歌')+nav('backing','人声配伴奏')+nav('remix','Remix')+nav('lyrics','局部改词'):mureka?nav('arrange','哼唱成歌')+nav('edit','Remix · 重新编曲'):nav('hum','哼唱成歌')}${nav('song-gen','原创歌曲')}${nav('stem',mureka?'新增独奏轨':'生成单声部')}${nav('inspire','参考创作')}${nav('extend','上下文扩写')}${nav('replace',mureka?'局部改词':'局部重绘')}${nav('separate','音频分轨')}${mureka?'':nav('sample','循环采样')+nav('add-part','添加声部')+nav('arrange','重新编曲')+nav('edit','自由编辑')+nav('isolate','提取声部')+nav('remove','移除声部')+nav('swap','替换乐器')}<h3>EXTENSIONS</h3>${nav('voice','Voice Conversion')}${nav('amp','Amp Modeler')}${nav('mastering','Cloud Mastering')}${nav('transcription','Transcription')}<h3>LOCAL</h3>${nav('inspector','Clip Editor')}${nav('composer','MIDI 配器与局部替换')}${nav('video','导入视频')}${nav('settings','服务设置')}`)
        }else if(id==='guide'){
            panel('操作指南',`${nav('keyboard-settings','快捷键与外观')}<p>空格　播放 / 暂停</p><p>回车　回到开头　　Esc　取消选区</p><p>单击音频或 MIDI 片段选中整段。单击标尺或空白处可取消选区并移动播放头。点「＋ 创作」输入指令，右键片段内的选区可选「局部重绘」。点底部「选区」可改成 1、2、4 或 8 小节。点「自动」选择生成或编辑功能，点「乐器」选择声部。点右下角的 OLA 可查看对话、选择 GPT 或配置模型。</p><p>拖动标尺选择全局范围，拖动音轨选择该轨上的范围。拖动选区两端可调整起止点。</p><p>⌘ Z　撤销　　⇧ ⌘ Z　重做</p><p>单击片段标题选中整段，拖动标题可移动片段，拖边缘可裁切。双击编辑或点「…」查看片段操作。</p><p>点循环按钮试听选区，再次点击恢复原导出范围。</p><p>生成结果自动插入选区下方的新轨道，记录中可试听完整版本。</p>${nav('inspector','Clip Editor')}${nav('tools','Studio tools')}`)
        }else if(id==='community-template'){
            panel('发布工程模版到社区','')
            const publisher=mountTemplatePanel(get('.wb-body'),service,()=>selection,options.canPublish)
            detach=publisher.dispose
            updateTemplate=publisher.refresh
        }else if(pending[id]){
            const [title,code,label,help]=pending[id]
            panel(title,`<h3>${label}</h3><p>${help}</p><div class="wb-insert"></div>${
                id==='remote'?nav('guide','Shortcuts'):
                nav('library','Library')+nav('fx','Open effects')+nav('rec','Record')}`)
            if(id!=='remote')detach=attachExtension(get('.wb-insert'),code,service,()=>selection,options.tell)
        }
        if(page==='tools'||page==='settings')updatePartTools()
    }
    return {show,hide,log,refresh(s:SimpleSelection){
        selection=s
        if(page&&service.hasProfile&&owner!==service.project)show(page)
        else if(page==='tools'||page==='settings')updatePartTools()
        else if(page==='library')library()
        else if(page==='community-template')updateTemplate?.()
        else if(page==='notes'&&document.activeElement!==get('textarea'))get<HTMLTextAreaElement>('textarea').value=String(MetaData.read(owner.rootBox,noteId)??'')
    },dispose(){hide();audition.dispose()}}
}
