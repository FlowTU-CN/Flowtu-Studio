import {TempoRange} from '../tempo-range.js'
import {studioFetch, templatePath, validTemplateId, StudioSessionError} from './studio-api.ts'
import {AudioContentFactory} from '@opendaw/studio-core'
import {InstrumentFactories,MetaData,type Sample} from '@opendaw/studio-adapters'
import {AudioFileBox} from '@opendaw/studio-boxes'
import {Progress,UUID} from '@opendaw/lib-std'
import type {StudioService} from '../service/StudioService'
import {keyName,seedSongTempo,songKeyId} from './StudioConductor'
import {assignStudioTint} from './StudioPalette'
import {liteTracks} from './lite-track-edit'
import {caption} from './workbench-copy'
import {checkWave,readTemplateZip} from './template-zip'

const maxZip=240*1024*1024,rate=48000,maxSeconds=61
const invalid='模板数据无效或超出限制。'
const unavailable='模板未授权使用，或已下架。'
const occupied='请在新的空白窗口使用模板，当前工程保持不变。'
const failed='模板载入失败，请从社区重试。'
const utf8=new TextDecoder('utf-8',{fatal:true})
function check(valid:unknown,reason=invalid):asserts valid {
    if(!valid)throw Error(reason)
}

// Both advertised size and actual bytes are bounded, including chunked responses.
async function download(path:string,limit:number,type:string,signal:AbortSignal){
    const r=await studioFetch(path,{signal})
    if([403,404,410].includes(r.status))throw Error(unavailable)
    check(r.status===200&&r.body,failed)
    check(r.headers.get('content-type')?.split(';')[0]===type&&Number(r.headers.get('content-length'))<=limit)
    let received=0
    const bounded=r.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
        transform(chunk,sink){
            received+=chunk.byteLength
            check(received<=limit)
            sink.enqueue(chunk)
        }
    }))
    return new Uint8Array(await new Response(bounded).arrayBuffer())
}

export function templateWaves(bytes:Uint8Array,seconds:number){
    const tracks:{name:string,data:Uint8Array,frames:number}[]=[]
    for(const [name,data] of readTemplateZip(bytes,maxZip,64)){
        const index=tracks.length+1
        const match=/^(\d\d) - ([^/\\:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]{1,120})\.wav$/.exec(name)
        check(match&&Number(match[1])===index&&match[2].trim())
        const {frames}=checkWave(data,seconds)
        check(!tracks.length||tracks[0].frames===frames)
        tracks.push({name:match[2].trim(),data,frames})
    }
    return tracks
}

function targetGuard(service:StudioService,valid:()=>boolean){
    check(valid()&&service.hasProfile,occupied)
    const project=service.project,profile=service.profile
    const guard=()=>check(valid()&&service.hasProfile&&service.profile===profile&&service.project===project&&
        !liteTracks(project).length&&!project.editing.hasUnsavedChanges(),occupied)
    guard()
    return {project,profile,guard}
}
function fail(error:unknown,tell:(text:string)=>void){
    if(error instanceof StudioSessionError){tell(caption(error.message));return}
    const reason=error instanceof Error?error.message:''
    const known=[occupied,invalid,unavailable,'工程包含不支持的设备、私密数据或无效参数。']
    tell(caption(known.includes(reason)?reason:failed))
}

