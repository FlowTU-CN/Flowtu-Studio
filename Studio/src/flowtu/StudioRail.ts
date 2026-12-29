import './studio-rail.css'
import {caption} from './workbench-copy'

const tips:Record<string,[string,string]>={
    'sound-effects':['音效 · SkyAudio','生成独立音效、编辑选区或试听最近的音效。'],
    mode:['FlowTU Studio','打开模型、分析工具和操作指南。'],
    open:['最近工程','查找最近保存的工程，继续上次的创作。'],
    'analyze-chords':['分析和弦','读取选区的和声，把分析结果标在和弦轨上。'],
    studio:['音乐创作','返回时间线，排列音频和 MIDI 片段。'],
    mix:['混音与母带','查看通道电平，调整声像、音量和效果器。'],
    voice:['人声转换','选择人声片段，试听并设置目标音色。'],
    notes:['工程笔记','记录编曲想法、修改意见或待办事项。'],
    library:['素材库','浏览、试听或导入工程中的音乐素材。'],
    tools:['全部工具','查看分轨、生成、局部替换和配器工具。'],
    models:['模型与账号','设置对话模型、音乐模型与个人授权。'],
    settings:['服务与设置','管理快捷键、外观、时间格式和模型服务。'],
    'music-workbench':['音乐工作台','从播放头开始创作完整歌曲，或框选时间范围。'],
    separate:['音频分轨','按音频来源选择服务，可同时提取多个声部。'],
    stem:['生成声部','为选区创作一条新的声部。'],
    sample:['生成采样','描述需要的音色，生成可试听的短音频。'],
    'voiceover':['选区配音','准备旁白或对白录音，保留选区与伴奏。'],
    amp:['音箱模拟','试听吉他或贝斯干声，设置放大器音色。'],
    'community-template':['发布工程模版到社区','分享 Demo 或完整的可编辑工程副本。'],
    remote:['手机遥控','查看设备配对状态和本机播放快捷键。'],
    agent:['OLA','与 OLA 对话，结合当前选区编曲、混音或编辑。']
}

export function setPartTool(button:HTMLButtonElement,item?:readonly [string,string]){
    const title=item?.[0]??'Stem Generation'
    if(item?.[1]===button.dataset.studioTip&&button.dataset.partAction===title)return
    button.dataset.partAction=title
    const label=button.querySelector('span')
    if(label)label.textContent=title
    button.ariaLabel=title
    button.removeAttribute('title')
    if(item){
        button.dataset.studioTipTitle=title
        button.dataset.studioTip=item[1]
    }else{
        delete button.dataset.studioTipTitle
        delete button.dataset.studioTip
    }
}

