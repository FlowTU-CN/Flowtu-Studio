import JSZip from 'jszip'
import {platformFetch,projectEndpoint} from './studio-transport.mjs'

export const blockBytes = 8 * 1024 * 1024
export type PartFile = {path:string, size:number, blocks:string[]}
export type BlockSnapshot = {files:PartFile[], size:number, blobs:Map<string,Blob>}
export type Manifest = Omit<BlockSnapshot,'blobs'>
export type ProgressReport = (confirmed:number,total:number)=>void

// Immutable Blob identity, not a file name or timestamp, pins the checksum to its actual content.
const identities = new WeakMap<Blob, string[]>()
export async function describeFiles(files:Map<string,Blob>):Promise<BlockSnapshot> {
    const blobs = new Map<string,Blob>(), index:PartFile[] = []
    let size = 158 // two ZIP end records plus the project.odb entry
    for (const [path,file] of files) {
        const cached = identities.get(file)
        const blocks:string[] = []
        for(let i=0; i<file.size; i+=blockBytes) {
            const part = file.slice(i,i+blockBytes)
            let digest = cached?.[blocks.length]
            if (!digest) {
                const hash = await crypto.subtle.digest('SHA-256',await part.arrayBuffer())
                digest = Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
            }
            blocks.push(digest)
            blobs.set(digest,part)
        }
        identities.set(file,blocks)
        index.push({path,size:file.size,blocks})
        size += 92 + 2*path.replace(/^odb\//,'').length + file.size
    }
    return {files:index,size,blobs}
}

// Reuse the exact ordered 8 MiB block digests already computed for incremental saves.
const videoKeys=new WeakMap<Blob,Promise<string>>()
export function videoFingerprint(file:Blob){
    let key=videoKeys.get(file)
    if(!key){
        key=describeFiles(new Map([['video',file]])).then(async snapshot=>{
            const contents=new TextEncoder().encode(snapshot.files[0].blocks.join(''))
            const digest=await crypto.subtle.digest('SHA-256',contents)
            return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
        })
        videoKeys.set(file,key)
        key.catch(()=>videoKeys.delete(file))
    }
    return key
}

// Only call for a File that wraps this exact local Blob, without any transformation.
export function videoFromBlob(blob:Blob,name:string,options:FilePropertyBag){
    const file=new File([blob],name,options)
    const hashes=identities.get(blob)
    if(hashes)identities.set(file,hashes)
    return file
}

// The engine still needs an ODB. Keep large reference videos as Blob slices, without
// assembling an outer ZIP and then loading it back into a contiguous ArrayBuffer.
export async function restoreSnapshot(snapshot:BlockSnapshot) {
    const inner=new JSZip(),outer=new Map<string,Blob>()
    for(const {path,blocks,size} of snapshot.files){
        const blob=new Blob(blocks.map(d=>{
            const part=snapshot.blobs.get(d)
            if(!part)throw Error('Project data unavailable.')
            return part
        }))
        if(blob.size!==size)throw Error('Incomplete project data.')
        if(path.startsWith('odb/'))inner.file(path.slice(4),blob)
        else {
            identities.set(blob,blocks)
            outer.set(path,blob)
        }
    }
    outer.set('project.odb',await inner.generateAsync({type:'blob',compression:'STORE'}))
    return outer
}

// Keep the original compressed archive path for projects outside the server's
// uncompressed export limits. Never trim resources to make a plan fit.
export function fitsPlan(snapshot:BlockSnapshot,name:string,maxIncrementalBytes?:number) {
    // Older servers advertised the block size only and rejected exports above 500 MiB.
    const limit=typeof maxIncrementalBytes==='number' && Number.isSafeInteger(maxIncrementalBytes)
        && maxIncrementalBytes>0 ? maxIncrementalBytes : 500*1024*1024
    if(snapshot.size>limit || snapshot.files.length>4096 || snapshot.files.some(f=>!f.size))return false
    return new Blob([JSON.stringify({requestId:'0'.repeat(36),name,files:snapshot.files})]).size<=2*1024*1024
}
export class SaveError extends Error {
    readonly status:number
    constructor(status:number,message:string){super(message);this.status=status}
}
type Remote = {id:string,revision:string,size:number}
type Receipt = {saveId:string} & (
    {state:'uploading',missing:string[],blockBytes:number} |
    {state:'committed',project:Remote}
)
export type Upload = {id:string,owner:string,name:string,revision?:string,requestId:string}
export function blockSync(entry:Upload,send=platformFetch) {
    const root=projectEndpoint+'/'+encodeURIComponent(entry.id)+'/saves'
    const session=root+'/'+encodeURIComponent(entry.requestId)
    const condition:Record<string,string>=entry.revision?{'If-Match':'"'+entry.revision+'"'}:{'If-None-Match':'*'}
    async function request(path:string,method:string,headers:Record<string,string>={},body?:Blob|string){
        if(!/^account:[0-9]+$/.test(entry.owner))throw Error('Missing project account.')
        const init={method,headers:{'X-Project-Account':entry.owner.slice(8),...headers},body}
        let r=await send(path,init)
        // The storage service serializes writes per account. Only a rejected
        // write may be replayed, using the same request ID and revision guard.
        for(let attempt=0;r.status===429 && method==='POST' && attempt<3;attempt++){
            const retry=r.headers.get('Retry-After')
            const delay=retry===null?500*2**attempt:Number(retry)*1000
            if(!Number.isFinite(delay)||delay<0||delay>5000)break
            await r.body?.cancel()
            await new Promise(resolve=>setTimeout(resolve,delay))
            r=await send(path,init)
        }
        if(!r.ok){
            const detail=await r.json().catch(()=>null)
            throw new SaveError(r.status,detail?.message || 'Cloud storage returned HTTP '+r.status)
        }
        return r
    }
    async function receipt(path:string,method:string,headers?:Record<string,string>,body?:string):Promise<Receipt>{
        const response=await request(path,method,headers,body)
        const result=await response.json()
        const data=result?.data as Receipt
        if(!result?.ok || data?.saveId!==entry.requestId ||
            !(data.state==='committed'&&data.project?.id===entry.id&&data.project.revision ||
              data.state==='uploading'&&Array.isArray(data.missing)&&data.blockBytes===blockBytes))
            throw Error('Invalid project save confirmation.')
        return data
    }
    const status=()=>receipt(session,'GET')
    async function save(snapshot:BlockSnapshot,report:ProgressReport,resume=false){
        const plan=JSON.stringify({requestId:entry.requestId,name:entry.name,files:snapshot.files})
        const ready=resume?await status():await receipt(root,'POST',{...condition,'Content-Type':'application/json'},plan)
        if(ready.state==='committed')return ready.project
        const parts=[...new Set(ready.missing)].map(hash=>{
            const part=snapshot.blobs.get(hash)
            if(!part||!/^[a-f0-9]{64}$/.test(hash))throw Error('Unknown project block.')
            return {hash,part}
        })
        const total=parts.reduce((n,item)=>n+item.part.size,0)
        let done=0
        report(done,total)
        for(const {hash,part} of parts){
            const response=await request(session+'/blocks/'+hash,'POST',{'Content-Type':'application/octet-stream'},part)
            if(response.status!==204)throw Error('Project block not confirmed.')
            done+=part.size
            report(done,total)
        }
        let result:Receipt
        try {result=await receipt(session+'/commit','POST',condition)}
        catch(error){
            if(error instanceof SaveError&&error.status<500)throw error
            const state=await status().catch(()=>undefined)
            if(state?.state!=='committed')throw error
            result=state
        }
        if(result.state!=='committed')throw Error('The cloud did not confirm this save.')
        return result.project
    }
    return {save,status,cancel:()=>request(session,'DELETE')}
}
