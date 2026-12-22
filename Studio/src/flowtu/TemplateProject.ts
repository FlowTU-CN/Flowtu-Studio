import JSZip from 'jszip'
import {BoxGraph} from '@opendaw/lib-box'
import {Option,Progress,UUID,type JSONValue} from '@opendaw/lib-std'
import {WavFile} from '@opendaw/lib-dsp'
import {MetaData,ProjectSkeleton} from '@opendaw/studio-adapters'
import {AudioFileBox,AudioUnitBox,BoxIO,CaptureAudioBox,CaptureMidiBox,SoundfontFileBox,TapeDeviceBox,TrackBox} from '@opendaw/studio-boxes'
import {Project,ProjectMeta,ProjectProfile,SoundfontStorage} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {projectExtent} from './work-area'
import {checkFont,portableOrigin,validateTemplateManifest} from './template-schema.mjs'
import {checkWave,readTemplateZip} from './template-zip'

export const templateLimit=512*1024*1024
const graphLimit=32*1024*1024
const format='flowtu-project-v1'
type Boxes=Record<string,{name:string,fields:Record<string,JSONValue>}>
const privateBoxes=new Set(['SelectionBox','UploadFileBox','ProjectMetaBox','MIDIControllerBox','CaptureAudioBox','CaptureMidiBox'])
const safeFile=(file:string)=>file.split(/[\\/]/).pop()||'Audio'
function budget(size:number,limit=templateLimit){
    if(size>limit)throw Object.assign(new RangeError('模板数据无效或超出限制。'),{code:'TEMPLATE_TOO_LARGE'})
}
function check(value:unknown):asserts value {
    if(!value)throw Error('模板数据无效或超出限制。')
}

// Change identities at both boundaries. UUID references also occur in native
// pointer strings, folder membership, A/B snapshots and crossfade metadata.
function rekey(boxes:Boxes){
    const ids=new Map(Object.keys(boxes).map(id=>[id,UUID.toString(UUID.generate())]))
    const text=JSON.stringify(boxes).replace(/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/g,id=>ids.get(id)??id)
    return {boxes:JSON.parse(text) as Boxes,ids}
}
function graphFrom(boxes:Boxes){
    const boxGraph=new BoxGraph<BoxIO.TypeMap>(Option.wrap(BoxIO.create))
    boxGraph.beginTransaction()
    for(const [id,{name,fields}] of Object.entries(boxes)){
        boxGraph.createBox(name as keyof BoxIO.TypeMap,UUID.parse(id),box=>box.fromJSON(fields))
    }
    boxGraph.endTransaction()
    boxGraph.verifyPointers()
    const mandatoryBoxes=ProjectSkeleton.findMandatoryBoxes(boxGraph)
    check(!boxGraph.findOrphans(mandatoryBoxes.rootBox).length)
    const live=boxGraph.boxes().slice()
    check(live.length===Object.keys(boxes).length)
    for(const box of live){
        const fields=boxes[UUID.toString(box.address.uuid)].fields
        // The native reader tolerates mismatches for old projects. Community
        // snapshots are current-schema only and must roundtrip exactly.
        check(box.isValid()&&JSON.stringify(box.toJSON())===JSON.stringify(fields))
        if(box instanceof AudioFileBox||box instanceof SoundfontFileBox)
            check(box.incomingEdges().some(p=>p.box.name!=='MetaDataBox'))
    }
    // Recorder device IDs and input settings belong to the author. Native
    // instrument adapters require a capture, so supply a fresh, unarmed one.
    boxGraph.beginTransaction()
    for(const unit of live){
        if(!(unit instanceof AudioUnitBox)||unit.type.getValue()!=='instrument')continue
        const audio=unit.input.pointerHub.incoming().some(p=>p.box instanceof TapeDeviceBox)
        unit.capture.refer(audio?CaptureAudioBox.create(boxGraph,UUID.generate()):CaptureMidiBox.create(boxGraph,UUID.generate()))
    }
    boxGraph.endTransaction()
    return {boxGraph,mandatoryBoxes}
}

