import {FilmMemory,type EditorView,type FilmState} from './flowtu/film-memory'
import {studioResume} from './flowtu/studio-resume'
import {hasPendingRoomLink} from './flowtu/room-link'
import type {openDeckTransfer} from './flowtu/FlowDeckTransfer'
import {createProjectAutosave, type AutosaveState} from './flowtu/ProjectAutosave'
import {portalTarget,returnToPortal} from './flowtu/portal-navigation'
import {Files} from '@opendaw/lib-dom'
import {chooseFileDestination, saveCancelled, saveNativeFile} from './flowtu/file-destination'
import {seekTimeline, timelinePosition} from './flowtu/timeline-seek'
import {displayTrack} from "./flowtu/playback-lanes"
// Flowtu integration for openDAW 0.3.2. Licensed AGPL-3.0-or-later.
import {tr,watchStudioLanguage} from './flowtu/studio-language'
import {caption} from './flowtu/workbench-copy'
import {installStudioSettings} from './flowtu/StudioSettings'
import {installVideoWindow} from './flowtu/VideoWindow'
import {importMedia, mediaKind, importTargets, type MediaDestination} from './flowtu/media-import'
import {chooseMediaDestination} from './flowtu/MediaImportDialog'
import {collabRevision} from './flowtu/CollabProject'
import {takeRegion} from './flowtu/scoring-model'
import {chooseVideoImportOptions} from './flowtu/VideoImportDialog'
import {importVideoOriginalAudio} from './flowtu/VideoImport'
import {referenceVideoSeekTime} from './flowtu/VideoImportTiming'
import {installSimpleStudio} from './flowtu/SimpleStudio'
import {nightVersion} from './flowtu/NightFerryDemo'
import {inspectVideoSource,type VideoSourceInfo} from './flowtu/video-source'
import {addFilmSheet, rememberFilmSource, adoptFilmSheet, currentFilm, newFilmSheet, readFilmBook, watchFilmBook} from './flowtu/film-sheets'
import {backgroundReportRevision} from './flowtu/lite-model'
import {timeSettings, setTimeSettings} from './flowtu/time-settings'
import {getFrameRate} from './flowtu/time-format'
import {StudioService} from './service/StudioService'
import {Project, ProjectBundle, ProjectMeta, ProjectProfile} from '@opendaw/studio-core'
import {encodeStudioBundle} from './flowtu/retained-preset-resources'
import {Option, Progress, UUID} from '@opendaw/lib-std'
import {PPQN} from '@opendaw/lib-dsp'
import {AnimationFrame, Browser} from '@opendaw/lib-dom'
import {Surface} from './ui/surface/Surface'
import {chooseSavedProject, chooseProjectLocation, type SaveLocation, chooseConflictCopy, choosePortalReturn, rememberOpenedProject, type LibraryChoice} from './flowtu/ProjectLibraryDialog'
import {projectResources} from './flowtu/project-resources'
import {blockBytes, fitsPlan, type BlockSnapshot, SaveError} from './flowtu/project-blocks'
import {projectAttachments,decodeProjectArchive, encodeProjectArchive, type SavedProjectTitle} from './flowtu/project-archive'
import {installLyriaAssets} from './flowtu/lyria-portable'
import {restoreCalibrationLinks} from './flowtu/LyriaCalibration'
import {collectLyriaAssets} from './flowtu/lyria-project'
import {cloudLibrary, accountOwner, guestOwner, readDeviceProject, saveDeviceProject, retireDraft, readCloudProject,
    cacheCloudProject, syncProject, resumeSync, ProjectConflict, type ProjectEntry} from './flowtu/project-library'

import {setWorkAreaPictureEnd} from "./flowtu/work-area"

import {installTrackpadZoom} from './flowtu/TrackpadZoom'

// StudioNavigation can normalize /create before installFlowtu runs.
const launchSearch=new URLSearchParams(location.search)

