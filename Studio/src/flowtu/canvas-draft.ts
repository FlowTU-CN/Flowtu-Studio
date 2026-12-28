import type {Project} from '@opendaw/studio-core'
import type {SongInfo} from './SongInfo'
import type {SimpleSelection} from './simple-types'

// Only an explicit canvas handoff may populate drafts. Bind to the actual audio
// file so cuts work, but replacing a clip cannot inherit the old song's text.
export const canvasFiles = new WeakMap<Project, Map<string, SongInfo>>()

type Clip = {id:string, start:number, end:number}
export function canvasSource<C extends Clip>(rows: readonly {id:string, clips:readonly C[]}[],
    area:SimpleSelection, resolve:(clip:C)=>SongInfo|undefined): SongInfo|undefined {
    if(area.placement)return
    let found:SongInfo|undefined
    for(const row of rows){
        if(area.trackId && area.trackId!==row.id)continue
        for(const clip of row.clips){
            if(area.clipId && area.clipId!==clip.id)continue
            if(area.end>area.start && (clip.end<=area.start || clip.start>=area.end))continue
            const info=resolve(clip)
            if(!info || found && (found.lyrics!==info.lyrics || found.prompt!==info.prompt))return
            found=info
        }
    }
    return found
}

// Once edited (including an intentional clear), the field belongs to the user.
export function draftField(){
    let automatic='', manual=false
    return {
        edit(){manual=true},
        sync(current:string, source:string|undefined, limit:number){
            if(current!==automatic)manual=true
            if(manual)return current
            automatic=source && source.length<=limit ? source : ''
            return automatic
        }
    }
}
