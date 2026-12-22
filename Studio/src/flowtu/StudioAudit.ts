import {auditItems,auditLabels,auditStatusEvent,type AuditStatus} from './studio-audit-items'
import './studio-audit.css'

// The project router may replace the initial search string before Studio mounts.
const startEnabled=typeof location!=='undefined'&&new URLSearchParams(location.search).get('audit')==='1'

export function installStudioAudit(root:HTMLElement,signal:AbortSignal){
    let status:AuditStatus|null|undefined
    const legend=document.createElement('aside')
    legend.className='studio-audit'
    legend.ariaLabel='功能标记'
    legend.innerHTML=`<header><button type="button" aria-expanded="true" aria-controls="studio-audit-list">功能标记
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button>
        <button type="button" aria-label="关闭功能标记" title="关闭功能标记">×</button></header>
        <section id="studio-audit-list"></section>`
    const [fold,exit]=legend.querySelectorAll('button')
    const list=legend.querySelector('section')!
    const marked=new Map<HTMLButtonElement,string|null>()
    const tips=new Map<string,{kind:string,note:string}>()
    let zones:HTMLElement[]=[]
    function clear(){
        for(const [button,title] of marked){
            delete button.dataset.auditKind
            delete button.dataset.auditNote
            if(title===null)button.removeAttribute('title')
            else button.title=title
        }
        marked.clear()
    }
    function mark(){
        clear()
        for(const zone of zones){
            for(const button of zone.querySelectorAll<HTMLButtonElement>('button[data-do],button[data-provider]')){
                const tip=tips.get(button.dataset.do??button.dataset.provider!)
                if(!tip)continue
                marked.set(button,button.getAttribute('title'))
                button.dataset.auditKind=tip.kind
                button.dataset.auditNote=tip.note
                if(!zone.matches('.wb-nav,.wb-rail'))button.title=tip.note
            }
        }
    }
    // Observe only rebuilt menus. Never observe playback, the waveform, or the timeline.
    const observer=new MutationObserver(mark)
    function render(){
        observer.disconnect()
        zones=Array.from(root.querySelectorAll<HTMLElement>('.wb-nav,.wb-rail,.wb-actions,.wb-menu,.wb-panel,.fa-choices'))
        for(const zone of zones)if(zone.matches('.wb-menu,.wb-panel,.fa-choices'))observer.observe(zone,{childList:true})
        list.replaceChildren()
        tips.clear()
        const items=auditItems(status)
        for(const [kind,label] of Object.entries(auditLabels)){
            const group=items.filter(item=>item.kind===kind)
            if(!group.length)continue
            const heading=document.createElement('h4')
            heading.dataset.auditKind=kind
            heading.textContent=label
            list.append(heading)
            for(const {actions,text,tip} of group){
                const row=document.createElement('p')
                row.textContent=text
                list.append(row)
                // Show missing service before duplicate entry when both apply.
                for(const id of actions)if(!tips.has(id))tips.set(id,{kind,note:label+' · '+(tip??text)})
            }
        }
        const note=document.createElement('small')
        note.textContent=status===undefined?'正在读取服务状态…':status===null?'服务状态不可用，暂不标记未配置项。'
            :'按当前会话配置标记，未验证实际生成能力。'
        list.append(note)
        mark()
    }
    function close(){
        observer.disconnect()
        zones=[]
        clear()
        legend.remove()
        root.removeAttribute('data-studio-audit')
    }
    function toggle(){
        if(signal.aborted)return
        if(legend.parentNode){close();return}
        root.setAttribute('data-studio-audit','')
        root.append(legend)
        fold.setAttribute('aria-expanded','true')
        list.hidden=false
        render()
    }
    fold.onclick=()=>{
        list.hidden=!list.hidden
        fold.setAttribute('aria-expanded',String(!list.hidden))
    }
    exit.onclick=close
    root.addEventListener(auditStatusEvent,event=>{
        status=(event as CustomEvent<AuditStatus|null>).detail
        if(legend.parentNode)render()
    },{signal})
    signal.addEventListener('abort',close,{once:true})
    if(startEnabled)toggle()
    return {toggle}
}
