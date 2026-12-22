import {frameToSeconds,secondsToFrame,type FrameRate} from './time-format'
import type {PictureSource} from './StudioFilmstrip'
import type {SimpleSelection} from './simple-types'

// A chosen range must not silently expand to the whole film or slip past a cut.
export function scoringSpan(source:PictureSource, selection:SimpleSelection){
    const left=Math.max(0,source.offset), right=source.offset+source.duration
    if(!Number.isFinite(left+right)||right<=left)return
    if(!(selection.end>selection.start))return {start:left,end:right}
    if(selection.start<left-.002 || selection.end>right+.002 || selection.start>=right || selection.end<=left)return
    return {...selection,start:Math.max(left,selection.start),end:Math.min(right,selection.end)}
}
export function stepPicture(source:PictureSource, seconds:number, rate:FrameRate, direction:number){
    const frame=secondsToFrame(seconds-source.offset,rate)+direction
    const last=Math.max(0,secondsToFrame(source.duration,rate,'ceil')-1)
    return Math.max(0,source.offset+frameToSeconds(Math.max(0,Math.min(last,frame)),rate))
}
