import {Terminator} from '@opendaw/lib-std'
import {Propagation} from '@opendaw/lib-box'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {liteTracks} from './lite-track-edit'
import {paintLiteClip} from './lite-clip-paint'
import {watchClipTint} from './clip-tint'

type Row = ReturnType<typeof liteTracks>[number]
type Clip = Row['clips'][number]
type Automation = 'volume' | 'panning'
type Renderers = {
    head: (p:Project,row:Row,index:number,layers:number,wrapper:HTMLElement,owner:Terminator)=>HTMLElement
    automation: (p:Project,row:Row,kind:Automation,extent:number)=>HTMLElement[]
    activate: (p:Project,row:Row,clip:Clip)=>void
    tint?: (row:Row,index:number)=>string
    menu?: (p:Project,row:Row,clip:Clip,anchor:HTMLElement)=>void
    clock: (seconds:number,fine:boolean)=>string
    clipLabel?: (id:string,source:string)=>string
}

// Each mounted clip owns its peak subscriptions. Do not retain adapters removed by
// undo: an adapter created by redo can have the same UUID and a different lifetime.
function mountClip(p:Project,clip:Clip,activate:(clip:Clip)=>void,more:(clip:Clip,anchor:HTMLElement)=>void) {
    const owner = new Terminator(), region=clip.region
    const node=document.createElement('div'), canvas=document.createElement('canvas'), handle=document.createElement('button')
    handle.type='button'
    const menu=document.createElement('button')
    menu.type='button'
    menu.className='ft-st-clip-menu'
    menu.title='片段操作'
    menu.setAttribute('aria-haspopup','menu')
    menu.innerHTML='<svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="13" cy="8" r="1.25"/></svg>'
    menu.onpointerdown=e=>e.stopPropagation()
    menu.onclick=e=>{e.stopPropagation();more(state.clip,menu)}
    node.className='ft-st-clip'
    node.dataset.clipId=clip.id
    canvas.className='ft-st-wave'
    handle.className='ft-st-handle'
    node.append(canvas,handle,menu)
    const repaint=paintLiteClip(node,canvas,p,region,owner)
    const state={node,handle,menu,clip,repaint,caption:'',level:-1,extent:0,rebind:false,tint:undefined as string|undefined,
        setHint(hint?:string){
            const audio=region instanceof AudioRegionBoxAdapter, tip=audio?hint:undefined
            node.title=handle.getAttribute('aria-label')+' · '+(tip??(audio?
                '单击波形打开节奏校准台，拖选范围，按住 Shift 单击只选中片段':'单击选中片段，拖选自定范围，双击编辑'))
            handle.title=tip??'单击标题选中整个片段，拖动可移动，按住 Option / Alt 拖动可复制'
        },
        terminate(){owner.terminate();node.remove()}}
    // A region change also fires for incoming selection pointers. Observe only
    // local edits and the actual note/warp data to avoid repainting on selection.
    const rebind=()=>{state.rebind=true}
    const box=region.box
    owner.own(box.subscribe(Propagation.Children,change=>{
        if(change.type==='primitive' && !change.address.equals(box.label.address) && !change.address.equals(box.mute.address))
            repaint()
    }))
    if(region instanceof AudioRegionBoxAdapter){
        owner.own(watchClipTint(region,tint=>{
            if(state.tint===tint)return
            state.tint=tint
            if(tint)node.style.setProperty('--tint',tint)
            else node.style.removeProperty('--tint')
            repaint()
        }))
        owner.ownAll(region.box.file.subscribe(rebind),region.box.playMode.subscribe(rebind))
        region.optFile.ifSome(file=>owner.ownAll(file.box.startInSeconds.subscribe(repaint),file.box.endInSeconds.subscribe(repaint)))
        region.observableOptPlayMode.ifSome(mode=>owner.own(mode.subscribe(repaint)))
    }else{
        owner.own(region.box.events.subscribe(rebind))
        region.optCollection.ifSome(collection=>owner.own(collection.subscribeChange(repaint)))
    }
    node.onclick=e=>{
        e.stopPropagation()
        if(!e.detail) activate(state.clip)
    }
    return state
}

