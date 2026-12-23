import {MetaData,type AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import {isColor} from './folder-tree'

// No entry means "follow the track". Store the actual RGB value on the
// region so neither later palette changes nor deleting its source affect it.
const origin='flowtu:audio-clip-tint:v1'

export function clipTint(region:AudioRegionBoxAdapter){
    const value=MetaData.read(region.box,origin)
    return isColor(value)?value:undefined
}

// Called inside the same project edit as the move, copy or split.
export function pinClipTint(region:AudioRegionBoxAdapter,tint:string|undefined){
    if(isColor(tint)&&clipTint(region)===undefined)MetaData.store(region.box,tint,origin)
}

export function watchClipTint(region:AudioRegionBoxAdapter,update:(tint:string|undefined)=>void){
    return MetaData.catchupAndSubscribe(region.box,origin,entry=>{
        const tint=entry.unwrapOrNull()
        update(isColor(tint)?tint:undefined)
    })
}
