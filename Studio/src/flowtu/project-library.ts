import {blockSync,restoreSnapshot,SaveError,type Manifest,type BlockSnapshot,type ProgressReport} from './project-blocks'
import {projectEndpoint, platformFetch} from './studio-transport.mjs'
export type CloudProject = {id: string; name: string; revision: string; updatedAt: string; size: number}
export type ProjectEntry = Omit<CloudProject, 'revision'> & {
    owner: string; version: string; revision?: string; pending: boolean; deviceOnly?:true; source?:ProjectEntry; autosaved?: true; requestId?:string
}
export type CloudLibrary = {accountId: string; projects: CloudProject[]; capabilities?: {incrementalSaveV1?:boolean; blockBytes?:number; maxIncrementalBytes?:number}}
export type LibraryStatus = {kind: 'online'; library: CloudLibrary} | {kind: 'guest' | 'offline'}

type LocalRecord = {entry: ProjectEntry; blob: Blob|Map<string,Blob>}
const dbName = 'flowtu.project-library.v1'
const entries = 'projects', contents = 'archives'
export const guestOwner = 'device'
export const accountOwner = (id: string) => 'account:' + id
export class ProjectConflict extends Error {
    constructor() {super('A newer project revision exists.')}
}
const conflict = () => new ProjectConflict()
let database: Promise<IDBDatabase> | undefined
function db(): Promise<IDBDatabase> {
    if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, 1)
        request.onupgradeneeded = () => {
            const store = request.result.createObjectStore(entries, {keyPath: ['owner', 'id']})
            store.createIndex('owner', 'owner')
            request.result.createObjectStore(contents)
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
            const result = request.result
            result.onversionchange = () => {result.close(); database = undefined}
            resolve(result)
        }
    }).catch(error => {database = undefined; throw error})
    return database
}
function read<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}
export async function listDeviceProjects(owner: string): Promise<ProjectEntry[]> {
    const tx = (await db()).transaction(entries)
    return read(tx.objectStore(entries).index('owner').getAll(owner))
}
// Three-element keys are scoped by account and local project. Existing two-element
// Blob records remain readable without upgrading or blocking an open database.
type Contents = Blob | BlockSnapshot
function parts(owner:string,id:string){
    return IDBKeyRange.bound([owner,id,''],[owner,id,'~'])
}
async function readSnapshot(owner:string,id:string) {
    const tx=(await db()).transaction([entries,contents])
    const key=[owner,id], store=tx.objectStore(contents)
    const [entry,record,chunks]=await Promise.all([
        read<ProjectEntry>(tx.objectStore(entries).get(key)),
        read<Blob|Manifest>(store.get(key)),
        read<{hash:string,blob:Blob}[]>(store.getAll(parts(owner,id)))
    ])
    if(!entry||!record)throw Error('This project is no longer available on this device.')
    const blob=record instanceof Blob?record:{...record,blobs:new Map(chunks.map(c=>[c.hash,c.blob]))}
    return {entry,blob}
}
export async function readDeviceProject(owner:string,id:string):Promise<LocalRecord>{
    const {entry,blob}=await readSnapshot(owner,id)
    return {entry,blob:blob instanceof Blob?blob:await restoreSnapshot(blob)}
}
function replaceContents(store:IDBObjectStore,key:string[],data:Contents){
    const keys=store.getAllKeys(parts(key[0],key[1]))
    keys.onsuccess=()=>{
        const keep=data instanceof Blob?new Map<string,Blob>():new Map(data.blobs)
        for(const k of keys.result){
            if(!keep.delete((k as string[])[2]))store.delete(k)
        }
        for(const [hash,blob] of keep)store.put({hash,blob},[...key,hash])
        store.put(data instanceof Blob?data:{files:data.files,size:data.size},key)
    }
}
// Both metadata and media commit together. A stale editor cannot replace a newer tab's save.
async function write(entry: ProjectEntry, version: string | undefined, blob?: Contents): Promise<void> {
    const tx = (await db()).transaction(blob ? [entries, contents] : entries, 'readwrite')
    return new Promise((resolve, reject) => {
        let reason: Error | undefined
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(reason ?? tx.error ?? new Error('Project storage unavailable.'))
        const store = tx.objectStore(entries), key = [entry.owner, entry.id]
        const request = store.get(key)
        request.onsuccess = () => {
            const current = request.result as ProjectEntry | undefined
            if (current?.version !== version) {reason = conflict(); tx.abort(); return}
            store.put(entry)
            if (blob) replaceContents(tx.objectStore(contents),key,blob)
        }
    })
}
type SaveOptions={autosaved:true;source?:ProjectEntry}|{destination:'device'|'cloud'}
export async function saveDeviceProject(owner:string,name:string,blob:Contents,base:ProjectEntry|undefined,options:SaveOptions):Promise<ProjectEntry>{
    const autosaved='autosaved' in options
    const source=autosaved?options.source:undefined
    const upload=!autosaved&&options.destination==='cloud'
    const deviceOnly=!autosaved&&options.destination==='device'
    // A background write can only replace its own recovery draft, never a manual checkpoint.
    if (base && (base.owner !== owner || (autosaved && !base.autosaved))) throw conflict()
    if(source&&(source.owner!==owner||source.autosaved||!autosaved))throw conflict()
    const entry = {owner, id: base?.id ?? crypto.randomUUID(), name, size: blob.size, updatedAt: new Date().toISOString(),
        version: crypto.randomUUID(), revision: base?.revision, pending: true,
        ...(upload && !(blob instanceof Blob)?{requestId:crypto.randomUUID()}:{}),
        ...(deviceOnly ? {deviceOnly:true as const}:{}),
        ...(autosaved ? {autosaved:true as const,source} : {})}
    await write(entry, base?.version, blob)
    return entry
}
// A successful manual save supersedes this exact draft. Keep concurrent edits by another tab.
export async function retireDraft(draft: ProjectEntry) {
    if (!draft.autosaved) return
    const tx = (await db()).transaction([entries, contents], 'readwrite')
    return new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
        const store = tx.objectStore(entries), key = [draft.owner, draft.id]
        const request = store.get(key)
        request.onsuccess = () => {
            const current = request.result as ProjectEntry | undefined
            if (!current?.autosaved || current.version !== draft.version) return
            store.delete(key)
            tx.objectStore(contents).delete(key)
            tx.objectStore(contents).delete(parts(draft.owner,draft.id))
        }
    })
}
export async function cacheCloudProject(owner: string, remote: CloudProject, blob: Blob, previous?: ProjectEntry): Promise<ProjectEntry> {
    const entry = {...remote, owner, pending: false, version: crypto.randomUUID()}
    await write(entry, previous?.version, blob)
    return entry
}
export async function cloudLibrary(): Promise<LibraryStatus> {
    try {
        const response = await platformFetch(projectEndpoint, {credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(12000)})
        if (response.status === 401) return {kind: 'guest'}
        if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
            const library = await response.json() as CloudLibrary
            if (typeof library.accountId === 'string' && library.accountId && Array.isArray(library.projects)) return {kind: 'online', library}
        }
    } catch { /* The device library is independent of the network. */ }
    return {kind: 'offline'}
}
const projectUrl = (id: string) => projectEndpoint + '/' + encodeURIComponent(id)
async function requireSuccess(response: Response) {
    if (response.ok) return
    if (response.status === 412) throw conflict()
    if (response.status === 409) {
        const detail = await response.json().catch(() => ({}))
        throw new Error(detail.error || 'The cloud project could not be committed.')
    }
    if (response.status === 401) throw new Error('Sign in again to sync this project.')
    throw new Error('Cloud storage returned HTTP ' + response.status + '.')
}
export async function readCloudProject(owner: string, remote: CloudProject) {
    const response = await platformFetch(projectUrl(remote.id), {credentials: 'same-origin', cache: 'no-store', headers: {'X-Project-Account': owner.slice('account:'.length), 'If-Match': '"' + remote.revision + '"'}})
    await requireSuccess(response)
    const revision = response.headers.get('ETag')?.replace(/^"|"$/g, '')
    if (revision !== remote.revision) throw conflict()
    const blob = await response.blob()
    if (blob.size !== remote.size) throw new Error('The cloud download was incomplete. Open the project again.')
    return blob
}
// Resolve an interrupted publish before creating a new version. Never change the
// original precondition, even when the list shows a more recent revision.
export async function resumeSync(entry:ProjectEntry,report:ProgressReport){
    const record=await readSnapshot(entry.owner,entry.id)
    if(record.entry.version!==entry.version || record.blob instanceof Blob)throw conflict()
    return syncProject(entry,record.blob,report,true)
}
export async function syncProject(entry: ProjectEntry, blob: Contents,report:ProgressReport,resume=false): Promise<ProjectEntry> {
    if(!(blob instanceof Blob)){
        if(!entry.requestId)throw Error('Missing upload session.')
        const sync=blockSync({...entry,requestId:entry.requestId})
        try{
            const remote=await sync.save(blob,report,resume)
            const saved={...entry,requestId:undefined,revision:remote.revision,pending:false}
            await write(saved,entry.version)
            return saved
        }catch(e){
            if(e instanceof SaveError && e.status===412){
                await sync.cancel().catch(()=>{})
                throw conflict()
            }
            throw e
        }
    }
    const headers: Record<string,string> = {'X-Project-Name': encodeURIComponent(entry.name), 'Content-Type': 'application/octet-stream'}
    if (entry.revision) headers['If-Match'] = '"' + entry.revision + '"'
    else headers['If-None-Match'] = '*'
    // The server checks the authenticated account again at publication time.
    headers['X-Project-Account'] = entry.owner.slice('account:'.length)
    const url = projectUrl(entry.id)
    let body: Blob | undefined = blob
    if (blob.size > 16 * 1024 * 1024) {
        const upload = crypto.randomUUID(), partSize = 12 * 1024 * 1024, count = Math.ceil(blob.size / partSize)
        for (let i = 0; i < count; i++) {
            const response = await platformFetch(url + '/uploads/' + upload + '/' + i, {
                method: 'PUT', credentials: 'same-origin', headers: {'X-Project-Account': headers['X-Project-Account']},
                body: blob.slice(i * partSize, (i + 1) * partSize)
            })
            await requireSuccess(response)
        }
        Object.assign(headers, {'X-Project-Upload': upload, 'X-Project-Parts': String(count), 'X-Project-Size': String(blob.size)})
        body = undefined
    }
    const response = await platformFetch(url, {method: 'PUT', credentials: 'same-origin', headers, body})
    await requireSuccess(response)
    const remote = await response.json() as CloudProject
    if (remote.id !== entry.id || !remote.revision) throw new Error('The cloud did not confirm this save.')
    const saved = {...entry, revision: remote.revision, pending: false}
    await write(saved, entry.version)
    return saved
}