function createRow(row:Row,p:Project,render:Renderers) {
    const wrapper=document.createElement('div'), lane=document.createElement('div')
    wrapper.className='ft-st-row'
    wrapper.dataset.trackId=row.id
    lane.className='ft-st-lane'
    wrapper.append(lane)
    const clips=new Map<string,ReturnType<typeof mountClip>>()
    const headLife=new Terminator()
    let header:HTMLElement|undefined, extra:HTMLElement[]=[]
    let lastIndex=-1, lastLayers=0, lastKind:Automation|undefined, lastExtent=0, lastRevision=-1
    let lastCapture:unknown, lastFrozen=false, lastTint='',audioHint:string|undefined
    const more=(clip:Clip,anchor:HTMLElement)=>render.menu?.(p,row,clip,anchor)
    const activate=(clip:Clip)=>render.activate(p,row,clip)

    function update(next:Row,index:number,extent:number,anySolo:boolean,active:boolean,kind:Automation|undefined,revision:number,selection:ReadonlySet<unknown>){
        const tint=render.tint?.(next,index)
        const recolor=!!tint && lastTint!==tint
        if(tint && recolor){
            wrapper.style.setProperty('--tint',tint)
            lastTint=tint
        }
        const renamed=next.label!==row.label
        row=next
        wrapper.classList.toggle('is-selected',active)
        wrapper.classList.toggle('has-active-fx',row.unit.audioEffects.unwrapOrNull()?.adapters().some(fx=>fx.enabledField.getValue()) ?? false)
        const muted=row.unit.box.mute.getValue() || (anySolo && !row.unit.box.solo.getValue())
        const ends:number[]=[]
        // Retire old bindings first so that removing a clip at the beginning of
        // the lane never detaches all the following canvases from the document.
        const live=new Set<string>(row.clips.map(c=>c.id))
        for (const [id,view] of clips) if(!live.has(id)){
            view.terminate()
            clips.delete(id)
        }
        let cursor=lane.firstElementChild
        for(const clip of row.clips){
            let level=ends.findIndex(end=>end<=clip.start+.00001)
            if(level<0)level=ends.length
            ends[level]=clip.end
            const region=clip.region
            let view=clips.get(clip.id)
            if(!view || view.clip.region!==region || view.rebind){
                if(view?.node===cursor)cursor=cursor.nextElementSibling
                view?.terminate()
                view=mountClip(p,clip,activate,more)
                clips.set(clip.id,view)
            }
            const {node,handle}=view
            if(node!==cursor)lane.insertBefore(node,cursor)
            else cursor=cursor.nextElementSibling
            const source=region.box.label.getValue() || region.label || row.label
            const caption=render.clipLabel?.(clip.id,source)??source
            const moved=view.clip.start!==clip.start || view.clip.end!==clip.end
            if(view.level<0 || moved || caption!==view.caption){
                const title=caption+' · '+render.clock(clip.start,true)+' – '+render.clock(clip.end,true)
                handle.setAttribute('aria-label',title)
                view.setHint(audioHint)
                view.menu.setAttribute('aria-label','片段操作 · '+title)
                if(caption!==view.caption)handle.textContent=caption
                view.caption=caption
            }
            if(view.extent!==extent || moved){
                node.style.left=(clip.start/extent*100)+'%'
                node.style.width=(Math.max(0,clip.end-clip.start)/extent*100)+'%'
                view.extent=extent
            }
            if(view.level!==level){
                node.style.top='calc('+level+' * var(--st-row) + 4px)'
                view.level=level
            }
            const pressed=String(selection.has(region))
            if(handle.getAttribute('aria-pressed')!==pressed){
                handle.setAttribute('aria-pressed',pressed)
                node.dataset.selected=pressed
            }
            if(recolor&&!view.tint)view.repaint()
            node.classList.toggle('is-muted',muted || region.mute)
            view.clip=clip
        }
        const layers=Math.max(1,ends.length)
        const capture=p.captureDevices.get(row.unit.uuid).unwrapOrUndefined()
        const frozen=p.audioUnitFreeze.isFrozen(row.unit)
        if(!header || renamed || index!==lastIndex || layers!==lastLayers || kind!==lastKind ||
            capture!==lastCapture || frozen!==lastFrozen){
            headLife.terminate()
            header?.remove()
            header=render.head(p,row,index,layers,wrapper,headLife)
            wrapper.prepend(header)
            lastCapture=capture
            lastFrozen=frozen
            lastIndex=index
        }
        if(layers!==lastLayers || kind!==lastKind){
            wrapper.style.height='calc('+layers+' * var(--st-row))'
            wrapper.style.gridTemplateRows='minmax(0,1fr)'
            lastLayers=layers
        }
        if(kind!==lastKind || (kind && (extent!==lastExtent || revision!==lastRevision))){
            extra.forEach(node=>node.remove())
            extra=kind?render.automation(p,row,kind,extent):[]
            if(extra.length)wrapper.append(...extra)
            lastKind=kind
            lastExtent=extent
            lastRevision=revision
        }
    }

    return {wrapper,lane,track:row.track,unit:row.unit,update,
        setHint(hint?:string){
            audioHint=hint
            for(const entry of clips.values())entry.setHint(hint)
        },
        tempoChanged(){for(const entry of clips.values())entry.repaint()},
        terminate(){
            headLife.terminate()
            for(const entry of clips.values())entry.terminate()
            clips.clear()
            wrapper.remove()
        }}
}

