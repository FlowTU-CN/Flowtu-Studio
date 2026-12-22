import type {Project} from '@opendaw/studio-core'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import {caption} from './workbench-copy'
import {clipToolState,editAudioClip,slipLimit,slipOffset,type ClipTool} from './StudioClipTools'
import {previewWaveOffset} from './StudioWaveform'
import type {timelinePopover} from './simple-timeline-popover'
import './studio-clip-gestures.css'

export const clipTools={
    slip:['滑动波形','左右拖动标题或波形，片段和选区保持原位。按住 Shift 微调。'],
    stretch:['拉伸片段','左右拖动调整片段长度，单击输入秒数。'],
    speed:['变速','上下拖动调整播放速度，音高不变。单击输入倍速。'],
    pitch:['变调','上下拖动调整音高，时长不变。单击输入半音数。']
} as const
type State=ReturnType<typeof clipToolState>
type Settings={
    element:HTMLElement,popup:ReturnType<typeof timelinePopover>,project:()=>Project|undefined,editable:()=>boolean,
    resolve:(target:Element,id:string)=>unknown,attempt:(action:()=>void)=>void,tell:(text:string)=>void
}
const unit={slip:'s',stretch:'s',speed:'×',pitch:'st'}
const display=(v:number,action:ClipTool)=>((action==='pitch'||action==='slip')&&v>0?'+':'')+Number(v.toFixed(3))+unit[action]
function valueAt(action:Exclude<ClipTool,'slip'>,initial:State,dx:number,dy:number,fine:boolean){
    const factor=fine ? .1 : 1
    switch(action){
        case 'stretch':return Math.min(initial.duration*initial.speed*4,Math.max(initial.duration*initial.speed/4,initial.duration+dx*factor))
        case 'speed':return Math.max(.25,Math.min(4,Math.round((initial.speed+dy*factor/100)*1000)/1000))
        case 'pitch':return Math.max(-24,Math.min(24,Math.round(initial.pitch+dy*factor/10)))
    }
}
export function clipGestures({element,popup,project,editable,resolve,attempt,tell}:Settings){
    let action:ClipTool|undefined
    let cancel:(()=>void)|undefined
    const off=new AbortController()
    // At song zoom a millisecond is smaller than a pixel. Keep a single
    // temporary readout above the clip for the whole keyboard gesture.
    const stepLabel=document.createElement('span')
    stepLabel.className='ft-sample-readout'
    let timer:number|undefined
    const hideStep=()=>{clearTimeout(timer);stepLabel.remove()}
    function showStep(id:string,delta:number){
        const box=element.querySelector<HTMLElement>('.ft-st-clip[data-clip-id="'+CSS.escape(id)+'"]')?.getBoundingClientRect()
        if(!box)return
        const x=Math.min(innerWidth-156,Math.max(8,box.left))
        stepLabel.textContent=(action==='slip'?'T  ':'')+(delta>0?'+':'')+Number((1000*delta).toFixed(2))+' ms'
        stepLabel.style.left=x+'px'
        stepLabel.style.top=Math.max(0,box.top-34)+'px'
        if(!stepLabel.isConnected)document.body.append(stepLabel)
        clearTimeout(timer)
        timer=window.setTimeout(hideStep,850)
    }
    const set=(next?:ClipTool)=>{
        hideStep()
        cancel?.()
        action=next
        if(next)element.dataset.sampleTool=next
        else delete element.dataset.sampleTool
    }
    function down(e:PointerEvent){
        const id=action,p=project()
        if(!id||!p||e.button||!e.isPrimary||cancel||!(e.target instanceof Element))return
        const clip=e.target.closest<HTMLElement>('.ft-st-clip')
        // Empty lanes still support the timeline's regular seek and range gestures.
        if(!clip?.dataset.clipId)return
        if(e.target.closest('.ft-st-clip-menu,[data-area-edge],.ft-st-area-create'))return
        e.preventDefault()
        e.stopImmediatePropagation()
        const region=resolve(clip,clip.dataset.clipId)
        if(!editable()||p.isRecording())return
        if(!(region instanceof AudioRegionBoxAdapter)){tell(caption('请在音频片段上使用这个工具。'));return}
        element.focus({preventScroll:true})
        const box=clip.getBoundingClientRect()
        const canvas=clip.querySelector('canvas')
        const initial=clipToolState(p,region)
        const width=Math.max(1,box.width),scale=initial.duration/width
        const current=()=>project()===p&&editable()&&!p.isRecording()&&region.box.isAttached()
        const commit=(v:number)=>{
            if(!current())throw Error(caption('This audio clip is no longer available.'))
            try{editAudioClip(p,region,id,v)}
            catch(error){throw Error(caption(error instanceof Error?error.message:String(error)))}
        }
        const indicator=document.createElement('span')
        indicator.className='ft-sample-readout'
        const marker=document.createElement('i')
        marker.className='ft-sample-edge'
        let moved=false,value=0,lastX=e.clientX
        const life=new AbortController(),opt={signal:life.signal,capture:true}
        const finish=()=>{
            life.abort()
            indicator.remove()
            marker.remove()
            if(id==='slip')previewWaveOffset(clip)
            else if(canvas){canvas.style.removeProperty('scale');canvas.style.removeProperty('transform-origin')}
            if(element.hasPointerCapture(e.pointerId))element.releasePointerCapture(e.pointerId)
            cancel=undefined
        }
        const update=(ev:PointerEvent)=>{
            if(!current()||!clip.isConnected){finish();return}
            const dx=ev.clientX-e.clientX,dy=e.clientY-ev.clientY
            if(!moved&&(id==='slip'?Math.abs(dx)<1:Math.hypot(dx,dy)<3))return
            if(!moved){moved=true;document.body.append(indicator)}
            if(id==='slip'){
                // Shift changes only the next increment. Keep both edges and
                // the fades fixed, including on a long, windowed waveform.
                value=slipLimit(p,region,value+(ev.clientX-lastX)*scale*(ev.shiftKey ? .1 : 1))
                lastX=ev.clientX
                if(Math.abs(value)<1e-9)value=0
                previewWaveOffset(clip,slipOffset(p,region,value))
            }else value=valueAt(id,initial,dx*scale,dy,ev.shiftKey)
            indicator.textContent=caption(clipTools[id][0])+'  '+display(value,id)
            indicator.style.left=Math.max(4,Math.min(innerWidth-190,ev.clientX-62))+'px'
            indicator.style.top=Math.max(10,id==='slip'?box.top-36:ev.clientY-48)+'px'
            if(id==='stretch'||id==='speed'){
                const ratio=id==='stretch'?value/initial.duration:initial.speed/value
                if(canvas){canvas.style.transformOrigin=-canvas.offsetLeft+'px 50%';canvas.style.scale=ratio+' 1'}
                if(!marker.isConnected)document.body.append(marker)
                marker.style.cssText='left:'+(box.left+width*ratio)+'px;top:'+box.top+'px;height:'+box.height+'px'
            }
        }
        cancel=finish
        element.setPointerCapture(e.pointerId)
        const handle=(ev:PointerEvent,release=false)=>{
            if(ev.pointerId!==e.pointerId)return
            ev.preventDefault()
            ev.stopImmediatePropagation()
            try{
                update(ev)
                if(!release||!cancel)return
                finish()
                if(moved){if(id!=='slip'||value)attempt(()=>commit(value));return}
                const v=id==='stretch'?initial.duration:id==='slip'?0:initial[id]
                const presets=id==='speed'?['0.5','0.75','1','1.25','1.5','2']:id==='pitch'?['-12','-7','0','7','12']:
                    id==='slip'?['-0.1','-0.01','0.01','0.1']:[.5,1,2].map(m=>String(+(m*v).toFixed(4)))
                popup.edit(ev.clientX,ev.clientY,caption(clipTools[id][0])+' · '+unit[id],String(+v.toFixed(5)),
                    text=>commit(Number(text.trim().replace(',','.'))),presets)
            }catch(reason){finish();tell(caption(reason instanceof Error?reason.message:String(reason)))}
        }
        window.addEventListener('pointermove',ev=>handle(ev),opt)
        window.addEventListener('pointerup',ev=>handle(ev,true),opt)
        window.addEventListener('blur',finish,{signal:life.signal})
        element.addEventListener('pointercancel',ev=>{if(ev.pointerId===e.pointerId)finish()},opt)
        element.addEventListener('lostpointercapture',ev=>{
            if(ev.pointerId===e.pointerId&&ev.target===element)finish()
        },opt)
    }
    element.addEventListener('pointerdown',down,{signal:off.signal,capture:true})
    element.addEventListener('pointerdown',hideStep,{signal:off.signal,capture:true})
    return {set,showStep,get mode(){return action},get busy(){return !!cancel},cancel:()=>cancel?.(),dispose(){set();off.abort()}}
}
