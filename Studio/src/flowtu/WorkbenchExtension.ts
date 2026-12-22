import type {StudioService} from '../service/StudioService'
import {selectedReference} from './WorkbenchAudio'
import type {SimpleSelection} from './simple-types'

// These optional extensions have no platform quote contract yet. Keep previews local.
export function attachExtension(host:HTMLElement,kind:string,service:StudioService,selection:()=>SimpleSelection,tell:(s:string)=>void){
    let reading=0
    const form=document.createElement('section')
    form.className='wb-extension'
    form.innerHTML=`<label>Source</label><div class="wb-line"><button type="button">选择文件</button><button type="button">使用已选片段</button></div>
        <input type="file" accept=".wav,.mp3" hidden><small>WAV / MP3 · 10 MB</small><audio controls hidden></audio>
        <p class="wb-status"></p>`
    form.querySelector('p')!.textContent=kind+' · 暂未开放平台报价，仅支持本机试听。'
    host.append(form)
    const file=form.querySelector('input')!,[browse,clip]=form.querySelectorAll('button')
    const preview=form.querySelector('audio')!
    function release(player:HTMLAudioElement){
        player.pause()
        if(player.src)URL.revokeObjectURL(player.src)
        player.removeAttribute('src');player.hidden=true
    }
    async function load(selected?:File){
        const rev=++reading
        try{
            const input=selected??await selectedReference(service,selection())
            if(rev!==reading)return
            if(!/\.(mp3|wav)$/i.test(input.name)||!input.size||input.size>10*1024*1024)throw Error('请选择 10 MB 内的 WAV 或 MP3。')
            release(preview)
            form.querySelector('small')!.textContent=input.name
            preview.src=URL.createObjectURL(input);preview.hidden=false
        }catch(e){if(rev===reading)tell(e instanceof Error?e.message:String(e))}
    }
    browse.onclick=()=>file.click()
    clip.onclick=()=>void load()
    file.onchange=()=>{if(file.files?.[0])void load(file.files[0]);file.value=''}
    return ()=>{reading++;release(preview);form.remove()}
}