// Both the author's native archives and public downloads use .flowtu. Inspect
// only the first ZIP entry name here. Template data never goes to ProjectBundle.
export async function isCommunityTemplate(file:Blob){
    const header=new Uint8Array(await file.slice(0,48).arrayBuffer())
    if(header.length<43||new DataView(header.buffer).getUint32(0,true)!==0x04034b50)return false
    return /^(?:template\.json|samples\/|soundfonts\/)/.test(String.fromCharCode(...header.subarray(30)))
}
export async function importDownloadedTemplate(service:StudioService,file:File,valid:()=>boolean,tell:(text:string)=>void){
    try{
        const {guard}=targetGuard(service,valid)
        const {openTemplateProject,templateLimit}=await import('./TemplateProject')
        guard()
        check(file.size<=templateLimit)
        tell(caption('正在载入社区模板…'))
        const title=file.name.replace(/\.(?:flowtu|zip)$/i,'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,100)
        const bytes=new Uint8Array(await file.arrayBuffer())
        await openTemplateProject(service,bytes,title||'FlowTU',guard)
        tell(caption('已打开独立的工程副本。'))
    }catch(error){fail(error,tell)}
}

export async function importCommunityTemplate(service:StudioService,id:string,valid:()=>boolean,tell:(text:string)=>void){
    try{
        check(validTemplateId(id),unavailable)
        const {project,profile,guard}=targetGuard(service,valid)
        const path=templatePath(id),signal=AbortSignal.timeout(120000)
        tell(caption('正在载入社区模板…'))
        const meta=JSON.parse(utf8.decode(await download(path,16384,'application/json',signal)))
        check(meta?.id===id&&(meta.access==='remix'||meta.access==='project'),unavailable)
        const {title,bpm,key,seconds,onset=0,meter=[4,4]}=meta
        check(Number.isFinite(onset)&&onset>=0&&onset<=seconds&&Array.isArray(meter)&&meter.length===2&&
            Number.isInteger(meter[0])&&meter[0]>=1&&meter[0]<=32&&[1,2,4,8,16,32].includes(meter[1]))
        check(typeof title==='string'&&title.trim()&&title.length<=100&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(title)&&
            Number.isFinite(bpm)&&bpm>=30&&bpm<=TempoRange.max&&Number.isFinite(seconds)&&seconds>0&&seconds<=maxSeconds&&
            (key===''||keyName(key)))
        guard()
        if(meta.access==='project'){
            const {openTemplateProject,templateLimit}=await import('./TemplateProject')
            guard()
            const data=await download(templatePath(id,'project.flowtu'),templateLimit,'application/octet-stream',signal)
            guard()
            await openTemplateProject(service,data,title.trim(),guard)
            tell(caption('已打开独立的工程副本。'))
            return
        }
        const tracks=templateWaves(await download(templatePath(id,'remix.zip'),maxZip,'application/zip',signal),seconds)
        const layers:{name:string,sample:Sample}[]=[]
        for(const {name,data,frames} of tracks){
            guard()
            // Allocate fresh sample IDs, even for identical silence. The sample
            // library also stores names, which can belong to another project.
            const sample=await service.sampleService.importFile({uuid:UUID.generate(),name,bpm:0,
                arrayBuffer:data.slice().buffer,progressHandler:Progress.Empty})
            check(sample.duration>0&&Math.abs(sample.duration-frames/rate)<2/rate)
            await service.sampleManager.getAudioData(UUID.parse(sample.uuid))
            layers.push({name,sample})
            tell(caption('正在载入模板分轨…')+' '+layers.length+'/'+tracks.length)
        }
        // Like Night Ferry, stage all samples before touching the blank graph.
        // Stems already contain fader moves and effects. Use unity gain and no stretch.
        guard()
        project.editing.mark()
        let length:number
        try{
            project.editing.modify(()=>seedSongTempo(project,bpm,onset,meter[0],meter[1]),false)
            length=Math.ceil(project.tempoMap.secondsToPPQN(tracks[0].frames/rate))
            project.editing.modify(()=>{
                if(key)MetaData.store(project.rootBox,keyName(key),songKeyId)
                for(const {name,sample} of layers){
                    const unit=project.api.createInstrument(InstrumentFactories.Tape,{name})
                    unit.audioUnitBox.volume.setValue(0)
                    assignStudioTint(project,unit.audioUnitBox)
                    const uuid=UUID.parse(sample.uuid)
                    const audioFileBox=AudioFileBox.create(project.boxGraph,uuid,b=>{
                        b.fileName.setValue(name)
                        b.endInSeconds.setValue(sample.duration)
                    })
                    project.keepSampleInStorage(uuid)
                    AudioContentFactory.createNotStretchedRegion({boxGraph:project.boxGraph,targetTrack:unit.trackBox,
                        sample,audioFileBox,name,position:0})
                }
                project.timelineBox.durationInPulses.setValue(length)
            },true)
        }catch(error){project.editing.revertPending();throw error}
        profile.updateMetaData('name',title.trim())
        service.timeline.range.showUnitInterval(0,Math.ceil(length*1.05))
        tell(caption('已将模板分轨载入新工程。'))
    }catch(error){fail(error,tell)}
}
