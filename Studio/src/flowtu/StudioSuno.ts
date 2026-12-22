import {modelDialog} from './StudioModels'
import type {BeginGeneration} from './GenerationPulse'
import type {SimpleSelection} from './simple-types'
import type {StudioHarmony} from './StudioHarmony'
import {scoreContext} from './StudioActions'

type Setup={
    host:HTMLElement,area:SimpleSelection,prompt:string,harmony:StudioHarmony,mode:'key'|'oauth',
    valid:()=>boolean,release:()=>void,begin:BeginGeneration,accept:(blob:Blob,area:SimpleSelection,name:string,description:string,valid:()=>boolean)=>Promise<void>
}
export function prepareSuno({host,area,prompt,harmony,mode,valid,release,begin,accept}:Setup){
    const range=area.end-area.start
    const dialog=modelDialog('Suno · 新建音轨',`
      <div class="fm-range"><strong>${area.start.toFixed(2)} s　${range>0?'—　'+area.end.toFixed(2)+' s':'播放头'}</strong>
        <span>${mode==='oauth'?'Suno 账号':'Suno Platform Key'}</span></div>
      <p>将发送下方文字和节拍参数，原音频留在本机。实际时长和节拍由 Suno 决定。</p>
      <textarea aria-label="Suno 创作描述" maxlength="3000" rows="5"></textarea>
      <details><summary>参考和弦与旋律</summary><p></p></details>
      <div class="fm-controls"><label><input type="checkbox" checked> 纯器乐</label>
        <button class="fm-primary">生成并加入新轨</button></div>
      <p class="fm-cost">生成会消耗 Suno 额度。自动插入首个可下载版本，其余版本请在 Suno 查看。取消等待后，已提交的任务仍可能计费。</p>
      <div class="fm-follow" hidden><a target="_blank" rel="noreferrer noopener">在 Suno 查看 ↗</a>
        <button class="fm-download" hidden>使用 1 次下载额度并插入</button>
        <label>导入下载的音频<input type="file" accept="audio/wav,audio/mpeg,.wav,.mp3"></label></div>`)
    const out=dialog.querySelector('output')!,desc=dialog.querySelector('textarea')!
    const run=dialog.querySelector<HTMLButtonElement>('.fm-primary')!,download=dialog.querySelector<HTMLButtonElement>('.fm-download')!
    const follow=dialog.querySelector<HTMLElement>('.fm-follow')!,url=dialog.querySelector('a')!
    const file=dialog.querySelector<HTMLInputElement>('[type=file]')!,instrumental=dialog.querySelector<HTMLInputElement>('[type=checkbox]')!
    const controller=new AbortController()
    const guide=scoreContext(harmony,true)
    dialog.querySelector('details p')!.textContent=guide
    desc.value=prompt
    instrumental.checked=!/演唱|歌词|唱歌|主唱|歌手|vocals?|singing|lyrics/i.test(prompt)
    let ticket='',running=false,submitted=false
    async function request(fromFile?:File){
        if(running||!dialog.open)return
        if(!valid()){out.textContent='工程或选区已变化，请核对后再创建。';return}
        if(!fromFile&&!ticket&&submitted)return
        const text=desc.value.trim()
        if(!fromFile&&!ticket&&(!text||text.length>3000)){out.textContent='请输入 1 到 3000 字的描述。';return}
        if(!fromFile&&!ticket&&range>360){out.textContent='选区超过 6 分钟，请缩短选区。';return}
        if(fromFile&&(!fromFile.size||fromFile.size>120*1024*1024||!/\.(wav|mp3)$/i.test(fromFile.name))){out.textContent='请选择 120 MB 以内的 WAV 或 MP3。';return}
        const downloading=!!ticket
        running=true;submitted=true
        run.disabled=download.disabled=file.disabled=desc.disabled=instrumental.disabled=true
        const label=fromFile?'导入音频':downloading?'下载到新轨':'Suno 正在生成'
        const finish=begin(area,label)
        out.textContent=label+'…'
        const timer=window.setTimeout(()=>controller.abort(),330000)
        try{
            let blob:Blob
            if(fromFile)blob=fromFile
            else{
                const body=downloading?{mode,ticket,allowDownloadCredit:true}:{
                    mode,prompt:[text,guide].join('\n').slice(0,3000),bpm:harmony.bpm,
                    duration:range>0?range:undefined,key:harmony.confidence.key>.25?harmony.key:undefined,instrumental:instrumental.checked
                }
                ticket='';download.hidden=true
                const response=await fetch('/api/flowtu/suno/'+(downloading?'download':'generate'),{
                    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal})
                if(response.status===202){
                    const data=await response.json()
                    const dest=new URL(data.url)
                    if(dest.protocol!=='https:'||!['suno.com','platform.suno.com'].includes(dest.hostname))throw Error('请直接前往 Suno 查看任务。')
                    ticket=data.ticket||'';url.href=dest.href;follow.hidden=false
                    download.hidden=!ticket
                    out.textContent=data.message
                    return
                }
                if(!response.ok){
                    const msg=await response.json().catch(()=>({}))
                    throw Error(msg.error||'未获取音频，请前往 Suno 查看。')
                }
                blob=await response.blob()
                if(!blob.type.startsWith('audio/')||!blob.size)throw Error('没有收到可用音频。')
            }
            if(!dialog.open)return
            if(!fromFile)controller.signal.throwIfAborted()
            await accept(blob,{...area},'Suno · '+text.slice(0,28),text,()=>dialog.open&&valid()&&!controller.signal.aborted)
            dialog.close()
        }catch(e){
            if(dialog.open){
                out.textContent=controller.signal.aborted?'等待超时，请先在 Suno 查看任务。':e instanceof Error?e.message:'请检查曲库与下载权限。'
                if(!url.hasAttribute('href'))url.href=mode==='oauth'?'https://suno.com/':'https://platform.suno.com/'
                follow.hidden=false
            }
        }finally{
            clearTimeout(timer);finish();running=false;download.disabled=file.disabled=false
        }
    }
    const close=()=>{if(!dialog.isConnected)return;release();controller.abort();dialog.close();dialog.remove()}
    dialog.onclose=close
    run.onclick=()=>void request()
    download.onclick=()=>void request()
    file.onchange=()=>{const f=file.files?.[0];file.value='';if(f)void request(f)}
    host.closest('.ft-simple')!.append(dialog)
    dialog.showModal()
    return close
}
