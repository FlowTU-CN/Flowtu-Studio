import {musicEndpoint, platformFetch} from './studio-transport.mjs'
import {studioFetch, studioRoutes, readStudioJson} from './studio-api.ts'
import type {Project} from '@opendaw/studio-core'

export const projectVersion=(id:unknown):id is string=>typeof id==='string'&&/^p1-[a-f0-9-]{36}$/.test(id)
export const projects=new WeakMap<Project,Map<string,Blob>>()
export function installLyriaAssets(project:Project,assets:Map<string,Blob>){
    projects.set(project,assets)
}
// Wrap only first-party, signed Lyria calls. Neither mix metadata nor a
// model-generated prompt can supply a path to a different asset store.
export function projectMusicFetch(project:Project,parent?:string):typeof fetch{
    return async (url,init)=>{
        if(typeof url!=='string'||!url.startsWith(musicEndpoint)||!/^[a-z-]+$/.test(url.slice(musicEndpoint.length))||typeof init?.body!=='string')
            throw Error('无法解析音乐参数。')
        const headers=new Headers(init.headers)
        headers.set('Accept','application/vnd.flowtu.lyria')
        headers.set('X-Flowtu-Song-Info','1')
        let body:BodyInit=init.body
        if(projectVersion(parent)){
            const asset=projects.get(project)?.get(parent)
            if(!asset)throw Error('工程缺少签名原版，请打开包含原版的工程文件。')
            // Establish the same-site session before the single billable POST.
            const boot=await studioFetch(studioRoutes.models,{signal:init.signal})
            if(!boot.ok)return boot
            await readStudioJson(boot)
            const json=new TextEncoder().encode(body),length=new DataView(new ArrayBuffer(4))
            length.setUint32(0,json.length)
            headers.set('Content-Type','application/x-flowtu-lyria')
            body=new Blob([length,json,asset])
        }
        const result=await platformFetch(url,{...init,headers,body,redirect:'error'})
        const version=result.headers.get('X-Flowtu-Version')
        if(!result.ok||!projectVersion(version)&&!result.headers.get('content-type')?.startsWith('multipart/form-data'))return result
        const form=await result.formData(),audio=form.get('audio'),asset=form.get('asset')
        if(!(audio instanceof Blob))throw Error('收到空音频，无法试听。')
        if(projectVersion(version)){
            if(!(asset instanceof Blob)||!asset.size)throw Error('工程缺少签名原版，请打开包含原版的工程文件。')
            const all=projects.get(project)??new Map<string,Blob>()
            all.set(version,asset)
            projects.set(project,all)
        }
        const headersOut=new Headers({'content-type':audio.type})
        if(version)headersOut.set('X-Flowtu-Version',version)
        return Object.assign(new Response(audio,{headers:headersOut}),{songText:form.get('songInfo')})
    }
}
