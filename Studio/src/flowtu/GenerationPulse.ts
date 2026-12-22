import type {SimpleSelection} from './simple-types'

export type BeginGeneration = (area:SimpleSelection, label:string) => () => void

/** Keep the job anchored to its original range, even after selection or zoom changes. */
export function generationPulse(lanes:Map<string,HTMLElement>,domain:HTMLElement,footer:HTMLElement,getExtent:()=>number){
    const active=new Set<{area:SimpleSelection,node:HTMLElement}>()
    function draw(){
        for(const {area,node} of active){
            const extent=getExtent(),lane=area.trackId?lanes.get(area.trackId):undefined
            const start=Math.max(0,area.start),end=Math.min(extent,area.end)
            if(!Number.isFinite(end-start)||end<=start||area.trackId&&!lane){
                node.remove()
                continue
            }
            const clip=area.clipId && lane ? [...lane.querySelectorAll<HTMLElement>('[data-clip-id]')]
                .find(item=>item.dataset.clipId===area.clipId) : undefined
            const short=area.placement==='footer'
            const host=lane??(short?footer:domain)
            node.style.left=(100*start/extent)+'%'
            node.style.width=(100*(end-start)/extent)+'%'
            node.style.top=clip?.style.top||(lane||short?'4px':'0')
            node.style.height=lane||short?'calc(var(--st-row) - 8px)':'100%'
            if(node.parentElement!==host)host.append(node)
        }
    }
    const begin:BeginGeneration=(area,label)=>{
        const node=document.createElement('div')
        node.className='ft-st-pulse'
        node.setAttribute('role','status')
        node.setAttribute('aria-label',label)
        node.innerHTML='<span aria-hidden="true"><img src="'+(import.meta.env?.BASE_URL ?? "/")+'flowtu-icon.png?v=26f" alt=""></span>'
        const job={area:{...area},node}
        active.add(job)
        draw()
        return ()=>{active.delete(job);node.remove()}
    }
    function clear(){for(const {node} of active)node.remove();active.clear()}
    return {begin,draw,clear}
}
