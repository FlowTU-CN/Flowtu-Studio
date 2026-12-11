import type {StudioService} from '../service/StudioService'
import type {EditingTool} from './editing-state'
import {getExplicitTimelineSelection} from './timeline-selection'
import {toolKeyLabel, splitKeyLabel, keyProfile, onKeyProfileChange} from './tool-shortcuts'
import {createToolbarMenu} from './ToolbarMenu'
import {tr, watchStudioLanguage} from './studio-language'
import {regionDuplicateShortcut} from '../ui/shortcuts/RegionsShortcuts'
import './lite-edit-tools.css'

const paths = {
    more:'M12 5v14M5 12h14',
    select:'M5 3l14 10-7 1-4 7z',
    undo:'M9 5 4 10l5 5M5 10h9a6 6 0 0 1 6 6v2',
    redo:'m15 5 5 5-5 5m4-5h-9a6 6 0 0 0-6 6v2',
    split:'M7 5h-3v14h3m10-14h3v14h-3m-5-16v5m0 3v2m0 3v5',
    range:'M7 5H4v14h3M17 5h3v14h-3M9 12h6',
    trim:'M7 4v16M4 4h6M4 20h6m3-8h8m-3-3 3 3-3 3',
    stretch:'M3 5v14m18-14v14M5 12h14m-11-3-3 3 3 3m8-6 3 3-3 3',
    pitch:'M3 16h5l3-8 3 9 2-5h5m-4-5 3-3 3 3',
    reverse:'M4 5v14m16-14L8 12l12 7z',
    delete:'M4 6h16M9 6V3h6v3M6 6l1 14h10l1-14m-8 4v6m4-6v6',
    volume:'M3 16h4l5-9h5l4 5M5 14h4v4H5zm8-9h4v4h-4z',
    audio:'M3 11v2m4-6v10m4-14v18m4-14v10m4-6v2',
    mark:'M6 21V4h12l-3 4 3 4H6',
    cut:'m9 8 11 12M9 16 20 4M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    fade:'M3 5v14h18M5 17C12 17 9 6 20 5',
    mute:'M4 9h4l5-4v14l-5-4H4ZM17 9l5 6m0-6-5 6',
    erase:'m4 14 9-11 8 7-8 10H9Zm3-4 9 7m-4 3h9',
    copy:'M8 8h12v12H8zM16 5V3H3v13h2',
    paste:'M8 5H5v16h14V5h-3M9 3h6v4H9z',
    duplicate:'M8 8h13v13H8zM16 5V3H3v13h2m9-5v6m-3-3h6',
    pan:'M3 12h18M7 8v8m10-11v14',
    inspect:'M4 7h16M4 17h16M8 4v6m8 4v6',
    actions:'M5 6h14M5 12h14M5 18h14'
} as const

type Icon = keyof typeof paths
type Tool = {
    icon:Icon
    label:string
    target:()=>HTMLButtonElement|null
    shortcut?:()=>string
}
const glyph = (key:Icon) => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[key]+'"/></svg>'
const pinsKey = 'flowtu.studio.lite.toolbar-pins'
let storedPins: Icon[] | undefined

function readPins(candidates:readonly Tool[]): Icon[] {
    let values:unknown = storedPins
    try {
        const saved=localStorage.getItem(pinsKey)
        if(saved!==null)values=JSON.parse(saved)
    }
    catch { /* Retain the session choice when browser storage is unavailable. */ }
    if (!Array.isArray(values)) return ['range','trim']
    return [...new Set(values)].filter((value):value is Icon => candidates.some(tool=>tool.icon===value))
}

