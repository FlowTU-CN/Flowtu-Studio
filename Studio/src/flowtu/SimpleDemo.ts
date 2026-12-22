import {assignStudioTint} from './StudioPalette'
import {AudioContentFactory} from '@opendaw/studio-core'
import {AudioFileBox} from '@opendaw/studio-boxes'
import {InstrumentFactories,MetaData} from '@opendaw/studio-adapters'
import {Progress, UUID} from '@opendaw/lib-std'
import {PPQN} from '@opendaw/lib-dsp'
import type {StudioService} from '../service/StudioService'
import {editLiteClip} from './lite-clip-edit'
import {liteTracks} from './lite-track-edit'
import {seekTimeline} from './timeline-seek'
import {setWorkArea} from './work-area'
import {takeRegion} from './scoring-model'

const stems = [
    {file:'lead', name:'合成器', cuts:[15,10,5]}, {file:'chords', name:'电钢琴', cuts:[10]},
    {file:'bass', name:'贝斯', cuts:[]}, {file:'drums', name:'鼓组', cuts:[15,5]}
]

/** Decode outside the transaction. Never mix the example into an existing song. */
export async function openSimpleDemo(service: StudioService, signal: AbortSignal) {
    const project=service.project
    const intact=()=>service.hasProfile && service.project===project && liteTracks(project).length===0
    if(!intact()) throw new Error('示例需要一个空白工程。')
    const samples=await Promise.all(stems.map(async stem=>{
        const response=await fetch(import.meta.env.BASE_URL+'flowtu-simple/'+stem.file+'.mp3',{signal})
        if(!response.ok) throw new Error('示例音频加载失败，请重试。')
        const sample=await service.sampleService.importFile({name:stem.name,bpm:0,arrayBuffer:await response.arrayBuffer(),progressHandler:Progress.Empty})
        await service.sampleManager.getAudioData(UUID.parse(sample.uuid))
        return {...stem,sample}
    }))
    signal.throwIfAborted()
    if(!intact()) throw new Error('工程已有变更，已取消加载示例。')
    project.editing.modify(()=>{
        project.api.setBpm(96)
        // Eight bars from the local example. These are editable with the same conductor rows as user metadata.
        MetaData.store(project.rootBox,'F♯m','flowtu:workbench:key')
        const changes=['Dmaj9','C♯m7','F♯m9','E13','Dmaj9','C♯m7','F♯m9','E13']
        MetaData.store(project.rootBox,changes.map((name,i)=>({at:i*PPQN.Bar,end:(i+1)*PPQN.Bar,name,analysis:true})),'flowtu:timeline:Chords:v1')
        MetaData.store(project.rootBox,[{at:0,name:'Intro'},{at:4*PPQN.Bar,name:'Instrumental'}],'flowtu:timeline:Arrangement:v1')
        let selected=''
        for(const {sample,name,cuts} of samples){
            const unit=project.api.createInstrument(InstrumentFactories.Tape,{name})
            assignStudioTint(project,unit.audioUnitBox)
            unit.audioUnitBox.volume.setValue(0)
            const uuid=UUID.parse(sample.uuid)
            const audioFileBox=project.boxGraph.findBox<AudioFileBox>(uuid).unwrapOrElse(()=>
                AudioFileBox.create(project.boxGraph,uuid,b=>{b.fileName.setValue(name);b.endInSeconds.setValue(sample.duration)}))
            project.keepSampleInStorage(uuid)
            const region=AudioContentFactory.createNotStretchedRegion({boxGraph:project.boxGraph,targetTrack:unit.trackBox,sample,audioFileBox,name,position:0})
            const id=UUID.toString(region.address.uuid)
            for(const second of cuts){
                const right=editLiteClip(project,id,'split',Math.round(second*96*PPQN.Quarter/60))
                if(name===stems[0].name && second===5 && right) selected=right
            }
        }
        const focus=takeRegion(project,selected)
        if(focus){project.regionSelection.select(focus);project.timelineFocus.focusRegion(focus)}
        setWorkArea(project)
    },true)
    service.profile.updateMetaData('name','晚风经过')
    service.timeline.range.showUnitInterval(0,9*PPQN.Bar)
    seekTimeline(project,0)
}
