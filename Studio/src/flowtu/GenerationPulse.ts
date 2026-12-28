import type {SimpleSelection} from './simple-types'

export type BeginGeneration = (area:SimpleSelection, label:string, below?:boolean) => () => void

/** Keep the job anchored to its original range, even after selection or zoom changes. */
export function generationPulse(lanes:Map<string,HTMLElement>,domain:HTMLElement,footer:HTMLElement,getExtent:()=>number){
    // A pending take is a view only. Nothing enters the undo stack, the
    // shared document or a saved project until the audio has been decoded.
    function reserve(label:string){
        const row=document.createElement('div'),head=document.createElement('div'),lane=document.createElement('div')
        row.className='ft-st-row ft-st-redraw'
        head.className='ft-st-head'
        head.textContent=label
        lane.className='ft-st-lane'
        row.append(head,lane)
        return {row,lane}
    }
    const active=new Set<{area:SimpleSelection,node:HTMLElement,slot?:ReturnType<typeof reserve>}>()
    function draw(){
        for(const {area,node,slot} of active){
            const extent=getExtent(),lane=area.trackId?lanes.get(area.trackId):undefined
            const start=Math.max(0,area.start),end=Math.min(extent,area.end)
            if(!Number.isFinite(end-start)||end<=start||area.trackId&&!lane){
                slot?.row.remove()
                node.remove()
                continue
            }
            if(slot){
                const anchor=lane?.parentElement
                if(!anchor){slot.row.remove();continue}
                if(anchor.nextElementSibling!==slot.row)anchor.after(slot.row)
            }
            const clip=!slot && area.clipId && lane ? [...lane.querySelectorAll<HTMLElement>('[data-clip-id]')]
                .find(item=>item.dataset.clipId===area.clipId) : undefined
            const short=area.placement==='footer'
            const host=slot?.lane??lane??(short?footer:domain)
            node.style.left=(100*start/extent)+'%'
            node.style.width=(100*(end-start)/extent)+'%'
            node.style.top=clip?.style.top||(lane||short?'4px':'0')
            node.style.height=lane||short?'calc(var(--st-row) - 8px)':'100%'
            if(node.parentElement!==host)host.append(node)
        }
    }
    const begin:BeginGeneration=(area,label,below=false)=>{
        const node=document.createElement('div')
        node.className='ft-st-pulse'
        node.setAttribute('role','status')
        node.setAttribute('aria-label',label)
        node.innerHTML='<span aria-hidden="true"><img src="'+(import.meta.env?.BASE_URL ?? "/")+'flowtu-icon.png?v=26f" alt=""></span>'
        const job={area:{...area},node,slot:below&&area.trackId?reserve(label):undefined}
        active.add(job)
        draw()
        job.slot?.row.scrollIntoView({block:'nearest',inline:'nearest'})
        return ()=>{active.delete(job);job.slot?.row.remove();node.remove()}
    }
    function clear(){for(const {node,slot} of active){slot?.row.remove();node.remove()}active.clear()}
    return {begin,draw,clear}
}
