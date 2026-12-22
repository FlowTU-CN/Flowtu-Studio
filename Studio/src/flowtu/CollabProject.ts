import * as Y from 'yjs'
import {BoxGraph} from '@opendaw/lib-box'
import {Option, type Terminable, UUID} from '@opendaw/lib-std'
import {ProjectSkeleton} from '@opendaw/studio-adapters'
import {BoxIO, MetaDataBox, UserInterfaceBox, WerkstattDeviceBox} from '@opendaw/studio-boxes'
import {Project, type ProjectProfile, YSync} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import type {StudioRoom} from './StudioRoomTransport'
import {boxResource, checkDevice, checkRetainedPreset, collectProjectAssets, CollabProjectAssets} from './CollabProjectAssets'

// Native undo tracks only this user's edits. Include remote content in the workspace save stamp.
const remoteChanges = new WeakMap<Project,number>()
export const collabRevision = (project:Project) => remoteChanges.get(project)??0

type ProjectRoom = Pick<StudioRoom,'role'|'status'|'reason'|'ready'|'onUpdate'|'onChange'|'publish'|
    'putAsset'|'getAsset'|'putSnapshot'|'getSnapshot'>
type Options = {
    refresh:()=>void
    tell:(text:string)=>void
    signal?:AbortSignal
    onError?:(error:Error)=>void
    storage?:ConstructorParameters<typeof CollabProjectAssets>[2]
}

// Viewers never submit edits, even if a keyboard command or a background task bypasses the UI.
// Keep their local Yjs clock free of rejected writes so a subsequent promotion works in place.
class GuestGraph extends BoxGraph<BoxIO.TypeMap> {
    readOnly?:()=>boolean
    override endTransaction() {
        if (this.readOnly?.()) this.abortTransaction()
        else super.endTransaction()
    }
}

function assertEmpty(service:StudioService, previous:ProjectProfile) {
    if (!service.hasProfile || previous!==service.profile || service.projectProfileService.hasUnsavedChanges() ||
        previous.saved() || previous.project.rootBoxAdapter.audioUnits.adapters().some(unit=>!unit.isOutput))
        throw Error('当前窗口已有工程或未保存的修改。请在新的空白窗口打开分享链接。')
}

// These two box types have only flat, scalar fields. YSync converts field
// names to signed 16-bit indices for live edits, so accept only canonical keys.
function checkStaticFields(name:string, fields:Y.Map<unknown>) {
    const isFX = name===WerkstattDeviceBox.ClassName
    const keys = isFX ? ['1','2','3','4','5','10'] : ['1','2','3']
    fields.forEach((value,key)=>{
        if (!keys.includes(key) || (value!==null && typeof value==='object'))
            throw Error('共享工程的脚本设备或预设字段无效。')
    })
    if (isFX) checkDevice(name,fields.get('10'))
    else checkRetainedPreset(fields.get('2'),fields.get('3'))
}