/** One shared tooltip outside the two scroll containers. No per-frame position reads. */
export function installStudioRail(root:HTMLElement,signal:AbortSignal) {
    const bubble=document.createElement('div')
    bubble.className='studio-rail-tip'
    bubble.id='flowtu-studio-rail-tip'
    bubble.setAttribute('role','tooltip')
    bubble.hidden=true
    const title=document.createElement('strong'),body=document.createElement('span')
    const note=document.createElement('small')
    bubble.append(title,body,note)
    root.append(bubble)
    let active:HTMLElement|undefined, timer:number|undefined
    let warmUntil=0
    const hide=()=>{
        if(!active)return
        clearTimeout(timer)
        if(!bubble.hidden)warmUntil=performance.now()+350
        active.removeAttribute('aria-describedby')
        active=undefined
        bubble.hidden=true
    }
    const position=(button:HTMLElement)=>{
        if(active!==button)return
        if(!button.isConnected){hide();return}
        const rect=button.getBoundingClientRect()
        if(!rect.width||!rect.height){hide();return}
        note.textContent=caption(button.dataset.auditNote||'')
        note.hidden=!note.textContent
        bubble.toggleAttribute('data-operation',!!button.dataset.studioTip)
        bubble.hidden=false
        const width=bubble.offsetWidth,height=bubble.offsetHeight
        const edge=10, gap=12
        const bounds=button.closest('.fa-picker,.wb-menu')?.getBoundingClientRect()??rect
        const right=bounds.left+bounds.width*.5<innerWidth*.5
        const y=rect.top+rect.height*.5
        const clamp=(x:number,max:number)=>Math.max(edge,Math.min(max-edge,x))
        const dock=root.querySelector<HTMLElement>('.ft-agent:not([hidden]) form')?.getBoundingClientRect()
        const left=clamp(right?bounds.right+gap:bounds.left-gap-width,innerWidth-width)
        const overlaps=dock&&dock.width>0&&dock.height>0&&dock.left<left+width&&dock.right>left
        const ceiling=overlaps&&dock.top>height+edge*2?dock.top:innerHeight
        const top=clamp(y-height/2,ceiling-height)
        bubble.dataset.side=right?'right':'left'
        bubble.toggleAttribute('data-detached',y-top>height-10||y-top<10)
        bubble.style.left=Math.round(left)+'px'
        bubble.style.top=Math.round(top)+'px'
        bubble.style.setProperty('--tip-y',Math.max(12,Math.min(height-12,y-top))+'px')
        button.setAttribute('aria-describedby',bubble.id)
    }
    const showTip=(button:HTMLElement,item:readonly [string,string],keyboard:boolean)=>{
        hide()
        active=button
        title.textContent=caption(item[0])
        body.textContent=caption(item[1])
        if(keyboard)position(button)
        else timer=window.setTimeout(()=>position(button),performance.now()<warmUntil?65:260)
    }
    // Menus and workbench controls are rebuilt when the source or model changes.
    const operation=(event:Event,keyboard:boolean)=>{
        const button=event.target instanceof Element?event.target.closest<HTMLElement>('[data-studio-tip]'):null
        if(!button?.dataset.studioTip||button===active||keyboard&&!button.matches(':focus-visible'))return
        showTip(button,[button.dataset.studioTipTitle||button.ariaLabel||'',button.dataset.studioTip],keyboard)
    }
    const leave=(event:PointerEvent|FocusEvent)=>{
        if(active?.dataset.studioTip&&!(event.relatedTarget instanceof Node&&active.contains(event.relatedTarget)))hide()
    }
    root.addEventListener('pointerover',e=>{if(e.pointerType!=='touch'&&!e.buttons)operation(e,false)},{signal})
    root.addEventListener('pointerout',leave,{signal})
    root.addEventListener('focusin',e=>operation(e,true),{signal})
    root.addEventListener('focusout',leave,{signal})
    root.addEventListener('scroll',e=>{
        if(active&&e.target instanceof Element&&e.target.contains(active))hide()
    },{capture:true,passive:true,signal})
    for(const button of root.querySelectorAll<HTMLButtonElement>(':is(.wb-nav,.wb-rail) button[data-do]')){
        const item=tips[button.dataset.do!]
        if(!item)continue
        button.removeAttribute('title')
        const show=(keyboard:boolean)=>{if(!button.dataset.studioTip)showTip(button,item,keyboard)}
        button.addEventListener('pointerenter',e=>{if(e.pointerType!=='touch'&&!e.buttons)show(false)},{signal})
        button.addEventListener('pointerleave',()=>{if(active===button)hide()},{signal})
        button.addEventListener('focus',()=>{if(button.matches(':focus-visible'))show(true)},{signal})
        button.addEventListener('blur',()=>{if(active===button)hide()},{signal})
        button.addEventListener('click',hide,{signal})
    }
    for(const rail of root.querySelectorAll('.wb-nav,.wb-rail'))rail.addEventListener('scroll',hide,{signal,passive:true})
    window.addEventListener('blur',hide,{signal})
    window.addEventListener('resize',hide,{signal})
    document.addEventListener('pointerdown',hide,{capture:true,signal})
    document.addEventListener('keydown',e=>{if(e.key==='Escape')hide()},{capture:true,signal})
    signal.addEventListener('abort',()=>{hide();bubble.remove()},{once:true})
}
