import type {Project} from '@opendaw/studio-core'
import {MetaData} from '@opendaw/studio-adapters'
import {editProjectRhythm} from './analysis/project-rhythm.js'

export type MarkerLane='bar'|'beat'
export type RhythmMark={time:number,manual?:boolean,label?:string}
type Change={lane:MarkerLane,from:number|null,to:number|null,manual?:boolean,committed?:boolean}
type Preview={
    start:number,end:number,bar:RhythmMark[],beat:RhythmMark[],
    canEdit:()=>boolean,
    sync:()=>void
}
const key='flowtu:timeline:RhythmMarkers:v1'
const same=(a:number,b:number)=>Math.abs(a-b)<.0005
const previews=new WeakMap<Project,Preview>()
const watches=new WeakMap<Project,()=>void>()
export function watchRhythm(p:Project,refresh:()=>void){
    watches.set(p,refresh)
    const subscription=MetaData.catchupAndSubscribe(p.rootBox,key,()=>{
        refresh()
        queueMicrotask(()=>previews.get(p)?.sync())
    })
    return {terminate(){subscription.terminate();watches.delete(p)}}
}

function changes(p:Project):Change[]{
    const value=MetaData.read(p.rootBox,key)
    if(!Array.isArray(value))return []
    return value.flatMap(row=>{
        if(!row||typeof row!=='object'||Array.isArray(row))return []
        const {lane,from,to}=row
        if(lane!=='bar'&&lane!=='beat')return []
        const valid=(v:unknown)=>v===null||typeof v==='number'&&Number.isFinite(v)&&v>=0
        return valid(from)&&valid(to)&&(from!==null||to!==null)?[{lane,from:from as number|null,to:to as number|null,manual:row.manual!==false,committed:row.committed===true}]:[]
    })
}

// Keep independent positions in project seconds. A change to a generated
// guide shadows the old position, without modifying any conductor events.
export function rhythmMarks(p:Project,lane:MarkerLane,grid:RhythmMark[]){
    const preview=previews.get(p)
    const inside=(t:number)=>preview && t>=preview.start && t<preview.end
    const edits=changes(p).filter(c=>c.lane===lane)
    const points=grid.filter(m=>!inside(m.time)&&!edits.some(c=>
        c.from!==null&&same(c.from,m.time)||c.to!==null&&same(c.to,m.time)))
    for(const {to,manual} of edits)if(to!==null&&!inside(to))points.push({time:to,manual,label:grid.find(m=>same(m.time,to))?.label})
    if(preview)for(const m of preview[lane])points.push({...m,time:m.time+preview.start})
    return points.sort((a,b)=>a.time-b.time)
}

export function editRhythmMark(p:Project,lane:MarkerLane,from:number|null,to:number|null){
    const preview=previews.get(p)
    const inside=(t:number)=>preview && t>=preview.start && t<preview.end
    if(from!==null&&to!==null&&same(from,to))return
    if(preview&&inside(from??to!)&&!preview.canEdit())throw Error('请回到可编辑的「本次校准」后调整记号。')
    editProjectRhythm(p,lane,from,to,(kind,grid)=>rhythmMarks(p,kind,grid),(start,stop,bars,beats,barGrid,beatGrid)=>{
        const pending=changes(p).filter(c=>[c.from,c.to].every(t=>t===null||t<start||t>=stop))
        const diff=(kind:MarkerLane,marks:RhythmMark[],grid:RhythmMark[])=>{
            for(const m of grid)if(!marks.some(n=>same(n.time,m.time)))
                pending.push({lane:kind,from:m.time,to:null,committed:true})
            for(const m of marks)if(m.manual||!grid.some(n=>same(n.time,m.time)))
                pending.push({lane:kind,from:null,to:m.time,manual:!!m.manual,committed:true})
        }
        diff('bar',bars,barGrid)
        diff('beat',beats,beatGrid)
        MetaData.store(p.rootBox,pending,key)
    })
}

function record(p:Project,edits:Change[]){
    const list=changes(p)
    for(const {lane,from,to} of edits){
        if(to!==null&&list.some(c=>c.lane===lane&&c.to!==null&&same(to,c.to)))continue
        const index=list.findIndex(c=>c.lane===lane&&(from===null
            ?c.to===null&&to!==null&&c.from!==null&&same(c.from,to)
            :c.to!==null&&same(c.to,from)))
        const original=index<0?from:list.splice(index,1)[0].from
        if(original!==to&&(original===null||to===null||!same(original,to)))list.push({lane,from:original,to})
    }
    p.editing.modify(()=>MetaData.store(p.rootBox,list,key),true)
}

// The dock previews local edits. Upper-lane changes use the project clock
// immediately and the dock follows the conductor through syncProject.
export function clipRhythm(p:Project,origin:()=>number,duration:number){
    let current:Preview|undefined
    const initial=()=>{
        const start=origin(),end=start+duration
        return changes(p).filter(c=>[c.from,c.to].every(t=>t===null||t>=start&&t<end))
            .map(c=>({...c,from:c.from===null?null:c.from-start,to:c.to===null?null:c.to-start}))
    }
    let last=initial()
    return {
        initial:()=>last=initial(),
        record(edits:Change[]){
            if(!edits.length||!current||previews.get(p)!==current)return
            const start=current.start
            record(p,Array.from(edits,c=>({lane:c.lane,from:c.from===null?null:c.from+start,to:c.to===null?null:c.to+start})))
            last=initial()
        },
        publish(bar:RhythmMark[],beat:RhythmMark[],canEdit:Preview['canEdit'],restore:(edits:Change[])=>void){
            const start=origin()
            current={start,end:start+duration,bar,beat,canEdit,sync(){
                const next=initial()
                if(JSON.stringify(last)===JSON.stringify(next))return
                const prev=last
                last=next
                const missing=(a:Change[],b:Change[])=>a.filter(c=>!b.some(d=>d.lane===c.lane&&d.from===c.from&&d.to===c.to))
                restore([...missing(prev,next).reverse().map(c=>({lane:c.lane,from:c.to,to:c.from})),...missing(next,prev)])
            }}
            previews.set(p,current)
            watches.get(p)?.()
        },
        close(){
            if(!current||previews.get(p)!==current)return
            previews.delete(p)
            current=undefined
            watches.get(p)?.()
        }
    }
}

// Consume only pending marks in the applied clip, in the conductor's undo step.
export function consumeRhythmMarks(p:Project,start:number,end:number){
    const list=changes(p),keep=list.filter(c=>[c.from,c.to].some(t=>t!==null&&(t<start||t>=end)))
    if(keep.length!==list.length)MetaData.store(p.rootBox,keep,key)
}
