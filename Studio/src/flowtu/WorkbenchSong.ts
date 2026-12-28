import type {Project} from '@opendaw/studio-core'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import type {SimpleSelection} from './simple-types'
import {liteTracks} from './lite-track-edit'
import {songInfo,storeSongInfo,type SongInfo} from './SongInfo'
import {transcribeSong} from './SongTranscription'
import {caption} from './workbench-copy'

// A highlighted phrase may refer to a whole song. Only a listening pass over
// the entire source can be stored as a file-wide transcription.
function selectedSong(p:Project,area:SimpleSelection){
    if(area.placement||!(area.end>area.start))return
    const row=liteTracks(p).find(r=>area.trackId?r.id===area.trackId:r.clips.some(c=>c.id===area.clipId))
    const clips=row?.clips.filter(c=>c.start<area.end&&c.end>area.start&&(area.clipId?area.clipId===c.id:!c.region.mute))
    if(clips?.length!==1)return
    const {id,start,end,region}=clips[0]
    if(!(region instanceof AudioRegionBoxAdapter))return
    const file=region.optFile.unwrapOrNull()
    const full=file&&region.isPlayModeNoStretch&&!region.loopOffset&&!region.waveformOffset.getValue()&&!file.startInSeconds&&
        Math.abs(file.endInSeconds-(end-start))<.002&&Math.abs(start-area.start)<.002&&Math.abs(end-area.end)<.002
    return {id,full,info:songInfo(p,id),file:file?.box}
}

type Controls={canEdit:()=>boolean,apply:(value:string)=>void,rewrite:(value:string)=>void}
type Attached={info?:SongInfo,file?:Blob,version?:string}
export function workbenchSong(root:HTMLDetailsElement,service:StudioService,actions:Controls){
    root.innerHTML=`<summary><strong>歌曲资料</strong><span></span></summary>
        <section></section>
        <div><button type="button" data-song="listen">识别歌词与风格</button>
        <button type="button" data-song="rewrite">局部改词</button></div>
        <small role="status"></small>`
    const label=root.querySelector('summary span')!,fields=root.querySelector('section')!,status=root.querySelector('small')!
    const listen=root.querySelector<HTMLButtonElement>('[data-song=listen]')!
    const rewrite=root.querySelector<HTMLButtonElement>('[data-song=rewrite]')!
    const tip='将所选音频分段发送给 GPT，每段最多 60 秒，按次计费。'
    let project:Project|undefined,area:SimpleSelection={start:0,end:0},attachment:Attached|undefined
    let clip:ReturnType<typeof selectedSong>,data:SongInfo|undefined,session:AbortController|undefined
    let showAnalysis:SongInfo|undefined,pending=false,previous='',canApply=false
    const stop=()=>{session?.abort();session=undefined}
    function render(){
        const info={...data,...showAnalysis}
        const state=JSON.stringify([info,canApply])
        if(previous!==state){
            previous=state
            label.textContent=caption(info.origin==='studio'?'生成记录':info.origin==='tags'?'文件标签':
                info.analysisLyrics||info.analysisStyle?'音频识别':'未找到原文')
            fields.replaceChildren()
            function field(name:string,value?:string,kind?:'lyrics'|'prompt'){
                if(!value)return
                const head=document.createElement('header'),box=document.createElement('textarea')
                head.textContent=caption(name)
                box.readOnly=true
                box.spellcheck=false
                box.value=value
                box.setAttribute('aria-label',caption(name))
                box.rows=kind==='lyrics'?5:3
                if(kind)box.dataset.field=kind
                if(kind==='prompt'&&canApply){
                    const apply=document.createElement('button')
                    apply.type='button'
                    apply.textContent=caption('填入描述')
                    apply.onclick=()=>{if(!pending&&!session)actions.apply(value)}
                    head.append(apply)
                }
                fields.append(head,box)
            }
            if(info.prompt)field('原始提示词',info.prompt,'prompt')
            else field('创作描述（资产库）',info.creationDescription,'prompt')
            field('风格',info.style,'prompt')
            field('原始歌词',info.lyrics,'lyrics')
            if(info.modelLyrics!==info.lyrics)field('模型返回的歌词',info.modelLyrics,'lyrics')
            field('歌词转写（请核对）',info.analysisLyrics,'lyrics')
            field('风格参考（AI 推断）',info.analysisStyle,'prompt')
            if(info.plan){
                const plan=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('textarea')
                summary.textContent=caption('歌曲计划')
                body.rows=6
                body.readOnly=true
                body.value=info.plan
                body.setAttribute('aria-label',summary.textContent)
                plan.append(summary,body)
                fields.append(plan)
            }
            if(!info.prompt&&!info.creationDescription){
                const note=document.createElement('p')
                note.textContent=caption('没有保存原始提示词。音频识别只能推断风格。')
                fields.append(note)
            }
        }
        listen.hidden=!clip&&!attachment?.file
        listen.title=caption(tip)
        listen.textContent=caption(session?'取消':'识别歌词与风格')
        listen.disabled=!session&&(pending||!actions.canEdit())
        rewrite.hidden=!clip
        rewrite.disabled=!!session||pending||!actions.canEdit()
        rewrite.title=caption('先在时间线上框选乐句，可选中上方歌词带入修改。')
        for(const b of fields.querySelectorAll('button'))b.disabled=pending||!!session
    }
    rewrite.onclick=()=>{
        const boxes=fields.querySelectorAll<HTMLTextAreaElement>('[data-field=lyrics]')
        const box=Array.from(boxes).find(t=>t.selectionEnd>t.selectionStart)
        actions.rewrite(box?box.value.slice(box.selectionStart,box.selectionEnd):'')
    }
    listen.onclick=async()=>{
        if(session){stop();status.textContent='';render();return}
        if(!project||pending||!actions.canEdit())return
        const job=session=new AbortController(),p=project,selected=clip,range=area
        status.textContent=caption('正在识别选区…')
        render()
        try{
            const result=await transcribeSong(service,range,attachment?.file,job.signal)
            if(session!==job||!service.hasProfile||service.project!==p)return
            if(!result.lyrics&&!result.prompt)throw Error('未识别到歌词或风格。')
            const extra:SongInfo={}
            if(result.lyrics)extra.analysisLyrics=result.lyrics
            if(result.prompt)extra.analysisStyle=result.prompt
            if(selected?.full&&selected.file&&actions.canEdit()&&selectedSong(p,range)?.file===selected.file){
                const current=songInfo(p,selected.id)??{origin:'analysis' as const}
                data={...current,...extra}
                p.editing.modify(()=>storeSongInfo(p,selected.id,{...current,...extra}),true)
            }else showAnalysis=extra
            status.textContent=caption(result.lyrics?'歌词转写（请核对）':'未识别到歌词。')
        }catch(error){
            if(session===job)status.textContent=caption(error instanceof Error?error.message:String(error))
        }finally{if(session===job){session=undefined;render()}}
    }
    return {
        refresh(p:Project|undefined,s:SimpleSelection,attached:Attached|undefined,busy:boolean,apply:boolean){
            const next=p&&!attached?selectedSong(p,s):undefined
            if(project!==p||clip?.id!==next?.id||clip?.file!==next?.file||area.start!==s.start||area.end!==s.end||
                attachment?.file!==attached?.file||attachment?.version!==attached?.version){
                stop()
                status.textContent=''
                showAnalysis=undefined
                previous=''
            }
            area={...s}
            project=p
            pending=busy
            canApply=apply
            clip=next
            attachment=attached
            data=attached?.info??next?.info
            root.hidden=!p||!next&&!attached
            if(!root.hidden)render()
        },
        stop
    }
}
