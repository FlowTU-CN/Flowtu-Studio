import {UUID} from '@opendaw/lib-std'
import type {Soundfont} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import catalog from './StudioInstrumentPresets.json'

// Each pack has a content-derived UUID, independent of preset ordering in other packs.
// UUIDs already referenced by old projects must keep resolving to the original bytes.
export const legacyGM:Soundfont = {
    uuid:'15ec10b0-6095-4ef3-9561-c13c6c72b9a2', name:'TimGM6mb', size:5994284,
    url:'instruments/TimGM6mb.sf2', license:'GPL-2.0-only', origin:'import'
}
export const fluidPacks = catalog.map(({presets,uuid,...file})=>({
    font:{...file,uuid:uuid as Soundfont['uuid'],license:'MIT',origin:'openDAW'} satisfies Soundfont,
    presets
}))
export const fluidPresets=fluidPacks.flatMap(({font,presets})=>presets.map(p=>({...p,font})))
export type FluidPreset=typeof fluidPresets[number]
export type Patch={program:number;isDrum:boolean}

export function instrumentPreset({program,isDrum}:Patch):FluidPreset {
    const bank=isDrum?128:0
    return fluidPresets.find(p=>p.bank===bank&&p.program===program)??fluidPresets.find(p=>p.bank===bank&&p.program===0)!
}

export function studioSoundfont(uuid:string):Soundfont|undefined{
    return uuid===legacyGM.uuid?legacyGM:fluidPacks.find(pack=>pack.font.uuid===uuid)?.font
}

// The native manager deduplicates pending requests, tries OPFS first and stores both
// SF2 and metadata for project export. Do not preload the whole library on startup.
export async function loadInstrument(project: Project, font: Soundfont) {
    const loader=project.soundfontManager.getOrCreate(UUID.parse(font.uuid))
    if(loader.state.type==='loaded')return
    if(loader.state.type==='error')loader.invalidate()
    await new Promise<void>((resolve,reject)=>{
        const subscription=loader.subscribe(state=>{
            if(state.type!=='error'&&state.type!=='loaded')return
            subscription.terminate()
            if(state.type==='loaded')resolve()
            else reject(new Error(font.name+' · '+state.reason))
        })
    })
}
