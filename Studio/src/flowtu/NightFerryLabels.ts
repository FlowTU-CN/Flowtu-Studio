import {MetaData} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {nightLabelsKey} from './NightFerryDemo'
import {caption,nightLabel} from './workbench-copy'
import type {StudioLanguage} from './studio-language'

const systemLabelsKey='flowtu:studio:track-labels:v1'
function entries(project:Project|undefined,key:string){
    const labels=project&&MetaData.read(project.rootBox,key)
    return labels&&typeof labels==='object'&&!Array.isArray(labels)?labels:{}
}

// Call only in the existing create/rename transaction. Undo restores the name
// and its provenance together. Never infer ownership from a translated word.
export function markSystemTrack(project:Project,id:string,key:string,original:string,base=caption(key)){
    const labels=entries(project,systemLabelsKey)
    const suffix=original.slice(base.length)
    labels[id]=[key,original,original.startsWith(base)&&/^ \d+$/.test(suffix)?suffix:'']
    MetaData.store(project.rootBox,labels,systemLabelsKey)
}
export function clearTrackLabel(project:Project,id:string){
    for(const key of [systemLabelsKey,nightLabelsKey]){
        const labels=entries(project,key)
        if(!Object.hasOwn(labels,id))continue
        delete labels[id]
        if(Object.keys(labels).length)MetaData.store(project.rootBox,labels,key)
        else MetaData.clear(project.rootBox,key)
    }
}

// Earlier Lyria takes used different action names. Keep the original metadata
// and the Mureka vocabulary intact. Custom track names never pass this gate.
const legacyPartActions=new Map([
    ['新增独奏轨','生成单声部'],['叠加声部','添加声部'],['提取单轨','提取声部']
])
function systemTitle(key:string){
    if(key.startsWith('Mureka · ')||!/(新增独奏轨|叠加声部|提取单轨)/.test(key))return key
    return key.split(' · ').map(part=>legacyPartActions.get(part)??part).join(' · ')
}

// Resolve metadata once per view update. No edits to the project on locale changes.
export function displayNames(project?:Project){
    const originals=entries(project,nightLabelsKey),system=entries(project,systemLabelsKey)
    return (id:string|undefined,source:string,language?:StudioLanguage):string=>{
        if(!id)return source
        if(originals[id]===source)return nightLabel(source,language)
        const pair=system[id]
        if(!Array.isArray(pair)||typeof pair[0]!=='string'||pair[1]!==source)return source
        // The engine adds a numeric suffix when creating another track of the same type.
        const suffix=typeof pair[2]==='string'?pair[2]:source.match(/ \d+$/)?.[0]??''
        return caption(systemTitle(pair[0]),language)+suffix
    }
}
