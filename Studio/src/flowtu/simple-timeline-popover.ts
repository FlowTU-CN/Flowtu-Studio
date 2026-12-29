import {mountStudioPalette} from './StudioPalettePicker'
import type {studioSwatches} from './StudioPalette'

export type Choice = [name: string, click: (() => void) | undefined, hint?: string, icon?: string] | []

/** One light-dismiss editor or menu per timeline, outside the scrolled sheet. */
export function timelinePopover(run: (fn: () => void) => void) {
    const panel = document.createElement('div')
    panel.className = 'ft-st-popover'
    panel.dataset.flowtuMenu='timeline'
    let listeners: AbortController | undefined
    const close = () => {
        listeners?.abort()
        panel.remove()
        panel.replaceChildren()
        panel.removeAttribute('aria-label')
        delete panel.dataset.kind
    }
    const open = (x: number, y: number, role: string) => {
        panel.setAttribute('role',role)
        document.body.append(panel)
        const place=()=>{
            panel.style.left = Math.max(6, Math.min(x, innerWidth - panel.offsetWidth - 6)) + 'px'
            panel.style.top = Math.max(6, Math.min(y, innerHeight - panel.offsetHeight - 6)) + 'px'
        }
        place()
        requestAnimationFrame(()=>{if(panel.isConnected)place()})
        listeners = new AbortController()
        const opts = {capture:true, signal:listeners.signal}
        window.addEventListener('pointerdown', e => {if (!panel.contains(e.target as Node)) close()},opts)
        window.addEventListener('keydown', e => {
            if (e.key === 'Escape') {e.preventDefault();e.stopImmediatePropagation();close();return}
            if (role !== 'menu' || !['ArrowDown','ArrowUp'].includes(e.key)) return
            e.stopImmediatePropagation(); e.preventDefault()
            const items = [...panel.querySelectorAll<HTMLButtonElement>('button:enabled')]
            items[(items.indexOf(document.activeElement as HTMLButtonElement) + items.length + (e.key === 'ArrowUp' ? -1 : 1)) % items.length]?.focus()
        },opts)
        window.addEventListener('resize',place,opts)
        // Focus, meters and the floating agent can scroll their own containers.
        // Dismiss only on a deliberate wheel gesture outside the palette.
        window.addEventListener('wheel',e => {if (!panel.contains(e.target as Node)) close()},{...opts,passive:true})
        panel.onkeydown = e => e.stopPropagation()
        panel.onpointerdown = panel.onclick = e => e.stopPropagation()
        const target = panel.dataset.kind==='tints' ? '.st-color-grid button[tabindex="0"]' : 'input,button:enabled'
        panel.querySelector<HTMLElement>(target)?.focus({preventScroll:true})
    }
    const menu = (x: number, y: number, choices: Choice[], kind='') => {
        close()
        if(kind)panel.dataset.kind=kind
        for (const [name,action,hint,icon] of choices) {
            if (!name) {panel.append(document.createElement('hr')); continue}
            const item = document.createElement('button')
            item.type = 'button'; item.textContent = name; item.disabled = !action
            item.setAttribute('role','menuitem')
            if(icon){
                const glyph=document.createElement('span')
                glyph.className='ft-st-action-icon'
                glyph.innerHTML=icon
                item.prepend(glyph)
            }
            if (hint) {const key=document.createElement('kbd');key.textContent=hint;if(hint.includes("✓"))key.dataset.checked="";item.append(key)}
            item.onclick = e => {e.stopPropagation();close();if(action)run(action)}
            panel.append(item)
        }
        open(x,y,'menu')
    }
    const swatches=(x:number,y:number,colors:typeof studioSwatches,current:string,save:(hex?:string)=>void)=>{
        close()
        mountStudioPalette(panel,colors,current,hex=>{
            close()
            if(hex!==current.toLowerCase())run(()=>save(hex))
        })
        open(x,y,'dialog')
    }
    const edit = (x: number, y: number, title: string, value: string, save: (value:string) => void,
                  presets: string[] = [], remove?: () => void, extra?: {label:string,action:()=>void}) => {
        close()
        const label = document.createElement('label'), input = document.createElement('input')
        label.textContent = title
        input.type='text';input.value=value;input.maxLength=96;input.placeholder=presets[0] || title
        label.append(input);panel.append(label)
        const submit = (next:string) => {
            if (!next.trim()) {input.focus();return}
            close();run(()=>save(next.trim()))
        }
        input.onkeydown=e=>{if (e.key==='Enter' && !e.isComposing) submit(input.value)}
        const list = document.createElement('div')
        for (const name of presets) {
            const preset = document.createElement('button')
            preset.type='button';preset.textContent=name;preset.onclick=()=>submit(name);list.append(preset)
        }
        if (presets.length) panel.append(list)
        const bar = document.createElement('div')
        if(extra){
            const action=document.createElement('button')
            action.type='button';action.textContent=extra.label
            action.onclick=()=>{close();run(extra.action)};bar.append(action)
        }
        if (remove) {
            const del=document.createElement('button');del.type='button';del.textContent='Delete'
            del.onclick=()=>{close();run(remove)};bar.append(del)
        }
        const done = document.createElement('button')
        done.type='button';done.textContent='Save';done.className='ft-st-apply';done.onclick=()=>submit(input.value)
        bar.append(done);panel.append(bar)
        open(x,y,'dialog')
        input.select()
    }
    return {close,menu,edit,swatches,get active(){return panel.isConnected}}
}
