import {UUID} from '@opendaw/lib-std'
import {AudioFileBox,AudioRegionBox} from '@opendaw/studio-boxes'
import {MetaData} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {normalizeSongInfo} from './SongTags'

export {readSongTags} from './SongTags'

export type SongInfo = {
    prompt?:string
    creationDescription?:string
    lyrics?:string
    style?:string
    plan?:string
    modelLyrics?:string
    analysisLyrics?:string
    analysisStyle?:string
    origin?:'studio'|'tags'|'analysis'
}

export const infoKey='flowtu:song-info:v1'

// Region copies and cuts keep the same file pointer. Resolve it directly so
// this works while the native import transaction is still creating adapters.
function songFile(project:Project,clipId:string){
    if(!UUID.validateString(clipId))return
    const region=project.boxGraph.findBox(UUID.parse(clipId)).unwrapOrNull()
    if(!(region instanceof AudioRegionBox))return
    const file=region.file.targetVertex.unwrapOrNull()?.box
    return file instanceof AudioFileBox?file:undefined
}

export function songInfo(project:Project,clipId:string):SongInfo|undefined{
    const file=songFile(project,clipId)
    return file?normalizeSongInfo(MetaData.read(file,infoKey)):undefined
}

/** Call inside the native edit that adds or updates the song. */
export function storeSongInfo(project:Project,clipId:string,info:SongInfo):void{
    const value=normalizeSongInfo(info)
    const file=songFile(project,clipId)
    if(file&&value)MetaData.store(file,value,infoKey)
}
