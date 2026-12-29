import type {EffectAssignment,EffectItem,EffectLane} from './sfx-plan'

export type BeginEffectPulses=ReturnType<typeof effectPulses>['begin']

// 新轨成功写入工程之前仅显示临时行。一条轨的多个待生成片段共享同一行。
export function effectPulses(container:HTMLElement,views:Map<string,HTMLElement>,extent:()=>number){
    const slots=new Map<EffectLane,{row:HTMLElement,body:HTMLElement}>()
    const jobs=new Map<string,{assignment:EffectAssignment,node:HTMLElement,failed:boolean}>()
    function clear(){
        for(const {node} of jobs.values())node.remove()
        for(const {row} of slots.values())row.remove()
        jobs.clear();slots.clear()
    }
    function draw(){
        if(!slots.size&&!jobs.size)return
        const span=extent()
        const used=new Set<EffectLane>()
        for(const {assignment,node} of jobs.values()){
            const {item,lane}=assignment
            let body=lane.trackId?views.get(lane.trackId):undefined
            if(!body){
                if(!slots.has(lane)){
                    const row=document.createElement('div'),header=document.createElement('div'),body=document.createElement('div')
                    row.className='ft-st-row ft-st-redraw ft-sfx-placeholder'
                    header.className='ft-st-head'
                    header.textContent=lane.label
                    body.className='ft-st-lane'
                    row.append(header,body)
                    slots.set(lane,{row,body})
                }
                body=slots.get(lane)!.body
                used.add(lane)
            }
            if(node.parentElement!==body)body.append(node)
            const left=item.startMs/1000
            node.hidden=!(span>left)
            if(node.hidden)continue
            node.style.left=100*left/span+'%'
            node.style.width=100*Math.min(item.durationMs/1000,span-left)/span+'%'
        }
        // 排序依赖预排顺序，已写入的真实行不参与 DOM 移动。
        let before:Element|null=null
        for(const [lane,{row}] of [...slots].reverse()){
            const mounted=lane.trackId?views.get(lane.trackId)?.parentElement:undefined
            if(!used.has(lane)){
                row.remove()
                if(mounted?.parentElement===container)before=mounted
            }else{
                if(row.parentElement!==container||row.nextElementSibling!==before)container.insertBefore(row,before)
                before=row
            }
        }
        if(!jobs.size)clear()
    }
    function remove(id:string){
        jobs.get(id)?.node.remove()
        jobs.delete(id);draw()
    }
    function begin(plan:Map<string,EffectAssignment>,retry:(item:EffectItem)=>void){
        clear()
        for(const [id,assignment] of plan){
            const node=document.createElement('div')
            node.className='ft-st-pulse ft-sfx-pulse'
            node.setAttribute('role','status')
            node.ariaLabel='生成中 · '+assignment.item.name
            node.textContent=assignment.item.name
            jobs.set(id,{assignment,node,failed:false})
        }
        draw()
        jobs.values().next().value?.node.parentElement?.scrollIntoView({block:'nearest',inline:'nearest'})
        function fail(id:string){
            const job=jobs.get(id)
            if(!job)return
            job.failed=true
            const button=document.createElement('button')
            button.type='button';button.className='ft-sfx-retry';button.disabled=true
            button.textContent='重试'
            button.ariaLabel=button.title=job.assignment.item.name+' 生成失败，本批结束后可重试'
            button.onpointerdown=e=>e.stopPropagation()
            // 仅打开草稿，取消时保留标记。下一次提交被接受后再更新预览。
            button.onclick=e=>{e.stopPropagation();retry(job.assignment.item)}
            job.node.replaceWith(button);job.node=button
            draw()
        }
        return {remove,fail,finish(){
            for(const [id,job] of jobs){
                if(!job.failed){remove(id);continue}
                job.node.removeAttribute('disabled')
                job.node.ariaLabel=job.node.title=job.assignment.item.name+' 生成失败，点击重新设置'
            }
        }}
    }
    return {begin,draw,clear}
}
