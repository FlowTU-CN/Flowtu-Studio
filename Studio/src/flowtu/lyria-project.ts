import {projects,projectVersion} from './lyria-portable'
import type {Project} from '@opendaw/studio-core'
import {AudioFileBox} from '@opendaw/studio-boxes'
import {MetaData} from '@opendaw/studio-adapters'

// Only small, non-secret placement metadata lives on the sample. Original
// signed Parts are opaque assets in the .flowtu container, not in the graph.
export const lyriaLinkKey='flowtu:lyria-link-v1'
export type StemClock={source:number,target:number}[]
export type LyriaLink={version:string,duration:number,placedOffset:number,placedLength:number,part?:string,stemClock?:StemClock}
export type CalibratedParent={version:string,duration:number,stemClock:StemClock}
export function projectLink(take:{version?:string,duration:number,trim:boolean,target:number,offset?:number,part?:string,calibrated?:CalibratedParent}):LyriaLink|undefined{
    const parent=take.calibrated??take
    if(!projectVersion(parent.version))return
    return {version:parent.version,duration:parent.duration,...take.calibrated,placedOffset:take.trim?take.offset??0:0,
        placedLength:take.trim?take.target:take.duration,part:take.part}
}
// Only clock-aware consumers may access calibrated prints.
export function readLink(box:AudioFileBox,withClock=false):LyriaLink|undefined{
    const link=MetaData.read(box,lyriaLinkKey) as LyriaLink|undefined
    if(!link||!projectVersion(link.version))return
    const {duration,placedOffset,placedLength,part,stemClock}=link
    if(stemClock!==undefined){
        if(!withClock||!Array.isArray(stemClock)||stemClock.length<2||stemClock.length>8192||!stemClock.at(-1)||
            stemClock[0]?.target!==0||stemClock[0]?.source<0||stemClock.at(-1)!.source>duration+.01||
            stemClock.at(-1)!.target>1200||stemClock.some((a,i)=>!a||!Number.isFinite(a.source)||!Number.isFinite(a.target)||
                i>0&&(a.source<=stemClock[i-1].source||a.target<=stemClock[i-1].target)))return
    }
    if(![duration,placedLength,placedOffset].every(Number.isFinite)||duration<=0||placedOffset<0||placedLength<=0||
        placedOffset+placedLength>(stemClock?.at(-1)?.target??duration)+.02||part!==undefined&&(typeof part!=='string'||part.length>80))return
    return link
}
export function collectLyriaAssets(project:Project){
    const all=projects.get(project),used=new Map<string,Blob>()
    if(all?.size)for(const box of project.boxGraph.boxes()){
        if(!(box instanceof AudioFileBox))continue
        const link=readLink(box,true),asset=link&&all.get(link.version)
        if(link&&asset)used.set(link.version,asset)
    }
    return used
}