/** Standalone Studio owns the engine, file lifecycle and video transport. */
export function installFlowtu(service: StudioService) {
    Object.assign(Files, {save:saveNativeFile})
    const status=document.createElement('output')
    const video=document.createElement('video')
    video.muted=true;video.playsInline=true;video.preload='auto'
    const settings=document.createElement('div')
    const disposeSettings=installStudioSettings(settings)
    const gestures=installTrackpadZoom(service)
    let videoFile: File | undefined, videoUrl = '', offset = 0
    type FileTask='project'|'save'|'export'
    let busy:{kind:FileTask,done:Promise<void>}|undefined
    let returning=false
    let deck:Awaited<ReturnType<typeof openDeckTransfer>>|undefined
    let videoSource: VideoSourceInfo | undefined
    let videoRevision = 0, cancelVideoLoad: (() => void) | undefined
    let pendingPlay: HTMLVideoElement | undefined
    const tell = (message: string) => {status.textContent = message; status.title = message}
    let notes=new FilmMemory()
    let resume:Awaited<ReturnType<typeof studioResume>>|undefined
    let initialView:EditorView|undefined
    let noteTimer=0
    let workbench:ReturnType<typeof installSimpleStudio>|undefined
    const togglePlayback=()=>workbench?.togglePlayback()
    const videoWindow = installVideoWindow({
        video,tell,restore:()=>{},
        attachTransport(doc,target,fullscreen,dock) {
            const bar=doc.createElement('footer')
            bar.style.cssText='display:flex;align-items:center;justify-content:center;gap:5px;background:#171717;padding:8px;flex-wrap:wrap'
            target.append(bar)
            const actions:[string,()=>void][]=[
                ['Return to start',()=>{if(service.hasProfile)seekTimeline(service.project,0)}],
                ['Play or pause',togglePlayback],['Full screen',fullscreen],['Dock video',dock]
            ]
            const buttons=actions.map(([,fn])=>{
                const button=doc.createElement('button')
                button.onclick=fn
                button.style.cssText='cursor:pointer;color:#e7e7e7;font:500 12px system-ui;background:#2b2b2b;border:0;box-shadow:inset 0 0 0 1px #ffffff10;border-radius:8px;padding:7px 10px'
                bar.append(button)
                return button
            })
            buttons.at(-1)!.style.color='#ffc685'
            const label=()=>buttons.forEach((b,i)=>b.textContent=caption(actions[i][0]))
            label()
            const unsubscribe=watchStudioLanguage(label)
            return {dispose:()=>{unsubscribe();target.replaceChildren()}}
        },
        setFrameWindow: popup => {
            let visible: Window | undefined
            Surface.forEach(surface => {
                if (!visible && !surface.owner.closed && !surface.owner.document.hidden) visible = surface.owner
            })
            if (visible || !popup) {AnimationFrame.start(visible ?? window); return}
            // SDK compares successive RAF times across windows. A new popup's raw
            // timestamps start at zero; express them on the Studio's time origin.
            const driver: Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'> = {
                requestAnimationFrame: callback => popup.requestAnimationFrame(() => callback(performance.now())),
                cancelAnimationFrame: id => popup.cancelAnimationFrame(id)
            }
            AnimationFrame.start(driver as Window)
        },
        onChange:open=>workbench?.videoChanged(open),
        togglePlayback,
        macOS: Browser.isMacOS(),
        returnToStart: () => {if (service.hasProfile) seekTimeline(service.project, 0)},
        stopPlayback: () => {if (service.hasProfile) service.engine.stop()}
    })
    const openVideoWindow = () => {
        if (!videoFile || video.readyState < 1) {tell('Import a reference video first.'); return}
        if (videoWindow.open()) tell('Video opened in a separate window · Drag it to your other display.')
    }
    const run = (action: () => Promise<void>, flush = false, kind:FileTask='project') => {
        if (busy) return Promise.resolve()
        if (flush) autosave.poll(true)
        const done=Promise.resolve().then(async()=>{
            if (autosave.active) {
                if(kind==='save')tell(tr('Finishing device draft…'))
                await autosave.active
            }
            await action()
        }).catch(error=>{console.error(error); tell(`Unable to complete: ${error instanceof Error ? error.message : String(error)}`)})
            .finally(()=>{busy=undefined})
        busy={kind,done}
        return done
    }
    const chooseFiles = (accept: string, multiple: boolean, submit: (files: File[]) => void) => {
        const input = document.createElement('input')
        input.type = 'file'; input.accept = accept; input.multiple = multiple; input.hidden = true
        input.onchange = () => {const files = Array.from(input.files ?? []); input.remove(); if (files.length) submit(files)}
        input.oncancel = () => input.remove()
        document.body.append(input); input.click()
    }
    const choose = (accept: string, action: (file: File) => Promise<void>) =>
        chooseFiles(accept,false,files => {void run(() => action(files[0]))})
    const setVideo = async (file?: File, knownSource?:VideoSourceInfo, matchTimeline=false) => {
        const revision = ++videoRevision
        if (service.hasProfile) setWorkAreaPictureEnd(service.project, 0)
        cancelVideoLoad?.(); cancelVideoLoad = undefined
        video.onloadedmetadata = null; video.onerror = null
        video.pause(); video.removeAttribute('src'); video.load()
        if (videoUrl) URL.revokeObjectURL(videoUrl)
        videoUrl='';videoFile=file;videoSource=undefined
        if(!file){videoWindow.dock();return}
        videoUrl = URL.createObjectURL(file)
        try {
            await new Promise<void>((resolve, reject) => {
                cancelVideoLoad = () => reject(new Error('Video import cancelled: the project or reference changed.'))
                video.onloadedmetadata = () => resolve()
                video.onerror = () => reject(new Error('Video format not supported. Use H.264 MP4 or WebM.'))
                video.src = videoUrl
                if (videoWindow.picture) videoWindow.picture.src = videoUrl
            })
            if (revision !== videoRevision) throw new Error('Reference video changed.')
            // Size the first decoded frame immediately; container metadata can take much longer to scan.
            const source = knownSource ?? await inspectVideoSource(file,video.videoWidth,video.videoHeight,video.duration)
            if (revision!==videoRevision) throw new Error('Video import cancelled: the project or reference changed.')
            videoSource=source
            if (matchTimeline && source.frameRate) setTimeSettings({fps:source.frameRate})
        } catch (error) {
            if (revision === videoRevision) {
                videoFile = undefined; video.pause()
                videoWindow.dock()
                video.removeAttribute('src'); video.load()
                if (videoUrl) URL.revokeObjectURL(videoUrl)
                videoUrl = ''
            }
            throw error
        } finally {
            if (revision === videoRevision) {
                cancelVideoLoad = undefined; video.onloadedmetadata = null; video.onerror = null
            }
        }
        if (service.hasProfile) setWorkAreaPictureEnd(service.project, offset + video.duration)
        tell('Reference video synced to transport')
    }
    const filmFiles = new WeakMap<Project,Map<string,File>>()
    const filesOf = (project:Project) => {
        let files=filmFiles.get(project)
        if (!files) {files=new Map();filmFiles.set(project,files)}
        return files
    }
    const getActiveVideoId = () => {
        const active=service.hasProfile ? currentFilm(service.project) : undefined
        return active?.hasVideo ? active.id : undefined
    }
    const listProjectVideos = () => !service.hasProfile ? [] : readFilmBook(service.project).sheets.flatMap(({id})=>{
        const file=filesOf(service.project).get(id)
        return file ? [{id,file}] : []
    })
    async function restoreProjectVideos(files:Map<string,File>,activeFile?:File) {
        const project=service.project, sheet=currentFilm(project)
        filmFiles.set(project,files)
        if (sheet) {
            if (activeFile) files.set(sheet.id,activeFile)
            offset=sheet.offset
        }
        const file=sheet ? files.get(sheet.id) : activeFile
        await setVideo(file,sheet?.source)
        if (file && sheet && !sheet.source && videoSource && service.hasProfile && service.project===project) {
            rememberFilmSource(project,sheet.id,videoSource)
        }
        if (file && !sheet && service.hasProfile && service.project===project) {
            const legacy=newFilmSheet(file.name,video.duration,offset,videoSource)
            files.set(legacy.id,file)
            adoptFilmSheet(project,legacy)
        }
    }
    async function importFilm(file:File) {
        const project=service.project, previous=videoFile, previousSource=videoSource
        try {await setVideo(file,undefined,true)} catch (error) {
            if (service.hasProfile && service.project===project && !videoFile && previous) await setVideo(previous,previousSource)
            throw error
        }
        if (!service.hasProfile || service.project!==project || videoFile!==file) throw new Error('The active project or film changed.')
        const sheet=newFilmSheet(file.name,video.duration,offset,videoSource)
        filesOf(project).set(sheet.id,file)
        addFilmSheet(project,sheet)
    }
    // Undo, redo and the page switcher all change the same native metadata. Defer until
    // the graph transaction is complete so its restored cues and report are available.
    let filmSubscription:ReturnType<typeof watchFilmBook>|undefined
    function bindFilms() {
        filmSubscription?.terminate()
        if (!service.hasProfile) return
        const project=service.project
        filmSubscription=watchFilmBook(project,()=>queueMicrotask(()=>{
            if (!service.hasProfile || service.project!==project) return
            const sheet=currentFilm(project), next=sheet && filesOf(project).get(sheet.id)
            if (sheet && offset!==sheet.offset) {offset=sheet.offset;if(next===videoFile&&videoFile)setWorkAreaPictureEnd(project,offset+video.duration)}
            if (next===videoFile) return
            service.engine.stop()
            void setVideo(next,sheet?.source,true).then(()=>{
                if (sheet && !sheet.source && videoSource && service.hasProfile && service.project===project && videoFile===next)
                    rememberFilmSource(project,sheet.id,videoSource)
            }).catch(error=>{if (currentFilm(project)?.id===sheet?.id) tell(String(error))})
        }))
    }

    async function newProject(){
        if (!await service.projectProfileService.approveLosingChanges()) return
        service.engine.stop(true)
        const project=Project.new(service)
        project.editing.modify(()=>project.api.setBpm(120))
        service.projectProfileService.setValue(Option.wrap(new ProjectProfile(UUID.generate(), project, ProjectMeta.init('Flowtu Session'), Option.None)))
        offset = 0; await setVideo()
        checkpoint()
        if(workbench)resume?.forget()
        tell('新建空白工程')
    }
    type ImportOptions = {assetsFirst?: boolean; trackId?: string; position?: number; quickTimeline?:boolean}
    async function placeFiles(files: readonly File[], options: ImportOptions = {}): Promise<readonly File[]> {
        const accepted: File[] = []
        if (busy) {tell('Finish the current import or export first.'); return accepted}
        await run(async () => {
            if (!service.hasProfile) await newProject()
            if (!service.hasProfile) return
            const project = service.project, ask = !options.quickTimeline
            let dropPosition = options.position
            for (const file of files) {
                if (!service.hasProfile || service.project !== project) break
                const kind = mediaKind(file)
                if (!kind) {tell('Choose an audio or MIDI file.'); continue}
                const targets = importTargets(project,kind)
                const focused = project.timelineFocus.track.mapOr(t => UUID.toString(displayTrack(t).uuid), '')
                const preferred = options.trackId ?? (targets.some(t => t.id === focused) ? focused : '')
                let destination: MediaDestination | undefined
                const atPointer = options.position !== undefined && !!options.trackId && targets.some(target=>target.id===options.trackId)
                if (atPointer) {
                    destination = {kind:'existing',trackId:options.trackId!,atPointer:true}
                } else if (options.quickTimeline) {
                    const emptyIds = new Set(project.rootBoxAdapter.audioUnits.adapters().flatMap(unit=>unit.tracks.values()
                        .filter(track=>track.regions.collection.asArray().length===0).map(track=>UUID.toString(track.uuid))))
                    const target=targets.find(t=>t.id===preferred && emptyIds.has(t.id)) ?? targets.find(t=>emptyIds.has(t.id))
                    destination=target ? {kind:'existing',trackId:target.id} : {kind:'new'}
                } else if (ask || kind === 'midi') {
                    destination = await chooseMediaDestination(file, targets, preferred, options.assetsFirst)
                } else {
                    const track = targets[0]
                    destination = track ? {kind:'existing', trackId:track.id} : {kind:'new'}
                }
                if (!destination) continue
                if (!service.hasProfile || service.project !== project) break
                tell('Importing ' + file.name + '…')
                try {
                    const id = await importMedia(service, file, destination, atPointer ? dropPosition : options.position)
                    accepted.push(file)
                    const region = takeRegion(project,id)
                    if (region) {
                        // Import is not a request to use this material as the next AI reference.
                        if (workbench && project.regionSelection.selected().includes(region)) project.regionSelection.deselectAll()
                        if (atPointer) dropPosition=Math.ceil(region.complete)
                        else service.timeline.range.showUnitInterval(0, Math.max(PPQN.Bar * 4, region.complete + PPQN.Bar))
                    }
                    tell(destination.kind === 'assets' ? file.name + ' added to Assets' : 'Imported ' + file.name)
                } catch (error) {tell(file.name + ' · ' + (error instanceof Error ? error.message : String(error)))}
            }
        })
        return accepted
    }
    const pickMedia = (options: ImportOptions = {}, midiOnly = false) =>
        chooseFiles(midiOnly ? '.mid,.midi,.smf,.kar' : 'audio/*,.aif,.aiff,.wav,.flac,.mp3,.m4a,.mid,.midi,.smf,.kar',
            true, files => {void placeFiles(files, options)})
    let shelfEntry: ProjectEntry | undefined, draft: ProjectEntry | undefined
    let draftOwner = guestOwner, drafted = false, editRevision = 0
    let editSubscription: {terminate():void} | undefined, coverSubscription: {terminate():void} | undefined
    let lastLocation:SaveLocation|undefined, lastProjectFile:FileSystemFileHandle|undefined
    let savedState: {profile: ProjectProfile; metadata: string; cover: unknown; videoRevision: number} | undefined
    const stateStamp = () => JSON.stringify([service.profile.meta, offset, timeSettings, notes.revision, backgroundReportRevision(service.project), collabRevision(service.project)])
    function checkpoint() {
        service.project.editing.markSaved()
        savedState = {profile: service.profile, metadata: stateStamp(), cover: service.profile.cover.unwrapOrNull(), videoRevision}
    }
    const projectStatus=tell
    const dirty = () => {
        if (!service.hasProfile) return false
        if (savedState?.profile !== service.profile) return service.profile.hasUnsavedChanges() || !!videoFile || collabRevision(service.project)>0
        return service.project.editing.hasUnsavedChanges() || savedState.metadata !== stateStamp() ||
            savedState.cover !== service.profile.cover.unwrapOrNull() || savedState.videoRevision !== videoRevision
    }
    function snapshot(title:SavedProjectTitle,incremental:true):Promise<BlockSnapshot>
    function snapshot(title?:SavedProjectTitle,incremental?:false):Promise<Blob>
    async function snapshot(title?:SavedProjectTitle,incremental=false) {
        const settings = {...timeSettings}, position = offset
        const assets = listProjectVideos(), activeId = getActiveVideoId()
        const files = filesOf(service.project)
        // The player may still be unloading a removed reference. Save the film book's selection.
        const activeFile = activeId ? files.get(activeId) : files.size===0 ? videoFile : undefined
        const originals=collectLyriaAssets(service.project)
        const workspace={notes,view:workbench?.captureView()}
        if(incremental){
            const items=projectAttachments(position,settings,assets,activeId,activeFile,title,workspace)
            for(const [id,blob] of originals)items.set('lyria/'+id,blob)
            return projectResources(service.profile,items)
        }
        const odb = await encodeStudioBundle(service.profile, Progress.Empty)
        return encodeProjectArchive(odb, position, settings, assets, activeId, activeFile,title,originals,workspace)
    }
    const labels = {
        idle: '', pending: 'Waiting to autosave', saving: 'Autosaving on this device…',
        saved: 'Autosaved on this device · Open from Recent projects',
        error: 'Autosave failed. Save a copy before closing.'
    }
    let indicator: AutosaveState = 'idle'
    const showAutosave = (state: AutosaveState) => {
        indicator = state
        workbench?.autosaveStatus(state, state === 'idle' ? '' : tr(labels[state]))
    }
    const stopLanguage = watchStudioLanguage(() => showAutosave(indicator))
    function observeEdits() {
        editSubscription?.terminate(); coverSubscription?.terminate()
        if (!service.hasProfile) return
        const touch = () => {editRevision++}
        editSubscription = service.project.editing.subscribe(touch)
        coverSubscription = service.profile.subscribeCover(touch)
    }
    const draftRevision = () => service.hasProfile && (drafted || dirty()) ?
        editRevision + '/' + videoRevision + '/' + stateStamp() : undefined
    const autosave = createProjectAutosave({
        // Keep the manual undo checkpoint intact. Even undoing to it after a draft was
        // written must replace that draft with the user's latest arrangement.
        revision: draftRevision,
        available: () => (!busy || returning && busy.kind==='export') && service.hasProfile && !!workbench?.canAutosave() && !!resume?.current(),
        status: showAutosave,
        failed: error => {
            console.warn('Device autosave failed', error)
            projectStatus(tr(labels.error))
        },
        async write(current) {
            const profile = service.profile, name = profile.meta.name, owner = draftOwner
            const valid = () => current() && resume?.current() && service.hasProfile && service.profile === profile && workbench?.canAutosave()
            const blob = await snapshot({name, modified: new Date().toISOString()},true)
            if (!valid()) return false
            let written: ProjectEntry
            try {written = await saveDeviceProject(owner,name,blob,draft,{autosaved:true,source:shelfEntry})}
            catch (error) {
                // A second tab may have promoted the same draft to a manual save.
                if (!(error instanceof ProjectConflict) || !valid()) throw error
                written = await saveDeviceProject(owner,name,blob,undefined,{autosaved:true,source:shelfEntry})
            }
            if (!current() || !service.hasProfile || service.profile !== profile) return false
            draft = written
            drafted = true
            resume?.clearPending()
            rememberWorkspace()
            return true
        }
    })
    function rememberWorkspace(leaving=false){
        const entry=draft??shelfEntry
        if(!entry||!service.hasProfile||!workbench?.canAutosave()||workbench.portalState().room)return
        const view=workbench.captureView()
        resume?.remember(entry,view)
        if(leaving&&notes.revision&&atRisk())
            resume?.pending(entry,notes.snapshot(listProjectVideos().map(v=>v.id),view))
    }
    function filmChanged(flush:boolean){
        clearTimeout(noteTimer)
        const book=notes
        const save=()=>{
            if(book!==notes)return
            if(autosave.active){
                void autosave.active.then(()=>{if(book===notes)autosave.poll(true)})
            }else autosave.poll(true)
        }
        if(flush)save()
        else noteTimer=window.setTimeout(save,450)
    }
    let approvedExit:{profile:ProjectProfile,revision:string|undefined}|undefined
    const atRisk = () => (drafted || dirty()) && !autosave.covered() &&
        !(approvedExit && service.hasProfile && approvedExit.profile===service.profile && approvedExit.revision===draftRevision())
    async function backToPortal(){
        const studio=workbench
        if(returning||!studio||!service.hasProfile)return
        const destination=portalTarget(location.origin,import.meta.env.DEV,import.meta.env.VITE_FLOWTU_PORTAL_URL)
        if(!destination){tell(caption('请先配置本地主站地址 VITE_FLOWTU_PORTAL_URL。'));return}
        const profile=service.profile
        returning=true
        studio.portalPending(true)
        let approved:boolean|undefined
        try{
            await returnToPortal({
                state(){
                    if(!service.hasProfile||service.profile!==profile||studio!==workbench)
                        throw Error('工程已变化，请重新确认。')
                    const state=studio.portalState()
                    return {...state,blocked:state.blocked||busy?.kind==='project',working:state.working||busy?.kind==='export'}
                },
                saving:()=>busy?.kind==='save'?busy.done:undefined,
                revisionAtRisk:()=>atRisk()?draftRevision():undefined,
                async saveDraft(){
                    // A previous snapshot may still be encoding an older edit.
                    if(autosave.active){
                        await autosave.active
                        if(indicator==='error'||!service.hasProfile||service.profile!==profile)return
                    }
                    autosave.poll(true)
                    await autosave.active
                },
                ask:choosePortalReturn,
                navigate(allowUnsaved){approved=allowUnsaved}
            })
            if(approved===undefined)return
            if(!service.hasProfile||service.profile!==profile)throw Error('工程已变化，请重新确认。')
            if(deck?.project===profile.project&&!approved){
                tell('正在保存主站关联工程…')
                const revision=editRevision, stamp=stateStamp(), film=videoRevision
                const current=()=>service.hasProfile&&service.profile===profile&&editRevision===revision&&
                    stamp===stateStamp()&&film===videoRevision&&!busy&&studio.canImportTemplate()
                const result=await deck.sync(snapshot,current)
                service.engine.stop(true)
                checkpoint()
                await result.cleanup().catch(()=>{})
                if(!current())throw Error('工程已变化，请重新确认。')
                location.assign(result.url)
                return
            }
            if(approved){
                approvedExit={profile,revision:draftRevision()}
                window.setTimeout(()=>{approvedExit=undefined},0)
            }
            location.assign(destination)
        }catch(error){
            tell(caption(error instanceof Error?error.message:'请等待当前操作完成后再返回主站。'))
        }finally{
            returning=false
            studio.portalPending(false)
        }
    }
    async function saveProject(copy = false) {
        if (!service.hasProfile) throw new Error('Create a project first.')
        if (!workbench?.canSave()) return
        if(resume?.owner&&!resume.current())throw Error('当前登录已变化，请先导出工程副本，再重新登录。')
        const profile = service.profile, stillOpen=()=>service.hasProfile && service.profile===profile && workbench?.canSave()
        let base = copy ? undefined : shelfEntry ?? draft
        const account=cloudLibrary()
        const choice=await chooseProjectLocation(profile.meta.name + (copy ? ' (copy)' : ''),copy,lastLocation,account,lastProjectFile)
        if (!choice || !stillOpen()) return
        projectStatus(tr('Saving project…'))
        const {name,location}=choice
        const validateAccount=location==='cloud' || (location==='device' && base && base.owner!==guestOwner)
        const cloud=validateAccount ? await account : undefined
        if (!stillOpen()) return
        if (base && location!=='file' && base.owner!==guestOwner &&
            (cloud?.kind==='guest' || cloud?.kind==='online' && accountOwner(cloud.library.accountId)!==base.owner))
            throw new Error(tr('Switch back to the original account, or save as a copy.'))
        const owner = choice.location==='cloud' ? accountOwner(choice.account) : base?.owner ?? draftOwner
        if (base && base.owner !== owner) base=undefined
        const title={name,modified:new Date().toISOString()}
        const stamp = stateStamp(), revision = videoRevision, cover=profile.cover.unwrapOrNull()
        let changed = false
        const observer = profile.project.editing.subscribe(() => {changed = true})
        const committed=()=>{
            if (!stillOpen()) return
            const same = !changed && revision===videoRevision && stamp===stateStamp() && cover===profile.cover.unwrapOrNull()
            // The saved title lives in the snapshot manifest, so cancelling never renames or dirties the live graph.
            if (stamp===stateStamp()) {
                profile.updateMetaData('name',name);profile.updateMetaData('modified',title.modified)
            }
            lastLocation=location
            const superseded = draft
            draftOwner = shelfEntry?.owner ?? draftOwner
            draft = undefined; drafted = !same; autosave.reset()
            if (same) {
                checkpoint()
                rememberWorkspace()
                resume?.clearPending()
                if (!copy && superseded && shelfEntry && superseded.id !== shelfEntry.id)
                    void retireDraft(superseded).catch(error => console.warn('Kept earlier recovery draft', error))
            }
        }
        try {
            if (choice.location==='file') {
                const blob=await snapshot(title)
                if(!stillOpen())return
                try {await choice.destination.write(blob)} catch(error) {if (saveCancelled(error)) return;throw error}
                if (!stillOpen()) return
                if (choice.destination.handle) {
                    lastProjectFile=choice.destination.handle;shelfEntry=undefined
                    committed()
                    projectStatus(tr('Project file saved.')+' '+choice.destination.name)
                } else {
                    // Browsers do not expose whether a regular download reached a chosen disk path.
                    projectStatus(tr('Project download requested.')+' '+choice.destination.name)
                }
                return
            }
            const caps=cloud?.kind==='online'?cloud.library.capabilities:undefined
            const incremental=choice.location==='device'||(caps?.incrementalSaveV1===true&&caps.blockBytes===blockBytes)
            const progress=(done:number,total:number)=>{
                if(stillOpen())projectStatus(done===total?tr('Confirming cloud save…'):
                    tr('Syncing changes · {0}%',Math.floor(done*100/total)))
            }
            if(choice.location==='cloud' && base?.requestId && base.pending){
                if(!incremental)throw Error(tr('Cloud unavailable · Device projects are available.'))
                try {
                    base=await resumeSync(base,progress)
                    if(!stillOpen())return
                    shelfEntry=base
                    if(!dirty()&&name===base.name&&!drafted&&!draft){
                        projectStatus(tr('Project saved to your account.'))
                        return
                    }
                } catch(error) {
                    if(error instanceof ProjectConflict){
                        if(await chooseConflictCopy(true))await saveProject(true)
                        return
                    }
                    // An expired plan has no writable session. Its original revision
                    // condition is still checked by the next plan before publishing.
                    if(!(error instanceof SaveError && (error.status===404 ||
                        (error.status===409 && error.message==='保存已过期或取消'))))throw error
                    const head=cloud?.kind==='online'?cloud.library.projects.find(p=>p.id===base?.id):undefined
                    if(head?.revision!==base?.revision){
                        if(await chooseConflictCopy(true))await saveProject(true)
                        return
                    }
                }
            }
            if(!stillOpen())return
            projectStatus(tr('Saving project…'))
            let blob=incremental?await snapshot(title,true):await snapshot(title)
            if(!stillOpen())return
            if(choice.location==='cloud' && !(blob instanceof Blob) && !fitsPlan(blob,name,caps?.maxIncrementalBytes)){
                if(!window.confirm(tr('This project exceeds the incremental save limits. Compress and upload the entire project (up to 500 MiB)?'))){
                    projectStatus(tr('Your edits are still open in this tab.'))
                    return
                }
                blob=await snapshot(title)
            }
            if(!stillOpen())return
            let local: ProjectEntry
            try {local = await saveDeviceProject(owner,name,blob,base,{destination:choice.location})} catch (error) {
                if (!(error instanceof ProjectConflict)) throw error
                projectStatus(tr('Your edits are still open in this tab.'))
                if (await chooseConflictCopy(false)) await saveProject(true)
                return
            }
            if (stillOpen()) {shelfEntry=local;lastProjectFile=undefined}
            committed()
            if (choice.location==='cloud') {
                projectStatus(tr('Saved on this device · Syncing…'))
                try {
                    const synced = await syncProject(local, blob,progress)
                    if (stillOpen()){shelfEntry=synced;rememberWorkspace()}
                    projectStatus(tr('Project saved to your account.'))
                } catch (error) {
                    if (error instanceof ProjectConflict) {
                        projectStatus(tr('Your edits are saved in Device drafts. A newer version is in your account.'))
                        if (await chooseConflictCopy(true)) await saveProject(true)
                        return
                    }
                    projectStatus(tr('Saved on this device · Cloud sync pending.') + ' ' + (error instanceof Error ? error.message : String(error)))
                }
            } else projectStatus(tr('Saved in the device library.'))
        } catch (error) {
            projectStatus(error instanceof Error ? error.message : String(error))
            throw error
        } finally {observer.terminate()}
    }
    async function openProject(file: Blob|Map<string,Blob>, native = false, entry?: ProjectEntry, prepare?: (project:Project)=>Promise<void>,recovery?:{view?:EditorView;pending?:FilmState}) {
        projectStatus(tr('Opening project…'))
        const data = await decodeProjectArchive(file, native)
        const profile = await ProjectBundle.decode(service, data.odb)
        installLyriaAssets(profile.project,data.originals)
        await restoreCalibrationLinks(service,profile.project,data.odb)
        if (data.title) {
            profile.updateMetaData('name',data.title.name)
            profile.updateMetaData('modified',data.title.modified)
        }
        if(prepare){
            try{await prepare(profile.project)}
            catch(error){profile.project.terminate();throw error}
        }
        if(recovery&&!resume?.current()){
            profile.project.terminate()
            throw Error('Studio session changed')
        }
        service.engine.stop(true)
        service.projectProfileService.setValue(Option.wrap(profile))
        notes=new FilmMemory(recovery?.pending??data.workspace,data.bindings)
        if(data.timeSettings)setTimeSettings(data.timeSettings)
        offset = data.offset
        await restoreProjectVideos(data.videos, data.nextVideo)
        shelfEntry = entry?.autosaved ? entry.source : entry
        draft = entry?.autosaved ? entry : undefined
        draftOwner = entry?.owner ?? resume?.owner ?? guestOwner
        lastLocation=entry ? entry.owner===guestOwner||entry.deviceOnly||shelfEntry?.deviceOnly ? 'device' : 'cloud' : file instanceof File ? 'file' : undefined
        checkpoint()
        const view=recovery?.view??data.workspace?.view
        if(workbench){
            if(view)workbench.restoreView(view)
            rememberWorkspace()
        }else initialView=view
        if(recovery?.pending)notes.revision++
        // An imported archive has no library entry until we create its first local draft.
        if(!entry&&!prepare){
            drafted=true
            void busy?.done.then(()=>{if(service.hasProfile&&service.profile===profile)autosave.poll(true)})
        }
        projectStatus(tr('Project restored · Ready to edit'))
    }
    async function openDeckProject(archive: Blob|undefined,name:string,prepare:(project:Project)=>Promise<void>){
        if(archive)await openProject(archive,false,undefined,prepare)
        else{
            const project=Project.new(service)
            try{
                project.editing.modify(()=>project.api.setBpm(120))
                await prepare(project)
            }catch(error){project.terminate();throw error}
            service.engine.stop(true)
            service.projectProfileService.setValue(Option.wrap(new ProjectProfile(UUID.generate(),project,ProjectMeta.init(name),Option.None)))
            offset=0
            checkpoint()
        }
        return service.project
    }
    function templateTarget(fresh:boolean,localFile=false){
        const initial=fresh&&service.hasProfile?service.profile:undefined
        const revision=editRevision
        return ()=>!!initial&&service.hasProfile&&service.profile===initial&&savedState?.profile===initial&&
            (localFile||!busy)&&!lastLocation&&!shelfEntry&&!draft&&!drafted&&!videoFile&&!dirty()&&editRevision===revision&&
            !autosave.active&&!!workbench?.canImportTemplate()&&!document.querySelector('.ft-room[open]')
    }
    const importProjectFile = () => choose('.flowtu,.zip,.odb', async file => {
        const valid=templateTarget(true,true)
        const {isCommunityTemplate,importDownloadedTemplate}=await import('./flowtu/ImportCommunityTemplate')
        if(await isCommunityTemplate(file)){
            await importDownloadedTemplate(service,file,valid,tell)
            return
        }
        if (await service.projectProfileService.approveLosingChanges()) await openProject(file, file.name.toLowerCase().endsWith('.odb'))
    })
    async function browseProjects() {
        const choice = await chooseSavedProject()
        if (choice) await openLibraryChoice(choice)
    }
    async function openLibraryChoice(choice: LibraryChoice) {
        if (choice.kind === 'import') {importProjectFile(); return}
        if (choice.kind === 'legacy') {
            await service.projectProfileService.load(choice.item.uuid, choice.item.meta)
            if (service.hasProfile && UUID.equals(service.profile.uuid,choice.item.uuid)) rememberOpenedProject(choice)
            return
        }
        if (!await service.projectProfileService.approveLosingChanges()) return
        if (choice.kind === 'local') {
            if (choice.entry.owner !== guestOwner) {
                const cloud = await cloudLibrary()
                if (cloud.kind !== 'online' || choice.entry.owner !== accountOwner(cloud.library.accountId))
                    throw new Error(tr('Sign in to the project account to open this copy.'))
            }
            const record = await readDeviceProject(choice.entry.owner, choice.entry.id)
            await openProject(record.blob, false, record.entry)
        } else {
            const blob = await readCloudProject(choice.owner, choice.remote)
            // Keep a divergent device draft, opening the server version as a separate editable copy.
            if (choice.cached?.pending) {
                await openProject(blob); draftOwner = choice.owner; projectStatus(tr('Opened cloud version · Save creates a separate copy.'))
            } else {
                const record = await cacheCloudProject(choice.owner, choice.remote, blob, choice.cached)
                await openProject(blob, false, record)
            }
        }
        rememberOpenedProject(choice)
    }
    async function exportProjectCopy() {
        if (!service.hasProfile || !workbench?.canSave()) return
        const name = service.profile.meta.name
        const project = service.project
        const dest = await chooseFileDestination(name + '.flowtu.zip')
        if (!dest || !service.hasProfile || service.project !== project) return
        projectStatus(tr('Exporting project copy…'))
        try {await dest.write(await snapshot())}
        catch (error) {
            if (!saveCancelled(error)) throw error
            projectStatus(tr('Save cancelled.'))
            return
        }
        projectStatus(tr('Project copy exported.'))
    }
    service.projectProfileService.workspaceFiles = {
        save: copy => run(() => saveProject(copy),false,'save'), open: () => run(browseProjects, true),
        importFile: importProjectFile, exportFile: () => run(exportProjectCopy,false,'export'), dirty: atRisk
    }
    const importSelectedVideo = async (file: File) => {
        const options = await chooseVideoImportOptions(file)
        if (!options) {tell('Video import cancelled'); return}
        if (!service.hasProfile) await newProject()
        if (!service.hasProfile) return
        const project = service.project, importOffset = offset
        service.engine.stop()
        await importFilm(file)
        if (!options.originalAudio) tell('Reference video imported · Original audio not imported')
        else try {
            tell(`Importing original audio from ${file.name}…`)
            const result = await importVideoOriginalAudio(service, project, file, importOffset)
            if (workbench && project.regionSelection.selected().includes(result.region)) project.regionSelection.deselectAll()
            service.timeline.range.showUnitInterval(0, Math.max(PPQN.Bar * 4, result.region.complete + PPQN.Bar))
            tell('Video imported · Original audio added on a new track')
        } catch (error) {
            console.warn('Video soundtrack import failed:', error)
            const detail = error instanceof Error ? error.message : String(error)
            tell(`Video ready · No audio track added: ${detail}. If this codec is unsupported, import its audio as WAV.`)
        }
        // Start the first recovery checkpoint as soon as the import transaction releases the writer.
        const imported=service.profile
        void busy?.done.then(()=>{if(service.hasProfile&&service.profile===imported)autosave.poll(true)})
        if (options.analyze && service.hasProfile && service.project===project && file===videoFile)
            workbench?.analyzeVideo()
    }
    const importVideo = () => choose('video/mp4,video/webm,video/quicktime', importSelectedVideo)
    const videoSync = AnimationFrame.add(() => {
        const player = videoWindow.picture ?? video
        if (!service.hasProfile || !videoFile) {
            if (!player.paused) player.pause()
            return
        }
        if (player.readyState < HTMLMediaElement.HAVE_METADATA) return
        const pulse = timelinePosition(service.project), map = service.project.tempoMap
        const position = map.ppqnToSeconds(pulse), wanted = position - offset
        const playing = service.engine.isPlaying.getValue() && wanted >= 0 && wanted < player.duration
        const frameTiming = timeSettings.fps
        const tolerance = Math.max(.001, (map.ppqnToSeconds(pulse + 1) - position) / 2 + .00001)
        const target = referenceVideoSeekTime(wanted, player.duration, !playing ? getFrameRate(frameTiming) : undefined, tolerance)
        const drift = target - player.currentTime
        if (!player.seeking && Math.abs(drift) > (playing ? .15 : .001)) player.currentTime = target
        if (playing) {
            player.playbackRate = Math.abs(drift) > .025 ? Math.max(.95, Math.min(1.05, 1 + drift * .5)) : 1
            if (player.paused && pendingPlay !== player) {
                pendingPlay = player
                player.play().catch((error: DOMException) => {
                    if (error.name !== 'AbortError') tell('Video playback failed. Press Play to try again.')
                }).finally(() => {if (pendingPlay === player) pendingPlay = undefined})
            }
        } else {
            if (!player.paused) player.pause()
            player.playbackRate = 1
        }
    })
    let mediaProject = service.hasProfile ? service.project : undefined
    bindFilms(); observeEdits()
    const mediaProjectSubscription = service.projectProfileService.subscribe(() => {
        const next = service.hasProfile ? service.project : undefined
        if (next !== mediaProject) {
            if(deck&&next!==deck.project)deck=undefined
            shelfEntry = undefined; savedState = undefined; lastLocation=undefined; lastProjectFile=undefined
            notes=new FilmMemory();clearTimeout(noteTimer)
            draft = undefined; draftOwner = resume?.owner??guestOwner; drafted = false; autosave.reset(); observeEdits()
            mediaProject = next; offset = 0
            void setVideo()
            bindFilms()
        }
        if (!service.hasProfile) video.pause()
    })
    function trigger(action:string){
        switch(action){
            case 'portal':void backToPortal();break
            case 'save':void run(saveProject,false,'save');break
            case 'save-copy':void run(()=>saveProject(true),false,'save');break
            case 'open':void run(browseProjects, true);break
            case 'import-project':importProjectFile();break
            case 'export-project':void run(exportProjectCopy,false,'export');break
            case 'wav':void run(()=>service.exportMixdown(),false,'export');break
            case 'stems':void run(()=>service.exportStems(),false,'export');break
            case 'keyboard-settings':settings.querySelector('button')?.click();break
            default:tell('当前操作不可用。')
        }
    }
    const fileRequests = service.subscribeSignal(({files, trackId, position}) => {
        if (files) void placeFiles(files, {trackId, position})
        else pickMedia({trackId},true)
    }, 'place-media')
    return {start:async()=>{
        const url=new URL(location.href)
        for(const key of ['example','score','lang','tool','template']){
            const value=launchSearch.get(key)
            if(value&&!url.searchParams.has(key))url.searchParams.set(key,value)
        }
        const demo=nightVersion(url.searchParams)
        // A transfer or template takes precedence over any previous tab state.
        const templates=(launchSearch.has('template')?launchSearch:url.searchParams).getAll('template')
        const transfers=launchSearch.getAll('flowdeck')
        const blank=url.searchParams.has('new')
        url.searchParams.delete('new')
        url.searchParams.delete('flowdeck')
        url.searchParams.delete('template')
        url.searchParams.delete('mode')
        if(!demo)url.searchParams.delete('example')
        history.replaceState(history.state,'','/'+url.search)
        const fresh=!service.hasProfile
        resume=await studioResume()
        draftOwner=resume.owner??guestOwner
        const previous=resume.previous()
        const explicit=transfers.length||templates.length||hasPendingRoomLink()||demo||blank
        let restoreFailed=false
        if(fresh&&!explicit&&previous&&resume.owner){
            try{
                const {entry,blob}=await readDeviceProject(resume.owner,previous.id)
                if(!resume.current()||service.hasProfile)throw Error('Studio session changed')
                const remote=resume.status?.kind==='online'?resume.status.library.projects.find(item=>item.id===entry.id):undefined
                if(!entry.pending&&remote&&remote.revision!==entry.revision){
                    const updated=await readCloudProject(entry.owner,remote)
                    if(!resume.current()||service.hasProfile)throw Error('Studio session changed')
                    const next=await cacheCloudProject(entry.owner,remote,updated,entry)
                    await openProject(updated,false,next,undefined,{})
                }else{
                    const view=entry.version===previous.version?previous.view:undefined
                    await openProject(blob,false,entry,undefined,{view,pending:resume.recover(entry)})
                }
            }catch{restoreFailed=true}
        }
        if(!service.hasProfile)await newProject()
        const studio=workbench=installSimpleStudio(service,{
        trigger, status, importVideo, video,filmChanged,
        hasVideo:()=>!!videoFile, openVideoWindow, isDetached:videoWindow.isOpen, dock:videoWindow.dock,
        picture:()=>videoFile&&videoUrl&&videoSource&&Number.isFinite(video.duration)&&video.duration>0?
            {filmId:getActiveVideoId()??'',notes,url:videoUrl,duration:video.duration,offset,name:videoFile.name,fps:videoSource.frameRate,variable:videoSource.variable,file:videoFile}:undefined,
        newProject:()=>void run(()=>newProject(), true),
        canLoadDemo:()=>service.hasProfile&&savedState?.profile===service.profile&&!lastLocation&&!dirty()&&!busy,
        importClips:()=>pickMedia({quickTimeline:true,position:service.hasProfile?timelinePosition(service.project):0}),
        drop:(files,seconds,trackId)=>{
            if (!service.hasProfile) return
            const movie=files.find(file=>file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name))
            if(movie) {void run(()=>importSelectedVideo(movie));return}
            void placeFiles(files,{quickTimeline:true,trackId,position:Math.round(service.project.tempoMap.secondsToPPQN(seconds))})
        },
    })
        if(initialView){
            studio.restoreView(initialView)
            initialView=undefined
        }
        if(blank)resume.forget()
        if(!resume.owner)tell('暂时无法确认项目账号，自动恢复和自动保存暂停。请重新登录或导出工程副本。')
        if(restoreFailed)tell('未能自动恢复上次工程，请从工程菜单打开本机草稿或云端版本。')
        if(transfers.length){
            const valid=templateTarget(fresh,true)
            await run(async()=>{
                try{
                    if(transfers.length!==1||templates.length||!valid())throw Error('当前工程不为空或链接冲突，请从主站重新打开。')
                    const {openDeckTransfer}=await import('./flowtu/FlowDeckTransfer')
                    const result=await openDeckTransfer(service,transfers[0],openDeckProject,valid,tell)
                    if(!service.hasProfile||result.project!==service.project)return
                    deck=result
                    draftOwner=accountOwner(result.account)
                    drafted=true
                    tell('已导入主站音轨 '+result.count+' 条')
                    studio.fitTransferred()
                }catch(error){
                    tell(error instanceof Error?error.message:'音轨导入失败，请从主站重新打开。')
                }
            })
        }else if(templates.length){
            const valid=templateTarget(fresh)
            void import('./flowtu/ImportCommunityTemplate').then(({importCommunityTemplate})=>
                importCommunityTemplate(service,templates.length===1?templates[0]:'',valid,tell)
            ).catch(()=>tell(caption('模板载入失败，请从社区重试。')))
        }else if(fresh&&demo)void studio.example(demo)
        else if(url.searchParams.get('tool')==='video'&&!studio.captureView()?.visible)studio.toggleVideo()
        else if(url.searchParams.get('tool')==='stems')studio.openMusic('separate')
        else if(url.searchParams.get('tool')==='inspire')studio.openMusic('inspire')
        if(notes.revision||drafted)filmChanged(true)
        const timer = window.setInterval(() => {
            autosave.poll()
            if(!document.hidden){
                rememberWorkspace()
                if(resume&&!resume.current())void resume.revalidate().then(owner=>{
                    if(!owner)return
                    if(!shelfEntry&&!draft)draftOwner=owner
                    autosave.poll(true)
                })
            }
        },500)
        const visibility = () => {if (document.hidden){rememberWorkspace(true);autosave.poll(true)}}
        const beforeClose = (event: BeforeUnloadEvent) => {
            if (!studio.canAutosave() || !atRisk()) return
            autosave.poll(true)
            event.preventDefault()
            event.returnValue = true
        }
        document.addEventListener('visibilitychange', visibility)
        // StudioService only installs an unload guard for non-local deployments.
        if (Browser.isLocalHost()) window.addEventListener('beforeunload', beforeClose)
        window.addEventListener('pagehide',event=>{
            if(event.persisted)return
            rememberWorkspace(true);clearTimeout(noteTimer)
            clearInterval(timer); stopLanguage()
            document.removeEventListener('visibilitychange', visibility)
            window.removeEventListener('beforeunload', beforeClose)
            editSubscription?.terminate(); coverSubscription?.terminate()
            studio.dispose();gestures.dispose();disposeSettings()
            filmSubscription?.terminate();mediaProjectSubscription.terminate()
            fileRequests.terminate();videoSync.terminate();videoWindow.dispose()
            if(videoUrl)URL.revokeObjectURL(videoUrl)
        })
    }}
}
