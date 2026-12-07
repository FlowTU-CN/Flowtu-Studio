import {UUID} from '@opendaw/lib-std'
import {AudioContentFactory,type Project} from '@opendaw/studio-core'
import {AudioFileBox} from '@opendaw/studio-boxes'
import {InstrumentFactories,type Sample} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'

/** Prepare every sample first. Four aligned tracks enter the native graph as one undo step. */
export async function importAnalysisStems(service:StudioService,project:Project,
    stems:ReadonlyArray<{name:string;audio:ArrayBuffer}>,signal:AbortSignal,valid:()=>boolean=()=>true) {
    const check=()=>{signal.throwIfAborted();if(!service.hasProfile||service.project!==project||!valid())throw new Error('The analysis context changed.')}
    check()
    const prepared:{name:string;sample:Sample}[]=[]
    for(const stem of stems){
        check()
        const sample=await service.sampleService.importFile({name:stem.name,bpm:0,arrayBuffer:stem.audio})
        await service.sampleManager.getAudioData(UUID.parse(sample.uuid))
        check();prepared.push({name:stem.name,sample})
    }
    check()
    const ids:string[]=[]
    project.editing.modify(()=>{
        for(const {name,sample} of prepared){
            const {trackBox,audioUnitBox}=project.api.createInstrument(InstrumentFactories.Tape,{name})
            audioUnitBox.volume.setValue(0)
            const uuid=UUID.parse(sample.uuid)
            const file=project.boxGraph.findBox<AudioFileBox>(uuid).unwrapOrElse(()=>AudioFileBox.create(project.boxGraph,uuid,box=>{
                box.fileName.setValue(name);box.endInSeconds.setValue(sample.duration)
            }))
            const region=AudioContentFactory.createNotStretchedRegion({boxGraph:project.boxGraph,sample,audioFileBox:file,position:0,targetTrack:trackBox,name})
            ids.push(UUID.toString(region.address.uuid))
        }
    },true)
    return ids
}
