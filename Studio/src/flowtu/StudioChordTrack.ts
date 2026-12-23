import {MetaData} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'

export const chordTrackKey='flowtu:timeline:Chords:v1'
export type ChordPoint={at:number;name:string;end?:number;analysis?:boolean}

export function readChordTrack(p:Project,key=chordTrackKey):ChordPoint[]{
    const saved=MetaData.read(p.rootBox,key)
    return Array.isArray(saved)?saved.flatMap(o=>{
        if(!o||typeof o!=='object'||Array.isArray(o)||typeof o.at!=='number'||typeof o.name!=='string')return []
        const point:ChordPoint={at:o.at,name:o.name}
        if(typeof o.end==='number'&&o.end>o.at)point.end=o.end
        if(o.analysis===true)point.analysis=true
        return [point]
    }).sort((a,b)=>a.at-b.at):[]
}

function chordEnd(p:ChordPoint,next?:ChordPoint){
    return Math.min(next?.at??Infinity,p.end??next?.at??(p.at+3840))
}

// Retain hand-edited intervals and both tails of a machine chord that crosses the selection.
// Only re-analyse the requested range, including when the range starts halfway into a bar.
export function mergeChords(previous:ChordPoint[],detected:ChordPoint[],start:number,end:number,replaceManual=false){
    const kept:ChordPoint[]=[],protectedSpans:{from:number,to:number}[]=[]
    const manualEnds=new Map<ChordPoint,number>()
    previous.forEach((p,i)=>{
        const until=chordEnd(p,previous[i+1])
        if(!p.analysis&&until>p.at)manualEnds.set(p,until)
        if(p.at>=end||until<=start){kept.push(p);return}
        if(!p.analysis&&!replaceManual){
            kept.push(p)
            protectedSpans.push({from:p.at,to:until})
            return
        }
        if(p.at<start)kept.push({...p,end:start})
        if(until>end)kept.push({...p,at:end,end:until})
    })
    let written=0
    for(const p of detected){
        let at=Math.max(start,p.at)
        const until=Math.min(end,p.end??end)
        const emit=(to:number)=>{
            if(at<to){kept.push({at,name:p.name,end:to,analysis:true});written++}
        }
        for(const span of protectedSpans){
            if(span.from>=until)break
            if(span.to<=at)continue
            emit(span.from)
            at=span.to
        }
        emit(until)
    }
    kept.sort((a,b)=>a.at-b.at)
    // Replacing the next marker can change the displayed length of a manual
    // chord, even immediately before the selection. Pin only affected ends.
    const points=kept.map((p,i)=>{
        const until=manualEnds.get(p)
        return until!==undefined&&until!==chordEnd(p,kept[i+1])?{...p,end:until}:p
    })
    return {points,written,protectedCount:protectedSpans.length}
}

// Chords that came from audio remain attached to the performance when the grid
// follows that recording. Hand-edited guide events stay on their musical beats.
export function regridAnalysis(project:Project,preview:Project,anchor:number){
    const previous=readChordTrack(project)
    if(!previous.some(x=>x.analysis&&(x.end??Infinity)>anchor))return
    const tick=(at:number)=>at<=anchor?at:Math.round(preview.tempoMap.secondsToPPQN(project.tempoMap.ppqnToSeconds(at)))
    const moved=previous.flatMap((chord,i)=>{
        if(!chord.analysis)return []
        const at=tick(chord.at),end=tick(chord.end??previous[i+1]?.at??chord.at+3840)
        return end>at?[{...chord,at,end}]:[]
    })
    const manual=previous.flatMap((x,i)=>{
        if(x.analysis)return []
        return [x.end||!previous[i+1]?x:{...x,end:previous[i+1].at}]
    })
    const {points}=mergeChords(manual,moved,0,Number.MAX_SAFE_INTEGER)
    return ()=>MetaData.store(project.rootBox,points,chordTrackKey)
}