/** A room owns a Y.Doc and its native openDAW graph bridge, never the caller's active project. */
export async function connectCollabProject(service:StudioService, room:ProjectRoom, options:Options) {
    const owner = room.role==='owner'
    const initial = service.profile
    if (!owner) assertEmpty(service,initial)
    if (service.engine.isRecording.getValue()) throw Error('请先结束录音再开始协作。')
    const doc = new Y.Doc()
    const boxes = doc.getMap<unknown>('boxes')
    let sync:YSync<BoxIO.TypeMap>|undefined
    let profile:ProjectProfile|undefined
    let guest:GuestGraph|undefined
    let applying = false, live = false, stopped = false, unpublished = false
    let failure:Error|undefined
    let sending:Promise<void>|undefined
    let timer:ReturnType<typeof setTimeout>|undefined
    const disposers:(()=>void)[] = []
    const own = (subscription:Terminable) => disposers.push(()=>subscription.terminate())
    const pending:Uint8Array[] = []
    const localAssets = new Set<string>()

    function dispose() {
        if (stopped) return
        stopped = true
        clearTimeout(timer)
        if (guest) guest.readOnly = undefined
        options.signal?.removeEventListener('abort',dispose)
        for (const stop of disposers) stop()
        sync?.terminate()
        doc.destroy()
        pending.length = 0
    }

    function fail(reason:unknown) {
        if (stopped) return
        failure = reason instanceof Error ? reason : Error('工程同步失败，请重新加入。')
        dispose()
        if (live) {
            if (options.onError) options.onError(failure)
            else options.tell('工程同步已停止。'+failure.message)
        }
    }

    function check() {
        if (failure) throw failure
        if (stopped || options.signal?.aborted) throw new DOMException('已退出协作。','AbortError')
        if (room.status==='ended') throw Error(room.reason || '协作已结束。')
        if (!service.hasProfile || service.profile!==(profile??initial)) throw Error('工程已切换，协作已停止。')
    }

    const assets = new CollabProjectAssets(room,check,options.storage)
    const recording = () => service.engine.isRecording.getValue()

    // Collapse slider gestures and recording frame updates. A recording enters the shared graph
    // after its WAV, peaks and metadata are finalized, including any loop takes, in one update.
    async function drain() {
        while (pending.length && !recording()) {
            check()
            if (room.role==='viewer' || !profile) throw Error('编辑权限已变更，本地修改未上传。')
            const changes = pending.splice(0)
            unpublished = false
            const delta = changes.length===1 ? changes[0] : Y.mergeUpdates(changes)
            const ids = new Set([...localAssets].filter(id=>boxes.has(id.slice(1))))
            localAssets.clear()
            const packet = await assets.encode(delta,ids,profile)
            check()
            await room.publish(packet)
        }
    }

    async function flush():Promise<void> {
        clearTimeout(timer)
        timer = undefined
        if (stopped || !live || room.role==='viewer' || recording()) return
        if (!sending) sending = drain().finally(()=>{sending=undefined})
        await sending
        if (pending.length) await flush()
    }

    function schedule() {
        if (timer || stopped || !live || room.role==='viewer' || recording() || !pending.length) return
        timer = setTimeout(()=>{void flush().catch(fail)},40)
    }

    let contentChanged = false
    function receive(update:Uint8Array) {
        contentChanged = false
        applying = true
        try {
            Y.applyUpdate(doc,update,'flowtu-room')
            check()
            if (profile) assets.applyCover(profile)
        } finally {applying = false}
        if (live && contentChanged && profile && room.role!=='viewer') {
            const project = profile.project
            remoteChanges.set(project,collabRevision(project)+1)
        }
        if (live) options.refresh()
    }

    try {
        check()
        options.signal?.addEventListener('abort',dispose,{once:true})
        // Shallow Y.Map observers always run before YSync's deep observer.
        // Stop the bridge on validation failure *before* worklet devices exist.
        // Keep identities through delete/undo and full-map replacement, which
        // may leave YSync holding an existing graph box for the same UUID.
        const identities = new Map<string,{name:string,marker:unknown}>()
        const invalidStructure = () => fail(Error('协作期间无法更改设备类型或脚本设备标记。'))
        boxes.observe((event,transaction)=>{
            try {
                event.changes.keys.forEach(({action},key)=>{
                    if (action==='delete') return
                    const map = boxes.get(key)
                    if (!UUID.validateString(key) || key!==key.toLowerCase() || !(map instanceof Y.Map))
                        throw Error('工程数据格式有误。')
                    const name = map.get('name'), fields = map.get('fields')
                    if (map.size!==2 || typeof name!=='string' || !(fields instanceof Y.Map))
                        throw Error('工程数据格式有误。')
                    const marker = name===WerkstattDeviceBox.ClassName ? fields.get('10') :
                        name===MetaDataBox.ClassName ? fields.get('2') : undefined
                    checkDevice(name,marker)
                    const previous = identities.get(key)
                    if (previous && (previous.name!==name || previous.marker!==marker)) return invalidStructure()
                    identities.set(key,{name,marker})
                    // YMapper emits immutable box headers. Updates below this
                    // level may edit controls, but never replace the fields map.
                    map.observe(invalidStructure)
                    if (name===WerkstattDeviceBox.ClassName || name===MetaDataBox.ClassName) {
                        checkStaticFields(name,fields)
                        fields.observe(()=>{
                            try {
                                if (fields.get(name===WerkstattDeviceBox.ClassName?'10':'2')!==marker)
                                    return invalidStructure()
                                checkStaticFields(name,fields)
                            } catch (err) {fail(err)}
                        })
                    }
                    const id = boxResource(name,key)
                    if (!id) return
                    if (transaction.local && !applying) localAssets.add(id)
                    else if (!assets.has(id)) throw Error('工程含有未共享的音频资源。')
                })
            } catch (err) {fail(err)}
        })

        if (owner) {
            profile = initial
            const ids = collectProjectAssets(profile)
            const boxGraph = initial.project.boxGraph
            sync = await YSync.populateRoom({boxGraph,boxes})
            check()
            const snapshot = Y.encodeStateAsUpdate(doc)
            localAssets.clear()
            listenLocal()
            if (ids.size) options.tell('正在共享 '+ids.size+' 个工程音频和音色资源…')
            const packet = await assets.encode(snapshot,ids,profile)
            check()
            await room.putSnapshot(packet)
        } else {
            const snapshot = await assets.decode(await room.getSnapshot())
            check()
            receive(snapshot)
        }
        check()
        disposers.push(room.onUpdate(async packet=>{
            try {
                const update = await assets.decode(packet)
                check()
                receive(update)
            } catch (err) {fail(err);throw err}
        }))
        await room.ready()
        check()
        if (!owner) {
            // Replay history into the CRDT once, construct the graph off-screen, then install it
            // under a fresh local file identity. Never reload a project to apply live changes.
            assertEmpty(service,initial)
            guest = new GuestGraph(Option.wrap(BoxIO.create))
            listenLocal()
            sync = await YSync.joinRoom({boxGraph:guest,boxes})
            check()
            const mandatoryBoxes = ProjectSkeleton.findMandatoryBoxes(guest)
            guest.verifyPointers()
            const project = Project.fromSkeleton(service,{boxGraph:guest,mandatoryBoxes},false)
            try {
                guest.beginTransaction()
                const user = UserInterfaceBox.create(guest,UUID.generate(),box=>box.root.refer(mandatoryBoxes.rootBox.users))
                guest.endTransaction()
                project.follow(user)
                assertEmpty(service,initial)
                service.engine.stop(true)
                service.projectProfileService.setProject(project,'FlowTU 协作工程')
                profile = service.profile
                assets.applyCover(profile)
                guest.readOnly = ()=>!applying && room.role==='viewer'
            } catch (err) {
                if (!service.hasProfile || service.project!==project) project.terminate()
                throw err
            }
        }
        check()
        const graph = service.project.boxGraph
        own(graph.subscribeToAllUpdatesImmediate({onUpdate(update){
            if (!applying || contentChanged) return
            const name = update.type==='new' || update.type==='delete' ? update.name :
                graph.findBox(update.address.uuid).mapOr(box=>box.name,'')
            contentChanged = name!=='UserInterfaceBox' && name!=='SelectionBox'
        }}))
        own(service.projectProfileService.subscribe(next=>{
            if (profile && !next.contains(profile)) fail(Error('工程已切换，协作已停止。'))
        }))
        own(service.engine.isRecording.subscribe(schedule))
        disposers.push(room.onChange(()=>{
            if (room.status==='ended') dispose()
            // Dropping a queued Yjs change would also orphan future edits on this client clock.
            // Keep the local copy intact and stop rather than publishing it on a later promotion.
            else if (room.role==='viewer' && (unpublished || sending)) {
                fail(Error('编辑权限已变更。同步已停止，未上传的修改保留在本地，请另存后重新加入。'))
            }
            else schedule()
        }))
        live = true
        schedule()
        return {dispose,flush}
    } catch (err) {
        if (stopped) sync?.terminate()
        else dispose()
        throw failure??err
    }

    function listenLocal() {
        doc.on('update',(bytes:Uint8Array,_origin:unknown,_doc:Y.Doc,transaction:Y.Transaction)=>{
            if (!transaction.local || stopped) return
            if (live && !applying) unpublished = true
            pending.push(bytes)
            schedule()
        })
    }
}
