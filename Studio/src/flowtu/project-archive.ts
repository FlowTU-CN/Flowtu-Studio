import JSZip from 'jszip'
import {readFilmState,type FilmState,type FilmMemory,type EditorView} from './film-memory'
import type {TimeSettings} from './time-settings'
import {videoFromBlob} from './project-blocks'

type Workspace={notes:FilmMemory;view?:EditorView}

type VideoAsset = {id: string; file: File}
type VideoInfo = {fingerprint?:string;id: string; name: string; type: string; lastModified: number}
export type SavedProjectTitle = {name:string; modified:string}
type ProjectManifest = {title?:SavedProjectTitle; version: number; offset: number; timeSettings: Partial<TimeSettings>; videoName?: string; videoType?: string;
    workspace?:FilmState; activeVideoId?: string; videos?: VideoInfo[]}

export async function encodeProjectArchive(odb: ArrayBufferLike, offset: number, timeSettings: TimeSettings,
    assets: readonly VideoAsset[], activeId?: string, activeFile?: File, title?: SavedProjectTitle,
    originals?: ReadonlyMap<string,Blob>,workspace?:Workspace): Promise<Blob> {
    const zip = new JSZip()
    zip.file('project.odb', new Uint8Array(odb))
    if(originals)for(const [id,blob] of originals)zip.file('lyria/'+id,blob)
    for (const [path,blob] of projectAttachments(offset,timeSettings,assets,activeId,activeFile,title,workspace)) zip.file(path,blob)
    return zip.generateAsync({type: 'blob', compression: 'STORE'})
}

// Use the same selection and video ordering for portable archives and incremental manifests.
export function projectAttachments(offset:number, timeSettings:TimeSettings, assets:readonly VideoAsset[],
    activeId?:string,activeFile?:File,title?:SavedProjectTitle,workspace?:Workspace) {
    const videos = assets.slice()
    if (activeFile && !videos.some(item => item.id === activeId && item.file === activeFile)) {
        const match = videos.find(item => item.file === activeFile)
        activeId = match?.id ?? crypto.randomUUID()
        if (!match) videos.push({id: activeId, file: activeFile})
    }
    const meta: ProjectManifest = {version: 2, title, offset, timeSettings, activeVideoId: activeFile ? activeId : undefined,
        workspace:workspace?.notes.snapshot(videos.map(v=>v.id),workspace.view),
        videos: videos.map(({id,file}) => ({id, fingerprint:workspace?.notes.fingerprint(id),name: file.name, type: file.type, lastModified: file.lastModified}))}
    const files = new Map<string,Blob>([['flowtu.json',new Blob([JSON.stringify(meta)])]])
    for (const [index,{file}] of videos.entries()) files.set('media/video-' + index,file)
    return files
}
export async function decodeProjectArchive(file: Blob|Map<string,Blob>, native = false) {
    let workspace:FilmState|undefined
    const bindings:[string,string][]=[]
    let title:SavedProjectTitle|undefined
    let odb:ArrayBuffer, nextVideo: File | undefined, offset = 0
    let timeSettings: Partial<TimeSettings> = {display: 'time', fps: '25'}
    const videos = new Map<string,File>()
    const originals=new Map<string,Blob>()
    if(native&&file instanceof Blob)odb=await file.arrayBuffer()
    else {
        const zip=file instanceof Blob?await JSZip.loadAsync(await file.arrayBuffer()):undefined
        const local=file instanceof Map?file:undefined
        const asset=(path:string)=>local?.get(path)??zip?.file(path)?.async('blob')
        const metaText=await (local?.get('flowtu.json')?.text()??zip?.file('flowtu.json')?.async('string'))
        const project=local?.get('project.odb')?.arrayBuffer()??zip?.file('project.odb')?.async('arraybuffer')
        if(!project||!metaText)throw new Error('Choose a .flowtu, .flowtu.zip or .odb project.')
        const meta=JSON.parse(metaText) as ProjectManifest
        if (typeof meta.title?.name==='string' && meta.title.name && typeof meta.title.modified==='string' && Number.isFinite(Date.parse(meta.title.modified))) title=meta.title
        if (meta.version !== 1 && meta.version !== 2) throw new Error('Unsupported project version.')
        odb=await project
        for(const name of local?.keys()??Object.keys(zip!.files)){
            if(!/^lyria\/p1-[a-f0-9-]{36}$/.test(name))continue
            const blob=await asset(name)
            if(blob)originals.set(name.slice('lyria/'.length),blob)
        }
        if (Number.isFinite(meta.offset)) offset = meta.offset
        if (meta.timeSettings) timeSettings = {...timeSettings,...meta.timeSettings}
        if (meta.version === 1) {
            const clip = await asset('reference-video')
            if (clip) nextVideo = new File([clip], meta.videoName || 'Reference.mp4', {type: meta.videoType || 'video/mp4'})
        } else {
            workspace=readFilmState(meta.workspace)
            for (const [index,info] of (meta.videos ?? []).entries()) {
                const blob = await asset('media/video-' + index)
                if (!blob || !info.id || videos.has(info.id)) throw new Error('The project is missing a video asset.')
                if(typeof info.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(info.fingerprint))bindings.push([info.id,info.fingerprint])
                videos.set(info.id, videoFromBlob(blob, info.name, {type: info.type, lastModified: info.lastModified}))
            }
            if (meta.activeVideoId) {
                nextVideo = videos.get(meta.activeVideoId)
                if (!nextVideo) throw new Error('The active reference video is missing.')
            }
        }
    }
    return {odb, workspace,bindings,title, offset, timeSettings, videos, nextVideo, originals}
}
