import {newTrackPalette,paletteOptions,setNewTrackPalette,type studioSwatches} from './StudioPalette'
import './studio-palette.css'

type Swatches=typeof studioSwatches

/** Build only when opened. Hover and keyboard navigation preview a swatch without editing the project. */
export function mountStudioPalette(panel:HTMLElement,groups:Swatches,current:string,commit:(hex?:string)=>void) {
    panel.dataset.kind='tints'
    panel.ariaLabel='轨道颜色'
    panel.innerHTML=`
        <header><strong>轨道颜色</strong><span aria-hidden="true"></span><button type="button" class="st-color-reset">恢复默认</button></header>
        <section class="st-color-rows"></section>
        <section class="st-color-custom">
            <label><input type="color" aria-label="选择自定义颜色">自定义</label>
            <input type="text" aria-label="颜色十六进制值" spellcheck="false" autocomplete="off" maxlength="7" placeholder="#RRGGBB">
            <button type="button">应用</button>
        </section>
        <section class="st-color-auto"><span>新轨配色</span>
            <div role="group" aria-label="新建轨道自动配色"></div>
        </section>`
    const get=<T extends HTMLElement>(selector:string)=>panel.querySelector<T>(selector)!
    const origin=current.toLowerCase()
    const rows=get<HTMLElement>('.st-color-rows')
    const picker=get<HTMLInputElement>('input[type=color]')
    const hex=get<HTMLInputElement>('input[type=text]')
    const apply=get<HTMLButtonElement>('.st-color-custom button')
    const read=()=>/^#?[\da-f]{6}$/i.test(hex.value.trim())?'#'+hex.value.trim().replace('#','').toLowerCase():''
    const sync=(color:string)=>{
        picker.value=color
        hex.value=color.toUpperCase()
        hex.ariaInvalid='false'
        apply.disabled=color===origin
    }
    sync(origin)
    picker.oninput=()=>sync(picker.value)
    hex.oninput=()=>{
        const color=read()
        if(color)picker.value=color
        apply.disabled=!color||color===origin
        hex.ariaInvalid=String(!color)
    }
    hex.onfocus=()=>hex.select()
    hex.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();apply.click()}}
    apply.onclick=()=>{const value=read();if(value)commit(value)}
    get('header button').onclick=()=>commit()

    const swatches:HTMLButtonElement[]=[]
    const cursor=get('header span')
    for(const group of groups) {
        const name=document.createElement('h4'), grid=document.createElement('section')
        name.textContent=group.title
        grid.className='st-color-grid'
        grid.setAttribute('role','group')
        grid.ariaLabel=group.title
        for(const [title,color] of group.colors){
            const item=document.createElement('button')
            item.type='button'
            item.title=title+' · '+color.toUpperCase()
            item.ariaLabel=title
            item.style.setProperty('--paint',color)
            item.setAttribute('aria-pressed',String(color===origin))
            item.tabIndex=-1
            item.onclick=()=>commit(color)
            item.onpointerenter=item.onfocus=()=>{cursor.textContent=item.title;cursor.style.color=color}
            item.onpointerleave=item.onblur=()=>{cursor.textContent='';cursor.style.color=''}
            swatches.push(item)
            grid.append(item)
        }
        rows.append(name,grid)
    }
    const initial=swatches.find(b=>b.getAttribute('aria-pressed')==='true')??swatches[0]
    initial.tabIndex=0
    rows.onkeydown=e=>{
        if(!(e.target instanceof HTMLButtonElement))return
        const currentIndex=swatches.indexOf(e.target)
        const jump=({ArrowRight:1,ArrowLeft:-1,ArrowDown:10,ArrowUp:-10} as Record<string,number>)[e.key]
        if(!jump||currentIndex<0)return
        e.preventDefault()
        const next=swatches[(currentIndex+jump+swatches.length)%swatches.length]
        e.target.tabIndex=-1
        next.tabIndex=0
        next.focus()
    }

    const options=get('.st-color-auto div')
    function reflect(){
        for(const button of options.querySelectorAll('button'))
            button.setAttribute('aria-pressed',String(button.dataset.palette===newTrackPalette()))
    }
    for(const option of paletteOptions){
        const button=document.createElement('button')
        button.type='button'
        button.textContent=option.title
        button.title='新建轨道使用'+option.title+'配色，已有轨道保持原色'
        button.dataset.palette=option.id
        button.onclick=()=>{setNewTrackPalette(option.id);reflect()}
        options.append(button)
    }
    reflect()
}
