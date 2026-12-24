import {UUID} from '@opendaw/lib-std'
import {AudioFileBox,SoundfontFileBox,WclapDeviceBox,WclapInstrumentBox} from '@opendaw/studio-boxes'
import {type ProjectProfile,SampleStorage,SoundfontStorage,Workers,WclapStorage} from '@opendaw/studio-core'
import {retainedResources} from './retained-preset-resources'
import {describeFiles} from './project-blocks'

// Capture the OPFS bytes once per loaded resource. A new profile, invalidated loader
// or replaced sample gets a fresh cache even if its file name was reused.
type Resource = {state:object; files:Map<string,Blob>}
const resources=new WeakMap<ProjectProfile,Map<string,Resource>>()

export async function projectResources(profile:ProjectProfile, files:Map<string,Blob>){
    const {project,uuid,meta,cover}=profile
    const previous=resources.get(profile), next=new Map<string,Resource>()
    files.set('odb/version',new Blob(['1']))
    files.set('odb/uuid',new Blob([new Uint8Array(uuid)]))
    files.set('odb/project.od',new Blob([new Uint8Array(project.toArrayBuffer()).slice()]))
    files.set('odb/meta.json',new Blob([JSON.stringify(meta,null,2)]))
    cover.ifSome(buffer=>files.set('odb/image.bin',new Blob([buffer])))
    // Pin dependencies before the first await so edits cannot change the snapshot mid-save.
    const tasks=new Map<string,()=>Promise<Resource>>()
    for(const box of [...project.boxGraph.boxes(),...retainedResources(profile)]){
        if(box instanceof WclapDeviceBox || box instanceof WclapInstrumentBox){
            const url=box.url.getValue()
            if(!WclapStorage.isLocal(url))continue
            const path='odb/wclap/'+WclapStorage.idOf(url)+'/bundle.tar.gz'
            tasks.set(path,async()=>previous?.get(path)??{
                state:profile,files:new Map([[path,new Blob([await WclapStorage.load(url)])]])
            })
        }
        if(!(box instanceof AudioFileBox||box instanceof SoundfontFileBox))continue
        const audio=box instanceof AudioFileBox, key=box.address.uuid
        const id=UUID.toString(key)
        const loader=audio?project.sampleManager.getOrCreate(key):project.soundfontManager.getOrCreate(key)
        const prefix=(audio?'samples/':'soundfonts/')+id+'/'
        const dir=(audio?SampleStorage.Folder:SoundfontStorage.Folder)+'/'+id+'/'
        tasks.set(prefix,async()=>{
            if(loader.state.type==='error')throw Error(loader.state.reason)
            if(loader.state.type!=='loaded')await new Promise<void>((resolve,reject)=>{
                const sub=loader.subscribe(state=>{
                    if(state.type!=='loaded'&&state.type!=='error')return
                    sub.terminate()
                    if(state.type==='error')reject(Error(state.reason))
                    else resolve()
                })
            })
            const state=loader.state, cached=previous?.get(prefix)
            if(cached?.state===state)return cached
            const data=new Map<string,Blob>()
            for(const name of audio?['audio.wav','peaks.bin','meta.json']:['soundfont.sf2','meta.json']){
                const bytes=await Workers.Opfs.read(dir+name)
                data.set('odb/'+prefix+name,new Blob([new Uint8Array(bytes)]))
            }
            return {state,files:data}
        })
    }
    for(const [key,task] of tasks){
        const asset=await task()
        next.set(key,asset)
        for(const [path,blob] of asset.files)files.set(path,blob)
    }
    const snapshot=await describeFiles(files)
    resources.set(profile,next)
    return snapshot
}