/** Own a keyed view per visible track rather than rebuilding the timeline on every edit. */
export function timelineLanes(container:HTMLElement,views:Map<string,HTMLElement>,render:Renderers){
    const mounted=new Map<string,ReturnType<typeof createRow>>()
    let hint:string|undefined
    function update(p:Project,rows:Row[],extent:number,active:string|undefined,automation:Map<string,Automation>,revision:number,areaClip?:Clip){
        const live=new Map<string,Row>(rows.map(r=>[r.id,r]))
        for(const [id,view] of mounted){
            const row=live.get(id)
            if(row?.track===view.track && row.unit===view.unit)continue
            view.terminate()
            mounted.delete(id)
            views.delete(id)
            if(!row)automation.delete(id)
        }
        const anySolo=rows.some(r=>r.unit.box.solo.getValue())
        // History may restore older native selection pointers. An explicit
        // work area still belongs to its current clip, even on a stacked lane.
        const selection=new Set(areaClip?[areaClip.region]:p.regionSelection.selected())
        let cursor=container.firstElementChild
        rows.forEach((row,i)=>{
            let view=mounted.get(row.id)
            if(!view){
                view=createRow(row,p,render)
                view.setHint(hint)
                mounted.set(row.id,view)
                views.set(row.id,view.lane)
            }
            view.update(row,i,extent,anySolo,active===row.id,automation.get(row.id),revision,selection)
            // Skip the transient redraw row without detaching subsequent tracks.
            while(cursor?.classList.contains('ft-st-redraw'))cursor=cursor.nextElementSibling
            if(cursor!==view.wrapper)container.insertBefore(view.wrapper,cursor)
            else cursor=cursor.nextElementSibling
        })
    }
    return {update,
        setHint(value?:string){
            if(hint===value)return
            hint=value
            for(const view of mounted.values())view.setHint(value)
        },
        tempoChanged(){for(const view of mounted.values())view.tempoChanged()},
        clear(){
            for(const view of mounted.values())view.terminate()
            mounted.clear()
            views.clear()
        }}
}