/** The compact command strip uses the very same buttons and validation as the Pro timeline. */
export function mountLiteEditTools(service:StudioService, slot:HTMLElement, native:HTMLElement) {
    const lite=slot.closest<HTMLElement>('.ft-lite')!
    const row=native.querySelector<HTMLElement>('.edit-main-row')!
    const info=row.querySelector('.edit-info')!
    const menu=createToolbarMenu('Pin tools',{closeOnAction:false})
    const automationMenu=createToolbarMenu('Automation')
    const plus=menu.trigger
    const selection=()=>service.hasProfile&&!!getExplicitTimelineSelection(service.project)
    const command=(name:string)=>native.querySelector<HTMLButtonElement>('[data-edit-action="'+name+'"]')
    const automation=(name:string)=>native.querySelector<HTMLButtonElement>('.flowtu-envelope-tools [data-kind="'+name+'"]')
    const mac=/Mac|iPhone|iPad/.test(navigator.platform)
    const mod=mac?'⌘':'Ctrl+'
    const mode=(id:EditingTool & Icon,label:string):Tool=>({icon:id,label,shortcut:()=>toolKeyLabel(id),
        target:()=>native.querySelector<HTMLButtonElement>('[data-tool="'+id+'"]')})
    const splitLabel=()=>selection()?'Split Range':'Split at Cursor'
    const split:Tool={icon:'split',label:'Split',target:()=>command(splitLabel()),
        shortcut:()=>selection()&&keyProfile()==='flowtu'?'B':splitKeyLabel().replace('Cmd/Ctrl+',mod).replace('Alt/Opt+',mac?'⌥':'Alt+')}
    const fixed:Tool[]=[
        {icon:'undo',label:'Undo',shortcut:()=>mod+'Z',target:()=>command('Undo')},
        {icon:'redo',label:'Redo',shortcut:()=>mod+(mac?'⇧':'Shift+')+'Z',target:()=>command('Redo')},
        split,
        {icon:'delete',label:'Delete',shortcut:()=>mac?'⌫':'Delete',target:()=>command(selection()?'Delete Range':'Delete')}
    ]
    const candidates:Tool[]=[
        {icon:'audio',label:'Import audio or MIDI',target:()=>lite.querySelector('.ft-lite-import-clip')},
        {icon:'mark',label:'Mark cue',shortcut:()=>'M',target:()=>lite.querySelector('.ft-lite-mark')},
        mode('select','Smart'),mode('trim','Trim'),mode('stretch','Time Stretch'),mode('range','Range selection'),
        mode('cut','Blade'),mode('fade','Fade'),mode('mute','Mute'),mode('erase','Erase'),
        {icon:'pitch',label:'Pitch Shift',target:()=>command('Pitch Shift')},
        {icon:'reverse',label:'Reverse',target:()=>command('Reverse')},
        {icon:'copy',label:'Copy',shortcut:()=>mod+'C',target:()=>command('Copy')},
        {icon:'paste',label:'Paste',shortcut:()=>mod+'V',target:()=>command('Paste')},
        {icon:'duplicate',label:'Duplicate',shortcut:()=>regionDuplicateShortcut.format().join(''),target:()=>command('Duplicate')},
        {icon:'inspect',label:'Clip Inspector',target:()=>native.querySelector('[data-action="audio-tools"]')}
    ]
    const envelopes:Tool[]=[
        {icon:'volume',label:'Volume',target:()=>automation('volume')},
        {icon:'pan',label:'Pan',target:()=>automation('panning')}
    ]
    let pins=readPins(candidates)
    const common=document.createElement('div'), pinned=document.createElement('div')
    common.className='ft-lite-fixed-tools';pinned.className='ft-lite-pinned-tools'
    slot.classList.add('ft-lite-edit-tools')
    slot.setAttribute('role','toolbar')
    menu.element.classList.add('ft-edit-add');menu.panel.classList.add('ft-lite-more-tools')
    automationMenu.element.classList.add('ft-lite-automation-menu')
    automationMenu.trigger.insertAdjacentHTML('afterbegin',glyph('volume'))
    const actionsIcon=document.createElement('span')
    actionsIcon.className='ft-lite-actions-icon';actionsIcon.innerHTML=glyph('actions')
    row.querySelector('.edit-actions-menu .flowtu-menu-trigger')!.prepend(actionsIcon)
    plus.replaceChildren();plus.innerHTML=glyph('more');plus.dataset.liteEdit='more'
    row.prepend(common)
    row.insertBefore(automationMenu.element,info)
    row.insertBefore(pinned,info)
    row.insertBefore(menu.element,info)
    const hint=document.createElement('span')
    hint.className='ft-lite-command-hint';hint.hidden=true;hint.setAttribute('role','tooltip')
    function showHint(b:HTMLButtonElement, text=b.title){
        if(!text || !b.isConnected)return
        if(!hint.isConnected)document.body.append(hint)
        hint.textContent=text;hint.hidden=false
        const rect=b.getBoundingClientRect(),width=hint.offsetWidth
        hint.style.left=Math.max(6,Math.min(window.innerWidth-width-6,rect.left+(rect.width-width)/2))+'px'
        hint.style.top=Math.max(4,rect.top-hint.offsetHeight-6)+'px'
    }
    const hideHint=()=>{hint.hidden=true}
    function bindHint(b:HTMLButtonElement) {
        b.addEventListener('pointerenter',()=>showHint(b))
        b.addEventListener('focus',()=>showHint(b))
        b.addEventListener('pointerleave',hideHint);b.addEventListener('blur',hideHint)
    }
    const bindings=new Map<HTMLButtonElement,{tool:Tool;caption?:HTMLSpanElement}>()
    function executeButton(tool:Tool, labeled=false) {
        const b=document.createElement('button')
        b.type='button';b.dataset.liteEdit=tool.icon;b.innerHTML=glyph(tool.icon)
        const caption=labeled?document.createElement('span'):undefined
        if(caption)b.append(caption)
        else bindHint(b)
        b.onclick=event=>{
            const target=tool.target()
            if(!target || target.disabled)return
            target.click()
            if(event.detail && document.activeElement===b && !labeled)
                lite.querySelector<HTMLElement>('.ft-lite-native [data-scope="regions"]')?.focus({preventScroll:true})
            const message=info.querySelector<HTMLOutputElement>('.edit-selection[data-error="true"]')
            if(target.dataset.editAction && command('Undo')?.parentElement===target.parentElement && message?.value)
                showHint(b,message.value)
            refresh()
        }
        bindings.set(b,{tool,caption})
        return b
    }
    common.append(...fixed.map(tool=>executeButton(tool)))
    automationMenu.panel.append(...envelopes.map(tool=>executeButton(tool,true)))
    bindHint(plus)
    const pinButtons=new Map(candidates.map(tool=>[tool.icon,executeButton(tool)]))
    const choices=candidates.map(tool=>{
        const button=document.createElement('button'),label=document.createElement('span')
        button.type='button';button.dataset.pinTool=tool.icon;button.innerHTML=glyph(tool.icon)
        button.append(label);menu.panel.append(button)
        button.onclick=()=>{
            const wasPinned=pins.includes(tool.icon)
            pins=wasPinned?pins.filter(icon=>icon!==tool.icon):[...pins,tool.icon]
            storedPins=pins
            try {localStorage.setItem(pinsKey,JSON.stringify(pins))} catch { /* Session choice is still active. */ }
            renderPins()
            if(!wasPinned)pinned.scrollLeft=pinned.scrollWidth
            menu.reposition()
            refresh()
        }
        return {tool,button,label}
    })
    function renderPins() {
        pinned.replaceChildren(...pins.map(icon=>pinButtons.get(icon)!))
        pinned.hidden=pins.length===0
    }
    function refresh() {
        slot.ariaLabel=tr('Editing tools');plus.ariaLabel=plus.title=tr('Pin tools')
        menu.setLabel(plus.ariaLabel)
        automationMenu.setLabel(tr('Automation'))
        automationMenu.trigger.ariaLabel=tr('Automation')
        for(const {tool,button,label} of choices){
            const pressed=pins.includes(tool.icon)
            const name=tr(tool.label)
            if(label.textContent!==name)label.textContent=name
            if(button.getAttribute('aria-pressed')!==String(pressed))button.setAttribute('aria-pressed',String(pressed))
            button.title=tr(pressed?'Unpin {0}':'Pin {0}',name)
        }
        for(const [b,{tool,caption}] of bindings){
            const target=tool.target()
            const label=tr(tool===split?splitLabel():tool.label)
            const key=tool.shortcut?.()
            const description=key?label+' · '+key:label
            if(b.title!==description){b.ariaLabel=b.title=description}
            if(caption && caption.textContent!==label)caption.textContent=label
            if(key){
                const binding=key.replace('⌘','Meta+').replace('⌥','Alt+').replace('⇧','Shift+').replace('⌫','Backspace').replace('Ctrl+','Control+')
                if(b.getAttribute('aria-keyshortcuts')!==binding)b.setAttribute('aria-keyshortcuts',binding)
            } else if(b.hasAttribute('aria-keyshortcuts'))b.removeAttribute('aria-keyshortcuts')
            const disabled=!target||target.disabled
            if(b.getAttribute('aria-disabled')!==String(disabled))b.setAttribute('aria-disabled',String(disabled))
            const pressed=target?.getAttribute('aria-pressed')
            if(pressed!=null && b.getAttribute('aria-pressed')!==pressed)b.setAttribute('aria-pressed',pressed)
        }
    }
    lite.classList.add('ft-using-timeline-tools')
    const observe=new MutationObserver(records=>{
        if(records.some(r=>r.target instanceof Element && r.target.getAttribute(r.attributeName!)!==r.oldValue))refresh()
    })
    observe.observe(native,{subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['disabled','aria-pressed']})
    // Range actions can change target even when the two native controls are both enabled.
    const selectionOutput=native.querySelector('.edit-selection')!
    const rangeUpdates=new MutationObserver(refresh)
    rangeUpdates.observe(selectionOutput,{childList:true,subtree:true,characterData:true})
    const unlang=watchStudioLanguage(refresh),unkeys=onKeyProfileChange(refresh)
    renderPins()
    refresh()
    return ()=>{
        native.querySelector<HTMLButtonElement>('[data-flowtu-menu="trigger"][aria-expanded=true]')?.click()
        unlang();unkeys();observe.disconnect();rangeUpdates.disconnect();menu.dispose();automationMenu.dispose()
        lite.classList.remove('ft-using-timeline-tools')
        slot.removeAttribute('role');slot.removeAttribute('aria-label')
        hint.remove();common.remove();pinned.remove();actionsIcon.remove();menu.element.remove();automationMenu.element.remove()
    }
}
