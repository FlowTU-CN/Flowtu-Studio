import type {Project} from '@opendaw/studio-core'
import type {MarkerLane,RhythmMark} from '../StudioRhythmMarkers'
export function drawProjectTempo(project:Project,points:readonly {time:number,bpm:number}[]):void
export function editProjectRhythm(
    project:Project,lane:MarkerLane,from:number|null,to:number|null,
    read:(lane:MarkerLane,grid:RhythmMark[])=>RhythmMark[],
    save:(start:number,stop:number,bars:RhythmMark[],beats:RhythmMark[],barGrid:RhythmMark[],beatGrid:RhythmMark[])=>void
):void
