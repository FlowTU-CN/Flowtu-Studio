import assert from 'node:assert/strict'
import test from 'node:test'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'

const {outputFiles}=buildSync({
    stdin:{resolveDir:fileURLToPath(new URL('../src/flowtu',import.meta.url)),contents:`
        export * from './studio-note-actions'
        export * from './StudioNotes'
        export {noteLabel} from './studio-note-labels'
        export {setStudioLanguage} from './studio-language'
        export {ProjectSkeleton,InstrumentFactories,NoteEventBoxAdapter,NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
        export {Project} from '@opendaw/studio-core'
        export {PPQN} from '@opendaw/lib-dsp'
        export {Option,Terminable} from '@opendaw/lib-std'
    `},loader:{'.css':'empty'},bundle:true,write:false,format:'esm',platform:'node',logLevel:'silent'
})
globalThis.AudioWorkletNode=class {}
const {ProjectSkeleton,Project,InstrumentFactories,NoteEventBoxAdapter,NoteRegionBoxAdapter,Option,Terminable,PPQN,
    noteDelta,shiftNotes,duplicateOffset,splitNote,quantizeNotes,copyNotes,pasteNotes,noteLabel,setStudioLanguage}=await import(
        'data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const Q=PPQN.Quarter
function session(t){
    const env={audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
        sampleManager:{getOrCreate:uuid=>({data:Option.None,peaks:Option.None,uuid,state:{type:'idle'},subscribe:()=>Terminable.Empty}),
            register:()=>Terminable.Empty}}
    const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    t.after(()=>p.terminate())
    const owner=p.editing.modify(()=>{
        const {trackBox}=p.api.createInstrument(InstrumentFactories.Tubular,{name:'Piano'})
        const region=p.api.createNoteRegion({trackBox,position:Q,duration:8*Q,name:'Phrase'})
        region.loopDuration.setValue(4*Q)
        for(const [pitch,position,duration] of [[60,13,Q],[64,Q/2+13,Q/2],[72,3*Q,Q]]){
            const box=p.api.createNoteEvent({owner:region,pitch,position,duration,velocity:.5,cent:-3,chance:.8})
            assert.equal(p.boxAdapters.adapterFor(box,NoteEventBoxAdapter).pitch,pitch)
        }
        return region
    },true).unwrap()
    const region=p.boxAdapters.adapterFor(owner,NoteRegionBoxAdapter)
    const notes=()=>Array.from(region.optCollection.unwrap().events.asArray()).sort((a,b)=>a.position-b.position)
    return {p,region,notes,edit:fn=>p.editing.modify(fn,true)}
}

test('Moving and trimming a chord clamps the whole selection, and undo restores the native events',t=>{
    const {p,region,notes,edit}=session(t)
    const selected=notes().slice(0,2)
    const delta=noteDelta(selected,region.loopDuration,90,-100)
    assert.deepEqual(delta,{pitch:63,time:-13,length:0})
    edit(()=>shiftNotes(selected,delta))
    assert.deepEqual(notes().map(n=>[n.position,n.pitch]),[[0,123],[Q/2,127],[3*Q,72]])
    assert.equal(region.duration,8*Q)
    p.editing.undo()
    assert.deepEqual(notes().map(n=>[n.position,n.pitch]),[[13,60],[13+Q/2,64],[3*Q,72]])
    p.editing.redo()
    const chord=notes().slice(0,2)
    edit(()=>shiftNotes(chord,noteDelta(chord,4*Q,0,0,-Q)))
    assert.deepEqual(notes().map(n=>n.duration),[Q/2+1,1,Q])
    assert.equal(noteDelta(notes(),4*Q,0,Q).time,0)
    assert.equal(noteDelta(notes(),4*Q,0,0,Q).length,0)
})

test('Splits retain expression, create no zero-length edge, and share one undo entry',t=>{
    const {p,notes,edit}=session(t)
    const n=notes()[0]
    assert.equal(splitNote(n,n.position),undefined)
    assert.equal(splitNote(n,n.position+n.duration),undefined)
    edit(()=>splitNote(n,13+Q/4))
    const [a,b]=notes()
    assert.equal(notes().length,4)
    assert.equal(a.duration,Q/4)
    assert.equal(b.position,13+Q/4)
    assert.equal(b.duration,3*Q/4)
    for(const prop of ['pitch','cent','velocity','chance','playCount','playCurve'])assert.equal(a[prop],b[prop])
    p.editing.undo()
    assert.equal(notes().length,3)
    assert.equal(notes()[0].duration,Q)
})

test('Quantize, duplicate and remove work on the selected loop source without extending the clip',t=>{
    const {p,notes,edit,region}=session(t)
    edit(()=>quantizeNotes(notes().slice(0,2),4*Q,Q/4))
    const group=notes().slice(0,2)
    const offset=duplicateOffset(group,4*Q,Q/4)
    assert.equal(offset,Q)
    assert.equal(duplicateOffset(notes(),4*Q,Q/4),0)
    edit(()=>group.forEach(n=>n.copyTo({position:n.position+offset})))
    assert.deepEqual(notes().map(n=>n.position),[0,Q/2,Q,Q+Q/2,3*Q])
    edit(()=>group.forEach(n=>n.box.delete()))
    assert.deepEqual(notes().map(n=>n.position),[Q,Q+Q/2,3*Q])
    p.editing.undo()
    assert.equal(notes().length,5)
    assert.equal(region.loopDuration,4*Q)
})

test('Copy snapshots the performance even after deleting originals. Paste refuses a partial chord at loop end',t=>{
    const {p,notes,region,edit}=session(t)
    const group=notes().slice(0,2),clip=copyNotes(group)
    edit(()=>group.forEach(n=>n.box.delete()))
    assert.equal(notes().length,1)
    assert.equal(clip.start,13)
    assert.equal(clip.length,Q)
    assert.deepEqual(pasteNotes(p,region,clip,3*Q+1),[])
    edit(()=>pasteNotes(p,region,clip,Q))
    assert.deepEqual(notes().map(n=>[n.pitch,n.position]),[[60,Q],[64,Q+Q/2],[72,3*Q]])
    assert.deepEqual(copyNotes(notes().slice(0,2)).events,clip.events)
    p.editing.undo()
    assert.equal(notes().length,1)
})

test('The roll labels follow all six editor languages',()=>{
    for(const [id,name] of Object.entries({en:'Velocity','zh-CN':'力度',es:'Velocidad',pt:'Velocidade',ja:'ベロシティ',ko:'벨로시티'})){
        setStudioLanguage(id)
        assert.equal(noteLabel('velocity'),name)
    }
})