function publicGraph(project:Project){
    // Clone the graph alone. No live adapters, no disk writes and no changes
    // to the render snapshot or to the author's undo history.
    const copy=new BoxGraph<BoxIO.TypeMap>(Option.wrap(BoxIO.create))
    copy.fromArrayBuffer(project.boxGraph.toArrayBuffer())
    const {rootBox}=ProjectSkeleton.findMandatoryBoxes(copy)
    copy.beginTransaction()
    for(const box of copy.boxes().slice()){
        if(copy.findBox(box.address.uuid).isEmpty())continue
        if(box instanceof TrackBox&&MetaData.read(box,'flowtu:asset-storage')===true||
            box instanceof AudioUnitBox&&MetaData.read(box,'flowtu:asset-only-unit')===true)box.delete()
    }
    copy.endTransaction()
    const boxes=JSON.parse(JSON.stringify(copy.toJSON())) as Boxes
    for(const box of copy.findOrphans(rootBox))delete boxes[UUID.toString(box.address.uuid)]
    let user=false
    for(const [id,item] of Object.entries(boxes)){
        const {name,fields}=item
        if(privateBoxes.has(name)||name==='MetaDataBox'&&!portableOrigin(String(fields[2]))||name==='UserInterfaceBox'&&user){
            delete boxes[id]
            continue
        }
        if(name==='RootBox'){
            delete fields[101]
            fields[3]=new Date().toISOString()
        }
        if(name==='UserInterfaceBox'){
            item.fields={1:fields[1]}
            user=true
        }
        if(name==='AudioUnitBox')delete fields[26]
        if(name==='AudioFileBox')fields[3]=safeFile(String(fields[3]))
        if(name==='SoundfontFileBox')fields[1]=safeFile(String(fields[1]))
    }
    for(const [id,{name,fields}] of Object.entries(boxes))
        if(name==='MetaDataBox'&&!boxes[String(fields[1])])delete boxes[id]
    return boxes
}

export async function exportTemplateProject(service:StudioService,project:Project):Promise<Blob>{
    const source=publicGraph(project)
    const paths=validateTemplateManifest({format,boxes:source})
    const {boxes,ids}=rekey(source)
    graphFrom(boxes)
    const manifest=new TextEncoder().encode(JSON.stringify({format,boxes}))
    budget(manifest.length,graphLimit)
    const zip=new JSZip()
    let size=0
    function add(name:string,data:Uint8Array){
        size+=data.length+2*name.length+76
        budget(size+22)
        zip.file(name,data,{createFolders:false})
    }
    add('template.json',manifest)
    for(const path of paths){
        const id=path.split('/')[1].split('.')[0],uuid=UUID.parse(id)
        const name=path.replace(id,ids.get(id)!)
        if(path.endsWith('.wav')){
            const audio=await service.sampleManager.getAudioData(uuid)
            budget(audio.numberOfFrames*audio.numberOfChannels*4+44+size)
            const wave=new Uint8Array(WavFile.encodeFloats(audio))
            checkWave(wave)
            add(name,wave)
        }else{
            const [file]=await SoundfontStorage.get().load(uuid)
            const sf=new Uint8Array(file)
            checkFont(sf)
            add(name,sf)
        }
    }
    const output=await zip.generateAsync({type:'blob',compression:'STORE',mimeType:'application/octet-stream'})
    budget(output.size)
    return output
}

export async function openTemplateProject(service:StudioService,bytes:Uint8Array,title:string,guard:()=>void){
    guard()
    const files=readTemplateZip(bytes,templateLimit,513)
    const data=files.get('template.json')
    check(data&&data.length<=graphLimit)
    const manifest=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
    const paths=validateTemplateManifest(manifest)
    check(paths.length+1===files.size)
    const {boxes,ids}=rekey(manifest.boxes)
    const skeleton=graphFrom(boxes)
    // Validate all entries before the first storage operation. Never decode a
    // caller-supplied ODB, install a plug-in or use an archive path as an OPFS path.
    const assets=paths.map(path=>{
        const data=files.get(path),id=ids.get(path.split('/')[1].split('.')[0])
        check(data&&id)
        const uuid=UUID.parse(id)
        if(path.endsWith('.wav')){
            const {frames,rate}=checkWave(data)
            const name=String(boxes[id].fields[3])
            return async()=>{
                const sample=await service.sampleService.importFile({uuid,name,bpm:0,arrayBuffer:data.slice().buffer,progressHandler:Progress.Empty})
                check(sample.uuid===id&&Math.abs(sample.duration-frames/rate)<2/rate)
                await service.sampleManager.getAudioData(uuid)
            }
        }
        checkFont(data)
        return async()=>{
            const sf=await service.soundfontService.importFile({uuid,arrayBuffer:data.slice().buffer})
            check(sf.uuid===id)
        }
    })
    for(const install of assets){guard();await install()}
    guard()
    const project=Project.fromSkeleton(service,skeleton)
    try{
        const profile=new ProjectProfile(UUID.generate(),project,ProjectMeta.init(''),Option.None)
        profile.updateMetaData('name',title)
        const end=projectExtent(project).end
        guard()
        service.engine.stop(true)
        service.projectProfileService.setValue(Option.wrap(profile))
        if(end>0)service.timeline.range.showUnitInterval(0,Math.ceil(end*1.05))
    }finally{
        if(!service.hasProfile||service.project!==project)project.terminate()
    }
}
