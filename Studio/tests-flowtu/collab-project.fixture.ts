import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,DefaultObservableValue,MutableObservableOption,UUID,Terminable} = await import('@opendaw/lib-std')
const {PPQN,AudioData,WavFile} = await import('@opendaw/lib-dsp')
const {AudioFileBox,WerkstattDeviceBox} = await import('@opendaw/studio-boxes')
const {InstrumentFactories,MetaData,ProjectSkeleton,PresetEncoder} = await import('@opendaw/studio-adapters')
const {Project,ProjectProfile,ProjectMeta,SampleStorage,AudioContentFactory} = await import('@opendaw/studio-core')
const {connectCollabProject,collabRevision} = await import('../src/flowtu/CollabProject')
const {airwindowsControls,airwindowsId,airSpecs,insertAirwindows}=await import('../src/flowtu/Airwindows')
const {liteTracks} = await import('../src/flowtu/lite-track-edit')
const tone = AudioData.create(48000,48000,2)
tone.frames[0][256] = .75
tone.frames[1][256] = -.5
const wav = new Uint8Array(WavFile.encodeFloats(tone))
const Q = PPQN.Quarter
const clients:ReturnType<typeof makeClient>[] = []
const errors:Error[] = []
const assets = new Map<string,Uint8Array>()
let snapshot:Uint8Array
const log:{sender:string,delta:Uint8Array}[] = []
function makeClient(name:string,role:'owner'|'editor'|'viewer') {
    const files = new Map<string,Uint8Array>()
    const storage = {
        async exists(path:string) {return files.has(path)},
        async read(path:string) {assert(files.has(path)); return files.get(path)!},
        async write(path:string,bytes:Uint8Array) {assert(!files.has(path)); assert.equal(bytes.buffer.byteLength,bytes.length); files.set(path,bytes.slice())}
    }
    let listener:((bytes:Uint8Array)=>Promise<void>)|undefined
    let changed:(()=>void)|undefined
    let position=0, refreshes=0, installs=0
    const profile = new MutableObservableOption<InstanceType<typeof ProjectProfile>>()
    const service={
        get profile(){return profile.unwrap()},
        get hasProfile(){return profile.nonEmpty()},
        get project(){return profile.unwrap().project},
        projectProfileService:{
            setProject(p:InstanceType<typeof Project>,title:string){
                installs++
                profile.wrap(new ProjectProfile(UUID.generate(),p,ProjectMeta.init(title),Option.None))
            },
            hasUnsavedChanges(){return service.profile.hasUnsavedChanges()},
            subscribe:profile.subscribe.bind(profile)
        },
        engine:{stop(){},isRecording:new DefaultObservableValue(false)},
        audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
            createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
        sampleManager:{
            register:()=>Terminable.Empty,
            getOrCreate:(uuid:typeof sampleId)=>({
                uuid,data:Option.wrap(tone),peaks:Option.None,state:{type:'loaded'},
                subscribe:(notify:(s:{type:string})=>void)=>{notify({type:'loaded'});return Terminable.Empty}
            })
        }
    }
    const p = Project.fromSkeleton(service as never,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    service.projectProfileService.setProject(p,name)
    const room = {
        role, status:'online' as const,reason:'',
        async putSnapshot(bytes:Uint8Array){assert.equal(room.role,'owner');snapshot=bytes.slice()},
        async getSnapshot(){return snapshot.slice()},
        async putAsset(id:string,bytes:Uint8Array){assert.notEqual(room.role,'viewer');assert(!assets.has(id));assets.set(id,bytes.slice())},
        async getAsset(id:string){assert(assets.has(id));return assets.get(id)!.slice()},
        async publish(delta:Uint8Array){assert.notEqual(room.role,'viewer');log.push({sender:name,delta:delta.slice()})},
        onUpdate(fn:typeof listener){listener=fn;return ()=>{listener=undefined}},
        onChange(fn:()=>void){changed=fn;return ()=>{changed=undefined}},
        async inject(packet:Uint8Array){assert(listener);await listener(packet)},
        async ready(){
            while(position<log.length && listener){
                const {sender,delta}=log[position++]
                if(sender!==name) await listener(delta.slice())
            }
        }
    }
    const client={service,room,files,
        get refreshes(){return refreshes},get installs(){return installs},
        get project(){return service.project},
        role(next:'editor'|'viewer'){room.role=next;changed?.()},
        connect:()=>connectCollabProject(service as never,room as never,{
            refresh:()=>{refreshes++},tell:()=>{},storage,onError:error=>errors.push(error)
        })
    }
    clients.push(client)
    return client
}
const sampleId=UUID.generate()
function addSample(client:ReturnType<typeof makeClient>,id:typeof sampleId,title:string) {
    const project=client.project
    const sample={name:title,uuid:UUID.toString(id),duration:1,bpm:0}
    const path=SampleStorage.Folder+'/'+sample.uuid+'/'
    project.editing.modify(()=>{
        const tape=project.api.createInstrument(InstrumentFactories.Tape,{name:title})
        const file=AudioFileBox.create(project.boxGraph,id,b=>{b.fileName.setValue(title);b.endInSeconds.setValue(1)})
        AudioContentFactory.createNotStretchedRegion({boxGraph:project.boxGraph,targetTrack:tape.trackBox,
            sample,audioFileBox:file,name:title,position:2*Q})
    })
    return {path,save(){
        client.files.set(path+'audio.wav',wav.slice())
        client.files.set(path+'peaks.bin',new Uint8Array())
        client.files.set(path+'meta.json',new TextEncoder().encode(JSON.stringify(sample)))
    }}
}
const host=makeClient('房主','owner')
const initial=addSample(host,sampleId,'人声')
initial.save()
host.project.editing.modify(()=>{
    insertAirwindows(host.project,host.project.primaryAudioUnitBoxAdapter,'debess')
    host.project.api.setBpm(96)
    MetaData.store(host.project.rootBox,'G','flowtu:workbench:key')
})
host.service.profile.updateCover(Option.wrap(new Uint8Array([8,9,10]).buffer))
const sourceProject=host.project
const owner=await host.connect()
assert.equal(host.project,sourceProject)
assert.equal(assets.size,2)
const edit=makeClient('作曲','editor')
const joiner=await edit.connect()
function findAir(client:ReturnType<typeof makeClient>,name:string) {
    const fx=client.project.boxGraph.boxes().find(b=>airwindowsId(b)===name)
    assert(fx instanceof WerkstattDeviceBox)
    return fx
}
assert.equal(airwindowsControls(findAir(edit,'debess')).length,8)
assert.equal(edit.service.profile.meta.name,'房主')
assert.deepEqual(edit.service.profile.cover.unwrap(),host.service.profile.cover.unwrap())
assert.notDeepEqual(edit.service.profile.uuid,host.service.profile.uuid)
assert.deepEqual(edit.files.get(initial.path+'audio.wav'),wav)
assert.equal(liteTracks(edit.project)[0].clips[0].region.position,2*Q)
assert.equal(MetaData.read(edit.project.rootBox,'flowtu:workbench:key'),'G')
await joiner.flush()
await host.room.ready()
assert.equal(collabRevision(host.project),0,'joining alone does not dirty a saved project')
const editorProject=edit.project
host.project.editing.modify(()=>host.project.api.setBpm(105))
edit.project.editing.modify(()=>{
    insertAirwindows(edit.project,edit.project.primaryAudioUnitBoxAdapter,'totape6')
    insertAirwindows(edit.project,edit.project.primaryAudioUnitBoxAdapter,'cliponly2')
    airwindowsControls(findAir(edit,'debess'))[0].value.setValue(.375)
    const synth=edit.project.api.createInstrument(InstrumentFactories.Vaporisateur,{name:'伴奏'})
    const region=edit.project.api.createNoteRegion({trackBox:synth.trackBox,position:2*Q,duration:4*Q,name:'Bass'})
    edit.project.api.createNoteEvent({owner:region,position:0,duration:Q,pitch:43,velocity:.9})
})
edit.service.profile.updateMetaData('name','合写')
await Promise.all([owner.flush(),joiner.flush()])
await Promise.all([host.room.ready(),edit.room.ready()])
assert.equal(edit.project,editorProject)
assert.equal(host.project,sourceProject)
assert.equal(edit.project.timelineBox.bpm.getValue(),105)
assert.equal(liteTracks(host.project).length,2)
assert.equal(liteTracks(host.project)[1].clips[0].region.position,2*Q)
assert.equal(host.service.profile.meta.name,'合写')
assert(host.refreshes>0&&edit.refreshes>0)
assert(collabRevision(host.project)>0&&collabRevision(edit.project)>0)
const guest=makeClient('试听','viewer')
const viewer=await guest.connect()
assert.equal(liteTracks(guest.project).length,2)
assert.equal(guest.project.timelineBox.bpm.getValue(),105)
for(const c of [host,guest]) {
    assert.equal(airwindowsControls(findAir(c,'debess'))[0].value.getValue(),.375)
    assert.equal(airwindowsControls(findAir(c,'totape6')).length,6)
    assert.equal(airwindowsControls(findAir(c,'cliponly2')).length,3)
}
const count=log.length
guest.project.editing.modify(()=>guest.project.api.setBpm(91))
await viewer.flush()
assert.equal(log.length,count)
assert.equal(guest.project.timelineBox.bpm.getValue(),105)
for(const c of [host,guest]) {
    assert.equal(airwindowsControls(findAir(c,'debess'))[0].value.getValue(),.375)
    assert.equal(airwindowsControls(findAir(c,'totape6')).length,6)
    assert.equal(airwindowsControls(findAir(c,'cliponly2')).length,3)
}
guest.role('editor')
guest.project.editing.modify(()=>guest.project.api.setBpm(125))
await viewer.flush()
await Promise.all([host.room.ready(),edit.room.ready()])
assert.equal(host.project.timelineBox.bpm.getValue(),125)
guest.role('viewer')
guest.project.editing.modify(()=>guest.project.api.setBpm(93))
assert.equal(guest.project.timelineBox.bpm.getValue(),125)

edit.service.engine.isRecording.setValue(true)
const recording=addSample(edit,UUID.generate(),'录音')
const before=log.length
await joiner.flush()
assert.equal(log.length,before)
edit.service.engine.isRecording.setValue(false)
setTimeout(()=>recording.save(),80)
await joiner.flush()
await Promise.all([host.room.ready(),guest.room.ready()])
for(const c of [guest,host]){
    assert.equal(liteTracks(c.project).length,3)
    assert.deepEqual(c.files.get(recording.path+'audio.wav'),wav)
    const decoded=WavFile.decodeFloats(c.files.get(recording.path+'audio.wav')!.buffer as ArrayBuffer)
    assert.equal(decoded.frames[0][256],.75)
    assert.equal(decoded.frames[1][256],-.5)
}
// Concurrent writes to the same field converge independently of delivery order.
host.project.editing.modify(()=>host.project.api.setBpm(131))
edit.project.editing.modify(()=>edit.project.api.setBpm(133))
await Promise.all([owner.flush(),joiner.flush()])
await Promise.all([host.room.ready(),edit.room.ready(),guest.room.ready()])
const settled=host.project.timelineBox.bpm.getValue()
assert([131,133].includes(settled))
assert.equal(edit.project.timelineBox.bpm.getValue(),settled)
assert.equal(guest.project.timelineBox.bpm.getValue(),settled)
assert.equal(host.installs,1)
assert.equal(edit.installs,2)
assert.equal(guest.installs,2)
assert.equal(assets.size,3)
// Changes to the conductor and tonal centre travel as normal project edits,
// including for a read-only collaborator whose own playback position is independent.
const {setTempoPoint,setMeterPoint}=await import('../src/ui/timeline/tracks/primary/conductor-points')
const {conductorPoints,tempoAt,updateBpm,songKeyId}=await import('../src/flowtu/StudioConductor')
setTempoPoint(host.project,0,120)
setTempoPoint(host.project,8*Q,90)
setMeterPoint(host.project,8*Q,3,4)
host.project.editing.modify(()=>MetaData.store(host.project.rootBox,'D♭',songKeyId))
await owner.flush()
await Promise.all([edit.room.ready(),guest.room.ready()])
for(const c of [edit,guest]){
    assert.deepEqual(conductorPoints(c.project,9),conductorPoints(host.project,9))
    assert.equal(tempoAt(c.project,8*Q),90)
    assert.equal(c.project.timelineBoxAdapter.signatureTrack.signatureAt(8*Q).join('/'),'3/4')
    assert.equal(MetaData.read(c.project.rootBox,songKeyId),'D♭')
}
updateBpm(edit.project,8*Q,84)
await joiner.flush()
await Promise.all([host.room.ready(),guest.room.ready()])
assert.equal(tempoAt(guest.project,8*Q),84)
assert.equal(tempoAt(host.project,8*Q),84)
const unsafe=makeClient('本地未保存','editor')
unsafe.project.editing.modify(()=>unsafe.project.api.setBpm(148))
await assert.rejects(unsafe.connect(),/未保存/)
assert.equal(unsafe.project.timelineBox.bpm.getValue(),148)
assert.equal(unsafe.files.size,0)
const late=makeClient('打开时有编辑','editor')
late.room.getSnapshot=async()=>{
    late.project.editing.modify(()=>late.project.api.setBpm(139))
    return snapshot.slice()
}
await assert.rejects(late.connect(),/未保存/)
assert.equal(late.project.timelineBox.bpm.getValue(),139)
const last=log.length
guest.role('editor')
guest.project.editing.modify(()=>guest.project.api.setBpm(144))
guest.role('viewer')
guest.role('editor')
await viewer.flush()
assert.equal(log.length,last)
assert.match(errors.shift()?.message??'',/未上传/)
assert.equal(guest.project.timelineBox.bpm.getValue(),144)
const Y=await import('yjs')
const {CollabProjectAssets,checkRetainedPreset}=await import('../src/flowtu/CollabProjectAssets')
const unsafeData=new Y.Doc()
const id=UUID.generate(),payload=new Y.Map()
payload.set('name','WerkstattDeviceBox')
payload.set('fields',new Y.Map())
unsafeData.getMap('boxes').set(UUID.toString(id),payload)
const forged=new CollabProjectAssets(host.room,()=>{},{
    read:async()=>{throw Error()},write:async()=>{throw Error()},exists:async()=>false
})
// Rebuild the shared snapshot independently. The graph must never see an
// invalid script, even temporarily, on a fresh join or a live nested edit.
const tag=airSpecs.debess.tag
const hostile=tag+'\n// Unexpected extra bytes'
const key=UUID.toString(findAir(host,'debess').address.uuid)
const makeChange=async (change:(box:InstanceType<typeof Y.Map>)=>void,full=false)=>{
    const scratch=new Y.Doc()
    const boxes=scratch.getMap<InstanceType<typeof Y.Map>>('boxes')
    const headerSize=new DataView(snapshot.buffer,snapshot.byteOffset).getUint32(0)
    Y.applyUpdate(scratch,snapshot.subarray(4+headerSize))
    const vector=Y.encodeStateVector(scratch)
    const box=boxes.get(key)!
    change(box)
    const update=Y.encodeStateAsUpdate(scratch,full?undefined:vector)
    scratch.destroy()
    if (full) {
        const frame=new Uint8Array(4+headerSize+update.length)
        frame.set(snapshot.subarray(0,4+headerSize))
        frame.set(update,4+headerSize)
        return frame
    }
    return forged.encode(update,new Set(),unsafe.service.profile)
}
const setCode=(code:string)=>(box:InstanceType<typeof Y.Map>)=>(box.get('fields') as InstanceType<typeof Y.Map>).set('10',code)
const rejectJoin=makeClient('不可信快照','editor')
rejectJoin.room.getSnapshot=()=>makeChange(setCode(hostile),true)
await assert.rejects(rejectJoin.connect(),/脚本设备/)
assert.equal(rejectJoin.installs,1)

for(const [name,change] of [
    ['设备代码',setCode(hostile)],
    ['动态标签',setCode(airSpecs.totape6.tag)],
    ['字段别名',(box:InstanceType<typeof Y.Map>)=>(box.get('fields') as InstanceType<typeof Y.Map>).set('010',hostile)],
    ['设备名称',(box:InstanceType<typeof Y.Map>)=>box.set('name','ApparatDeviceBox')],
    ['设备字段',(box:InstanceType<typeof Y.Map>)=>box.set('fields',new Y.Map())]
] as const) {
    const client=makeClient(name,'viewer')
    const session=await client.connect()
    const fx=findAir(client,'debess')
    const seen:string[]=[]
    const watch=fx.code.subscribe(()=>seen.push(fx.code.getValue()))
    await assert.rejects(client.room.inject(await makeChange(change)),/脚本设备/)
    assert.match(errors.shift()?.message??'',/脚本设备/)
    assert.deepEqual(seen,[])
    assert.equal(fx.code.getValue(),tag)
    watch.terminate()
    session.dispose()
}
// A local script edit terminates sharing before the send queue can publish it.
const writer=makeClient('本地脚本','editor')
const writerSession=await writer.connect()
const publishCount=log.length
writer.project.editing.modify(()=>findAir(writer,'debess').code.setValue(hostile))
await writerSession.flush()
assert.equal(log.length,publishCount)
assert.match(errors.shift()?.message??'',/脚本设备/)
writerSession.dispose()
await assert.rejects(makeClientWithScript().connect(),/脚本设备/)
function makeClientWithScript() {
    const client=makeClient('含脚本工程','owner')
    const p=client.project
    p.editing.modify(()=>p.api.createInstrument(InstrumentFactories.Vaporisateur,{name:'合成器'}))
    const unit=p.rootBoxAdapter.audioUnits.adapters().find(u=>!u.isOutput)!
    p.editing.modify(()=>insertAirwindows(p,unit,'debess'))
    const encoded=()=>JSON.stringify(Buffer.from(PresetEncoder.encode(unit.box,{includeTimeline:false})).toString('base64'))
    checkRetainedPreset('flowtu:media-instrument',encoded())
    p.editing.modify(()=>findAir(client,'debess').code.setValue(hostile))
    assert.throws(()=>checkRetainedPreset('flowtu:media-instrument',encoded()),/脚本设备/)
    return client
}
const delta=await forged.encode(Y.encodeStateAsUpdate(unsafeData),new Set(),unsafe.service.profile)
log.push({sender:'external',delta})
await assert.rejects(host.room.ready(),/脚本设备/)
assert.match(errors.shift()?.message??'',/脚本设备/)
assert(host.project.boxGraph.findBox(id).isEmpty())
unsafeData.destroy()
owner.dispose();joiner.dispose();viewer.dispose()
host.project.editing.modify(()=>host.project.api.setBpm(140))
await owner.flush()
assert.equal(log.length,last+1)
assert.deepEqual(errors,[])
for(const c of clients)c.project.terminate()
console.log('COLLAB_PROJECT_OK')
