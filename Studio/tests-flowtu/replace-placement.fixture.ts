import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {ProjectSkeleton,AudioRegionBoxAdapter}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')
const {importMedia}=await import('../src/flowtu/media-import')
const {liteTracks}=await import('../src/flowtu/lite-track-edit')

// Use the real project graph, editors, tempo map and undo history. Only sample
// loading and audio hardware are stubbed. The file's byte gives its duration.
const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({gain:{value:1},connect(){},disconnect(){}}),
        createStereoPanner:()=>({pan:{value:0},connect(){},disconnect(){}})},
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}
} as never
const project=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
let onDecode=()=>{}
const service={project,hasProfile:true,engine:project.engine,
    sampleService:{importFile:async({name,arrayBuffer}:{name:string,arrayBuffer:ArrayBuffer})=>
        ({name,uuid:UUID.toString(UUID.generate()),duration:new Uint8Array(arrayBuffer)[0],bpm:0})},
    sampleManager:{getAudioData:async()=>onDecode()}
} as never
const file=(name:string,duration:number)=>new File([Uint8Array.of(duration)],name+'.wav',{type:'audio/wav'})
const pulse=(s:number)=>Math.round(project.tempoMap.secondsToPPQN(s))
const rows=()=>liteTracks(project)
type Row=ReturnType<typeof rows>[number]
const spans=(row:Row)=>row.clips.map(({region})=>[region.position,region.complete,region.mute])
const sampleIds=(row:Row)=>row.clips.map(({region})=>{
    assert.ok(region instanceof AudioRegionBoxAdapter)
    return UUID.toString(region.box.file.targetAddress.unwrap().uuid)
})
const snapshot=()=>rows().map(row=>({id:row.id,volume:row.unit.box.volume.getValue(),mute:row.unit.box.mute.getValue(),
    spans:spans(row),files:sampleIds(row),ids:row.clips.map(clip=>clip.id)}))

const sourceId=await importMedia(service,file('Lead',8),{kind:'new'},pulse(3))
await importMedia(service,file('Backing',12),{kind:'new'},0)
const [source,backing]=rows()
assert.equal(source.clips[0].id,sourceId)
assert.deepEqual(spans(source),[[pulse(3),pulse(11),false]])
const volume=-11.5
project.editing.modify(()=>source.unit.box.volume.setValue(volume),true)
const before=snapshot()
const bytes=Buffer.from(project.toArrayBuffer())
const scenario=process.argv[2]
const whole=scenario==='whole'
const start=pulse(whole?3:5),end=pulse(whole?11:8)
const generated=file('Generated',whole?8:3)
let valid=scenario!=='cancelled'
if(scenario==='expired')onDecode=()=>{valid=false}
const punch={end,valid:()=>valid}
const place=()=>importMedia(service,generated,{kind:'new',below:source.id,punch},start)

if(scenario==='cancelled'||scenario==='expired'){
    await assert.rejects(place())
    assert.deepEqual(snapshot(),before)
    assert.ok(bytes.equals(Buffer.from(project.toArrayBuffer())),'invalid placements must not change any project boxes')
    // A rejected operation must not consume an undo step.
    project.editing.undo()
    assert.notEqual(rows()[0].unit.box.volume.getValue(),volume)
}else{
    const ordinary=scenario==='ordinary'
    const id=ordinary?await importMedia(service,generated,{kind:'new',below:source.id},start):await place()
    assert.equal(rows().length,3)
    const [original,added,other]=rows()
    assert.equal(original.id,source.id)
    assert.equal(other.id,backing.id)
    assert.deepEqual(snapshot()[2],before[1],'the overlapping backing track must remain unchanged')
    assert.equal(added.clips[0].id,id)
    assert.deepEqual(spans(added),[[start,end,false]])
    assert.equal(added.unit.box.mute.getValue(),false)
    assert.notEqual(sampleIds(added)[0],before[0].files[0])
    if(ordinary){
        assert.deepEqual(snapshot()[0],before[0],'a normal import below a track must not silence it')
    }else{
        assert.equal(added.unit.box.volume.getValue(),volume,'match the original fader')
        assert.equal(original.unit.box.volume.getValue(),volume)
        assert.equal(original.unit.box.mute.getValue(),false,'only the replaced region is muted')
        if(whole){
            assert.deepEqual(spans(original),[[start,end,true]])
            assert.equal(original.clips[0].id,sourceId)
        }else{
            assert.deepEqual(spans(original),[[pulse(3),start,false],[start,end,true],[end,pulse(11),false]])
            assert.deepEqual(original.clips.map(c=>c.region.loopOffset),[0,start-pulse(3),end-pulse(3)])
        }
        assert.ok(sampleIds(original).every(uuid=>uuid===before[0].files[0]))
    }
    const modified=snapshot()
    project.editing.undo()
    assert.deepEqual(snapshot(),before,'one undo removes the new track and restores the unsplit original')
    project.editing.redo()
    assert.deepEqual(snapshot(),modified,'one redo restores the entire placement')
}
project.terminate()
console.log('REPLACE_PLACEMENT_OK',scenario)
