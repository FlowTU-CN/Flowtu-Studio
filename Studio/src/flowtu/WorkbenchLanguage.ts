import {studioLanguages,studioLanguage,setStudioLanguage,watchStudioLanguage,languageCode,tr} from './studio-language'
import {caption} from './workbench-copy'
import './workbench-language.css'

// Only the independent Studio surface and its own portalled dialogs. Don't
// observe the engine's hidden controls or write into the project graph.
const surfaces='dialog[data-studio-confirm],.ft-music-quote,.ft-range-replacement,.ft-simple,.ft-st-popover,.ft-tempo-dialog,.ft-studio-settings,.ft-project-library,.ft-file-destination,.flowtu-video-import,.ft-accounts,.ft-room,.ft-piano,.ft-palette,.ft-saved-projects,.ft-export-dialog,.ft-color-menu,.ft-work-dialog,.ft-asset-review'
const skip='style,script,svg,canvas,kbd:not(.ft-st-popover kbd),code,pre,[data-no-i18n],[contenteditable=true],.ft-room-cursors,.fp-notes,.wb-bars,.fs-clock,.ft-st-knob,.ft-st-line,.fg-elapsed,.ft-st-grid-marks'
const dataLabels='.sc-list>div>span,.ft-range-replacement p,textarea,.fs-master output,.mm-fx-target option,.ft-st-name,.ft-st-handle,.ft-st-section,.ft-st-preview span,.wb-asset strong,.wb-asset small,.ft-project-item strong,[data-user-name],.fa-user,.fg-linked strong:not([data-linked-label]),.fg-flow span,.fg-attached span,.fg-take b,.fg-take p,.wb-extension small,.fr-people span,.fr-people b,.mm-name,.ft-st-title,.ft-tempo-source,.ft-media-import select[name=track] option'
const attrs=['title','aria-label','placeholder','aria-description','data-tip','data-short','data-audit-note','aria-valuetext','data-night-loading']
type Original={source:string,shown:string}
export function installWorkbenchLanguage(root:HTMLElement,signal:AbortSignal,repaint:()=>void){
    const doc=root.ownerDocument
    const originals=new WeakMap<Node,Original>(),attributes=new WeakMap<Element,Map<string,Original>>()
    const closing=new WeakSet<Element>()
    const nav=doc.createElement('label')
    nav.className='wb-locale-rail'
    nav.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4.1" ry="9"/><path d="M3 12h18M5 6.5q7 4 14 0M5 17.5q7-4 14 0"/></svg><select data-workbench-language></select>'
    root.querySelector('.wb-nav [data-do=settings]')?.before(nav)
    function picker(select:HTMLSelectElement){
        if(!select.options.length){
            for(const [id,label] of Object.entries(studioLanguages))select.add(new Option(label,id))
            select.addEventListener('change',()=>{
                const lang=languageCode(select.value)
                if(!lang)return
                setStudioLanguage(lang)
                const url=new URL(location.href)
                url.searchParams.set('lang',lang==='zh-CN'?'zh':lang)
                history.replaceState(history.state,'',url)
            })
        }
        select.value=studioLanguage()
        const label=tr('Language')
        if(select.getAttribute('aria-label')!==label)select.setAttribute('aria-label',label)
        const title=label+' · '+studioLanguages[studioLanguage()]
        if(select.title!==title)select.title=title
    }
    function prepare(el:Element){
        if(el.hasAttribute('data-workbench-language')){picker(el as HTMLSelectElement);return}
        if(el.matches('option')&&el.parentElement?.hasAttribute('data-workbench-language'))return
        if(!el.matches(dataLabels)){
            for(const n of el.childNodes){
                if(n.nodeType!==3||!n.nodeValue?.trim())continue
                const previous=originals.get(n)
                const source=previous?.shown===n.nodeValue?previous.source:n.nodeValue
                const dialog=el.closest('dialog[data-studio-confirm]')
                if(dialog&&source.trim()==='Closing Project?'&&el.closest('h1'))closing.add(dialog)
                const discard=dialog&&closing.has(dialog)&&source.trim()==='Yes'&&el.closest('footer')
                const shown=caption(discard?'放弃更改':source)
                if(shown!==n.nodeValue){
                    if(el.localName==='option'&&!el.hasAttribute('value'))el.setAttribute('value',source.trim())
                    n.nodeValue=shown
                }
                if(source!==shown||previous)originals.set(n,{source,shown})
            }
        }
        if(el.matches('.sc-list>div,.ft-st-title,.fg-take p,.wb-asset strong,.ft-project-item strong,.mm-name,[data-user-name]'))return
        for(const key of attrs){
            const value=el.getAttribute(key)
            if(!value||key==='aria-label'&&el.classList.contains('ft-st-handle'))continue
            const map=attributes.get(el),prior=map?.get(key)
            const source=prior?.shown===value?prior.source:value
            // Preserve a user-named track even when its name is a UI term.
            const name=source.includes(' · ')&&(el.matches('.ft-st-section')?el.textContent:
                el.matches('.fa-target')?el.closest('.ft-agent')?.querySelector('.fa-area [data-user-name]')?.textContent:
                el.closest('.ft-st-head,.mm-strip:not(.mm-master)')?.querySelector('.ft-st-name,.mm-name')?.textContent)
            const shown=key==='title'&&el.matches('.mm-fx-target')?source:
                name&&source.startsWith(name+' · ')?name+' · '+caption(source.slice(name.length+3)):caption(source)
            if(value!==shown)el.setAttribute(key,shown)
            if(prior||source!==shown){
                const tracked=map??new Map<string,Original>()
                tracked.set(key,{source,shown})
                if(!map)attributes.set(el,tracked)
            }
        }
    }
    function scan(el:Element){
        if(el.matches(skip))return
        prepare(el)
        for(let child=el.firstElementChild;child;child=child.nextElementSibling)scan(child)
    }
    function refresh(){
        doc.documentElement.lang=studioLanguage()
        doc.title='FlowTU Studio · '+caption('Audio & MIDI Workstation')
        for(const surface of doc.querySelectorAll(surfaces))if(!surface.parentElement?.closest(surfaces))scan(surface)
        repaint()
    }
    refresh()
    const disconnect=watchStudioLanguage(refresh)
    const observer=new MutationObserver(records=>{
        const changed=new Set<Element>(),added=new Set<Element>()
        for(const r of records){
            const target=r.target.nodeType===1?r.target as Element:r.target.parentElement
            if(!target?.isConnected||r.type!=='attributes'&&target.matches('.fs-master output,.ft-st-line,.fs-clock *,.fg-elapsed'))continue
            if(r.type==='childList'){
                for(const n of r.addedNodes){
                    if(n.nodeType===1)added.add(n as Element)
                    else if(n.nodeType===3)changed.add(target)
                }
            }else changed.add(target)
        }
        for(const el of added){
            if(el.isConnected&&!added.has(el.parentElement!)&&el.closest(surfaces)&&!el.closest(skip))scan(el)
        }
        for(const el of changed){
            if(!added.has(el)&&el.closest(surfaces)&&!el.closest(skip))prepare(el)
        }
    })
    observer.observe(doc.body,{subtree:true,attributes:true,attributeFilter:attrs,characterData:true,childList:true})
    signal.addEventListener('abort',()=>{observer.disconnect();disconnect();nav.remove()},{once:true})
}
