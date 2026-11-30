import type {VideoAnalysisSegment} from './studio-video-analysis'

export type PictureBoundary='opening'|'cut'|'duration'|'model'
export type RefinedVideoRange={start:number; end:number; boundary:PictureBoundary; segmentIndex:number}

/** Only refine model boundaries within ±2 seconds; unrelated cuts cannot replace semantic segments. */
export function refineVideoAnalysis(segments:readonly VideoAnalysisSegment[],cuts:readonly number[],duration:number,maxLength:number):RefinedVideoRange[] {
    if(!segments.length||!Number.isFinite(duration)||duration<=0||!Number.isFinite(maxLength)||maxLength<=0)throw new Error('Invalid video analysis ranges.')
    const starts=[0],kinds:PictureBoundary[]=['opening']
    for(let i=1;i<segments.length;i++) {
        const proposed=segments[i].start
        const next=i+1<segments.length?segments[i+1].start:duration
        const candidates=cuts.filter(t=>Math.abs(t-proposed)<=2&&t>starts[i-1]+.025&&t<Math.min(next,duration)-.025)
        candidates.sort((a,b)=>Math.abs(a-proposed)-Math.abs(b-proposed)||a-b)
        const cut=candidates[0]
        starts.push(cut??proposed);kinds.push(cut===undefined?'model':'cut')
    }
    starts.push(duration)
    const ranges:RefinedVideoRange[]=[]
    for(let i=0;i<segments.length;i++) {
        let start=starts[i],boundary=kinds[i]
        while(starts[i+1]-start>maxLength+.000001) {
            const limit=start+maxLength
            const cut=cuts.filter(t=>t>start+Math.min(.2,maxLength/4)&&t<=limit).at(-1)
            const end=cut??limit
            ranges.push({start,end,boundary,segmentIndex:i});start=end;boundary='duration'
            if(ranges.length>=1000)throw new Error('The picture needs more than the 1,000 sections supported by this project.')
        }
        if(starts[i+1]<=start)throw new Error('Invalid video analysis ranges.')
        ranges.push({start,end:starts[i+1],boundary,segmentIndex:i})
        if(ranges.length>1000)throw new Error('The picture needs more than the 1,000 sections supported by this project.')
    }
    return ranges
}
