import type {Project} from '@opendaw/studio-core'
import {AudioUnitBoxAdapter, type ValueEventBoxAdapter} from '@opendaw/studio-adapters'
import {LoopableRegion} from '@opendaw/lib-dsp'
import {envelopeTrack} from './EnvelopeTools'
import {envelopeValue} from './envelope'
import {automationRegions,formatValue,insertPoint,pointMotion,updatePoint,type Parameter} from './StudioEnvelope'
import './StudioEnvelope.css'

const svgNS='http://www.w3.org/2000/svg'
const labels={volume:'音量',panning:'声像'}
const instructions='点按添加 · 拖动调整 · 按住 Option 点按或按 Delete 删除'
const xScale=10000

/** Both elements share the row occupied by the track header and waveform. The SVG
 * uses relative positions, so resizing the track and zooming do not repaint it in JS. */
export function automationLane(p:Project,unit:AudioUnitBoxAdapter,kind:Parameter,extent:number,
                               run:(action:()=>void)=>void, change:(kind?:Parameter)=>void) {
    const label=document.createElement('div'), area=document.createElement('div')
    label.className='ft-st-auto-label'
    area.className='ft-st-auto'
    area.title=instructions
    area.setAttribute('role','group')
    area.setAttribute('aria-label',unit.label+' · '+labels[kind]+'包络线')
    const track=envelopeTrack(p,unit.box,kind)
    const frozen=p.audioUnitFreeze.isFrozen(unit)
    const active=track?.enabled.getValue() ?? true
    area.classList.toggle('is-bypassed',!active)
    area.classList.toggle('is-frozen',frozen)
    if (frozen) area.title='解冻轨道后可编辑包络线'
    const control=(caption:string, title:string, click:()=>void)=>{
        const button=document.createElement('button')
        button.type='button'
        button.textContent=caption
        button.title=title
        button.setAttribute('aria-label',title)
        button.onclick=event=>{event.stopPropagation(); run(click)}
        return button
    }
    const group=document.createElement('div')
    group.setAttribute('role','group')
    group.setAttribute('aria-label','Automation parameter')
    for (const parameter of ['volume','panning'] as const) {
        const button=control(labels[parameter],labels[parameter]+'包络线',()=>{
            if(parameter!==kind) change(parameter)
        })
        button.setAttribute('aria-pressed',String(parameter===kind))
        group.append(button)
    }
    const read=control(active?'读取':'旁路',active?'旁路包络线，保留控制点':'启用包络线',()=>{
        if(track && !frozen) p.editing.modify(()=>track.enabled.toggle(),true)
    })
    read.disabled=!track || frozen
    if (!track) read.title='点击轨道添加控制点后自动读取'
    read.setAttribute('aria-pressed',String(active))
    const current=unit.namedParameter[kind].getControlledUnitValue()
    const meter=document.createElement('span')
    const show=(value:number)=>{meter.textContent=formatValue(kind,value)}
    show(current)
    label.append(group,meter,read,control('×','收起包络线',()=>change()))

    const plot=document.createElement('div')
    plot.className='ft-st-curve'
    const svg=document.createElementNS(svgNS,'svg')
    svg.setAttribute('viewBox','0 0 '+xScale+' 100')
    svg.setAttribute('preserveAspectRatio','none')
    svg.setAttribute('aria-hidden','true')
    plot.append(svg)
    area.append(plot)
    const x=(pulse:number)=>xScale*p.tempoMap.ppqnToSeconds(pulse)/extent
    const y=(value:number)=>100*(1-value)
    const time=(x:number,rect:DOMRect)=>p.tempoMap.secondsToPPQN(Math.max(0,(x-rect.left)*extent/rect.width))
    const point=(pulse:number,value:number)=>x(pulse)+','+y(value)
    const line=(cls:string)=>{
        const path=document.createElementNS(svgNS,'polyline')
        path.setAttribute('class',cls)
        svg.append(path)
        return path
    }
    const flat=(x1:number,x2:number,v:number,cls:string)=>{
        if(x2>x1) line(cls).setAttribute('points',x1+','+y(v)+' '+x2+','+y(v))
    }
    flat(0,xScale,kind==='volume'?AudioUnitBoxAdapter.VolumeMapper.x(0):.5,'reference')
    const regions=automationRegions(track)
    let last=0, held=regions[0]?.incomingValue(current) ?? current
    for (const region of regions) {
        const collection=region.optCollection.unwrapOrUndefined()
        if(!collection || region.loopDuration<=0) continue
        flat(last,x(region.position),held,'hold')
        last=x(region.complete)
        held=region.outgoingValue(current)
        for (const pass of LoopableRegion.locateLoops(region,region.position,region.complete)) {
            const {rawStart,resultStart,resultEnd}=pass
            const from=resultStart-rawStart, to=resultEnd-rawStart
            const nodes=Array.from(collection.events.iterateRange(from,to))
            const path=line(region.mute?'muted':'ramp')
            const draw=(moving?:ValueEventBoxAdapter,position=0,value=0)=>{
                // Include the clipped edges even if the pass contains just one or no nodes.
                const first=nodes[0], end=nodes.at(-1)
                const left=moving && first===moving && !collection.events.lowerEqual(from-1)
                const right=moving && end===moving && !collection.events.greaterEqual(to)
                const pts=[point(resultStart,left?value:collection.valueAt(from,current))]
                let previous=collection.events.lowerEqual(from-1), at=from
                for (const node of nodes) {
                    const local=node===moving ? position : node.position
                    const next=node===moving ? value : node.value
                    if(previous?.interpolation.type==='none' && local>at)
                        pts.push(point(rawStart+local,previous===moving?value:previous.value))
                    if(!moving && previous?.interpolation.type==='curve') {
                        for(let step=1;step<16;step++) {
                            const sample=at+(local-at)*step/16
                            pts.push(point(rawStart+sample,collection.valueAt(sample,current)))
                        }
                    }
                    pts.push(point(rawStart+local,next))
                    previous=node
                    at=local
                }
                pts.push(point(resultEnd,right?value:collection.valueAt(to,current)))
                path.setAttribute('points',pts.join(' '))
            }
            draw()
            for (const node of nodes) {
                const dot=document.createElement('button')
                dot.type='button'
                dot.className='ft-st-point'
                dot.dataset.at=String(rawStart+node.position)
                dot.disabled=frozen
                dot.setAttribute('role','slider')
                dot.setAttribute('aria-orientation','vertical')
                dot.setAttribute('aria-valuemin','0')
                dot.setAttribute('aria-valuemax','100')
                dot.setAttribute('aria-label',unit.label+' · '+labels[kind]+'控制点')
                const paint=(position:number,value:number)=>{
                    dot.style.left=(100*x(rawStart+position)/xScale)+'%'
                    dot.style.top=y(value)+'%'
                    dot.title=formatValue(kind,value)+' · '+instructions
                    dot.setAttribute('aria-valuenow',String(Math.round(value*100)))
                    dot.setAttribute('aria-valuetext',formatValue(kind,value))
                }
                paint(node.position,node.value)
                plot.append(dot)
                dot.onpointerenter=dot.onfocus=()=>show(node.value)
                let abortDrag:(()=>void)|undefined
                dot.onpointerdown=e=>{
                    if(e.button || frozen || abortDrag || !e.isPrimary) return
                    e.stopPropagation()
                    e.preventDefault()
                    dot.focus({preventScroll:true})
                    if(e.altKey){run(()=>updatePoint(p,unit,node)); return}
                    const rect=plot.getBoundingClientRect(), bound=pointMotion(node,pass)
                    const start=p.tempoMap.ppqnToSeconds(rawStart+node.position)
                    let position=node.position, value=node.value, frame=0
                    const preview=()=>{
                        frame=0
                        if (!dot.isConnected || !node.box.isAttached()) return
                        paint(position,value)
                        show(value)
                        draw(node,position,value)
                    }
                    const locate=(move:PointerEvent)=>{
                        const seconds=Math.max(0,start+(move.clientX-e.clientX)*extent/rect.width)
                        position=bound(p.tempoMap.secondsToPPQN(seconds)-rawStart)
                        value=Math.max(0,Math.min(1,node.value+(e.clientY-move.clientY)/rect.height))
                    }
                    const finish=(commit:boolean)=>{
                        abortDrag=undefined
                        if(frame) cancelAnimationFrame(frame)
                        dot.onpointermove=dot.onpointerup=dot.onpointercancel=dot.onlostpointercapture=null
                        if(dot.hasPointerCapture(e.pointerId)) dot.releasePointerCapture(e.pointerId)
                        area.classList.remove('is-dragging')
                        if(!dot.isConnected || !node.box.isAttached())return
                        paint(node.position,node.value)
                        draw()
                        show(node.value)
                        if(commit) run(()=>updatePoint(p,unit,node,{position,value}))
                    }
                    dot.setPointerCapture(e.pointerId)
                    abortDrag=()=>finish(false)
                    area.classList.add('is-dragging')
                    dot.onpointermove=move=>{
                        if(move.pointerId!==e.pointerId)return
                        locate(move)
                        if(!frame) frame=requestAnimationFrame(preview)
                    }
                    dot.onpointerup=up=>{
                        if(up.pointerId!==e.pointerId)return
                        locate(up)
                        finish(true)
                    }
                    dot.onlostpointercapture=dot.onpointercancel=cancel=>{
                        if(cancel.pointerId===e.pointerId)finish(false)
                    }
                }
                dot.onkeydown=e=>{
                    if(e.key==='Escape' && abortDrag){
                        e.preventDefault()
                        e.stopPropagation()
                        abortDrag()
                        return
                    }
                    if (e.metaKey || e.ctrlKey || e.altKey || frozen) return
                    if (!['Delete','Backspace','ArrowDown','ArrowUp','ArrowRight','ArrowLeft','Home','End'].includes(e.key))return
                    e.stopPropagation()
                    e.preventDefault()
                    if (abortDrag) return
                    if(e.key==='Delete'||e.key==='Backspace') {
                        if(!e.repeat) run(()=>updatePoint(p,unit,node))
                        return
                    }
                    const delta=e.shiftKey ? .001 : .01
                    const value=e.key==='Home'?0:e.key==='End'?1:e.key==='ArrowUp'?node.value+delta:
                        e.key==='ArrowDown'?node.value-delta:node.value
                    const offset=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0
                    const position=pointMotion(node,pass)(node.position+offset*(e.shiftKey?1:60))
                    run(()=>updatePoint(p,unit,node,{position,value}))
                }
                dot.onclick=e=>e.stopPropagation()
            }
        }
    }
    flat(last,xScale,held,regions.length?'hold':'ramp')
    area.onpointerleave=()=>{if(!area.classList.contains('is-dragging'))show(current)}
    area.onclick=e=>{
        if(frozen || e.altKey || e.detail>1) return
        e.stopPropagation()
        const rect=plot.getBoundingClientRect()
        if(!rect.width || !rect.height)return
        const at=Math.round(time(e.clientX,rect)), row=area.parentElement
        run(()=>{
            insertPoint(p,unit,kind,at,envelopeValue(e.clientY,rect.top,rect.bottom))
            // The timeline reconciles edited controls in the next frame. Give Delete
            // and the arrow keys to the new point, keeping the source clip untouched.
            const previous=document.activeElement
            if (row) requestAnimationFrame(()=>{
                if(document.activeElement===previous || document.activeElement===document.body)
                    row.querySelector<HTMLElement>('.ft-st-point[data-at="'+at+'"]')?.focus({preventScroll:true})
            })
        })
    }
    return [label,area]
}
