import {musicEndpoint, platformFetch} from './studio-transport.mjs'
import {studioJson, studioRoutes} from './studio-api.ts'
import type {StudioService} from '../service/StudioService'
import {readMusicReference} from './generation-audio'
import {selectedReference} from './WorkbenchAudio'
import {importMedia} from './media-import'
import {timelinePosition} from './timeline-seek'
import {takeRegion} from './scoring-model'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {SimpleSelection} from './simple-types'

/** Optional providers are opt-in per operation. Local previews never post audio. */
export function attachExtension(host:HTMLElement,kind:string,service:StudioService,selection:()=>SimpleSelection,tell:(s:string)=>void){
    const p=service.project
    const controller=new AbortController(),signal=controller.signal
    const job=kind.includes('training')||kind==='transcription'
    const form=document.createElement('section')
    form.className='wb-extension'
    form.innerHTML=`<label>Source</label><div class="wb-line"><button type="button">选择文件</button><button type="button">使用已选片段</button></div>
        <input type="file" accept=".wav,.mp3" hidden><small>WAV / MP3 · 10 MB</small><audio controls hidden></audio>
        <label>${job?'任务名称':kind==='separate'?'目标声部':'模型名称或 ID'}<input type="text" maxlength="120" autocomplete="off" placeholder="${kind==='separate'?'Drums, vocals, bass…':'Model'}"></label>
        <p class="wb-status">正在读取接口配置…</p>
        <button type="button" disabled>${job?'提交任务':'处理音频'}</button>
        <audio controls hidden></audio><button type="button" hidden>加入新轨道</button>`
    host.append(form)
    const [file,model]=form.querySelectorAll('input'),[browse,clip,generate,insert]=form.querySelectorAll('button')
    const [preview,answer]=form.querySelectorAll('audio')
    const message=form.querySelector('p')!
    let source:File|undefined,output:File|undefined,recipient='',busy=false,position=0,reading=0
    function update(){
        generate.disabled=!recipient||!source||busy
        browse.disabled=clip.disabled=model.disabled=busy
        insert.disabled=busy
    }
    function release(player:HTMLAudioElement){
        player.pause()
        if(player.src)URL.revokeObjectURL(player.src)
        player.removeAttribute('src');player.hidden=true
    }
    function reset(){
        release(preview);release(answer);insert.hidden=true;source=output=undefined;update()
    }
    async function load(selected?:File){
        const rev=++reading
        const current=selection()
        const start=selected?timelinePosition(p):Math.round(p.tempoMap.secondsToPPQN(current.start))
        try{
            const input=selected??await selectedReference(service,current)
            if(signal.aborted||rev!==reading)return
            if(!/\.(mp3|wav)$/i.test(input.name)||!input.size||input.size>10*1024*1024)throw Error('请选择 10 MB 内的 WAV 或 MP3。')
            reset();position=start;source=input
            form.querySelector('small')!.textContent=input.name
            preview.src=URL.createObjectURL(input);preview.hidden=false;update()
        }catch(e){if(!signal.aborted)tell(e instanceof Error?e.message:String(e))}
    }
    void studioJson<{recipients?:Record<string,string>}>(studioRoutes['music/status'],{signal}).then(data=>{
        if(signal.aborted)return
        recipient=data.recipients?.[kind]||''
        message.textContent=recipient?'提交时会把所选音频发送至 '+recipient+'，可能产生费用。':kind+' · 接口已预留，可在本机试听素材'
        update()
    }).catch(e=>{if(!signal.aborted)message.textContent=e instanceof Error?e.message:'扩展服务不可用。'})
    browse.onclick=()=>file.click()
    clip.onclick=()=>void load()
    file.onchange=()=>{if(file.files?.[0])void load(file.files[0]);file.value=''}
    generate.onclick=async()=>{
        if(!source||!recipient||busy)return
        busy=true;update();preview.pause();release(answer);output=undefined;insert.hidden=true
        message.textContent='正在处理…'
        try{
            const reference=await readMusicReference(source)
            const r=await platformFetch(musicEndpoint+'generate',{method:'POST',headers:{'Content-Type':'application/json'},signal,
                body:JSON.stringify({kind,reference,model:model.value.trim()})})
            if(!r.ok)throw Error((await r.json()).error||'处理失败')
            if(job){message.textContent='已提交任务 '+(await r.json()).jobId;return}
            const blob=await r.blob()
            if(signal.aborted)return
            output=new File([blob],kind+(blob.type.includes('wav')?'.wav':'.mp3'),{type:blob.type})
            answer.src=URL.createObjectURL(output);answer.hidden=insert.hidden=false
            message.textContent='来自 '+recipient+'，可试听后加入新轨道。'
        }catch(e){if(!signal.aborted)message.textContent=e instanceof Error?e.message:String(e)}
        finally{busy=false;update()}
    }
    insert.onclick=async()=>{
        if(!output||busy||!service.hasProfile||service.project!==p)return
        busy=true;update();answer.pause()
        try{
            const id=await importMedia(service,output,{kind:'new'},position)
            if(service.hasProfile&&service.project===p){
                const region=takeRegion(p,id)
                if(region instanceof AudioRegionBoxAdapter)region.box.file.targetAddress.ifSome(s=>p.keepSampleInStorage(s.uuid))
                tell('已添加到新轨道。')
            }
        }catch{tell('无法导入处理后的音频。')}
        finally{busy=false;update()}
    }
    return ()=>{controller.abort();reset();form.remove()}
}
