import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'
import JSZip from 'jszip'

const src=fileURLToPath(new URL('../src/flowtu',import.meta.url))
const {outputFiles}=buildSync({
    stdin:{resolveDir:src,contents:`
        export {exportTemplateProject,openTemplateProject} from './TemplateProject'
        export {SoundfontFileBox} from '@opendaw/studio-boxes'
        export {InstrumentFactories,ProjectSkeleton,AudioUnitBoxAdapter,MetaData} from '@opendaw/studio-adapters'
        export {Project,EffectFactories,SoundfontStorage} from '@opendaw/studio-core'
        export {UUID,Terminable,Option} from '@opendaw/lib-std'
        export {insertPoint,automationRegions} from './StudioEnvelope'
        export {envelopeTrack} from './EnvelopeTools'
    `},loader:{'.css':'empty'},bundle:true,write:false,format:'esm',platform:'node',logLevel:'silent'
})
globalThis.AudioWorkletNode=class {}
const {exportTemplateProject,openTemplateProject,SoundfontFileBox,InstrumentFactories,ProjectSkeleton,AudioUnitBoxAdapter,
    MetaData,Project,EffectFactories,SoundfontStorage,UUID,Terminable,Option,insertPoint,automationRegions,envelopeTrack}=
    await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text+'\n//# sourceURL=template-fonts.mjs').toString('base64'))

test('Two MIDI instruments retain a shared SF2, FX, automation and separate editable identities after reopening',async t=>{
    const font=UUID.generate(),id=UUID.toString(font)
    const raw=readFileSync(new URL('../public/instruments/TimGM6mb.sf2',import.meta.url))
    const fonts=new Map([[id,Uint8Array.from(raw).buffer]])
    t.mock.method(SoundfontStorage,'get',()=>({load:async uuid=>{
        const file=fonts.get(UUID.toString(uuid))
        assert.ok(file)
        return [file,{}]
    }}))
    const service={
        audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
            createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
        sampleManager:{register:()=>Terminable.Empty},
        soundfontManager:{getOrCreate:uuid=>({uuid,soundfont:Option.None,state:{type:'idle'},subscribe:()=>Terminable.Empty})},
        soundfontService:{importFile:async({uuid,arrayBuffer})=>{
            const imported=UUID.toString(uuid)
            assert.ok(!fonts.has(imported),'independent soundfont ID on each open')
            assert.ok(raw.equals(Buffer.from(arrayBuffer)),'source font bytes retained')
            fonts.set(imported,arrayBuffer)
            return {uuid:imported}
        }},
        hasProfile:true,engine:{stop(){}},timeline:{range:{showUnitInterval(){}}},
        projectProfileService:{setValue(value){service.profile=value.unwrap();service.project=service.profile.project}}
    }
    const original=service.project=Project.fromSkeleton(service,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    t.after(()=>original.terminate())
    const main=original.editing.modify(()=>{
        const file=SoundfontFileBox.create(original.boxGraph,font,b=>b.fileName.setValue('/Users/author/Library/Bank.sf2'))
        const units=[0,24].map((preset,i)=>{
            const {audioUnitBox:unit,instrumentBox,trackBox}=original.api.createInstrument(InstrumentFactories.Soundfont,{name:i?'Guitar':'Piano',attachment:file})
            instrumentBox.presetIndex.setValue(preset)
            MetaData.store(unit,{program:preset,isDrum:false},'flowtu:instrument:gm:v1')
            const owner=original.api.createNoteRegion({trackBox,position:0,duration:4*960,name:'Melody'})
            original.api.createNoteEvent({owner,position:320,duration:600,pitch:64+i,velocity:.625})
            return unit
        })
        units[0].volume.setValue(-9)
        original.api.insertEffect(units[0].audioEffects,EffectFactories.Reverb)
        return units[0]
    },true).unwrap()
    const box=(project,name)=>project.boxGraph.boxes().find(b=>b.name===name)
    const adapter=original.boxAdapters.adapterFor(main,AudioUnitBoxAdapter)
    insertPoint(original,adapter,'volume',960,.25)
    insertPoint(original,adapter,'volume',2880,.875)
    original.editing.modify(()=>box(original,'ReverbDeviceBox').dry.setValue(-17),true)
    const before=JSON.stringify(original.boxGraph.toJSON())
    const snapshot=original.copy()
    const blob=await exportTemplateProject(service,snapshot)
    snapshot.terminate()
    const bytes=new Uint8Array(await blob.arrayBuffer())
    const zip=await JSZip.loadAsync(bytes)
    assert.equal(Object.keys(zip.files).length,2,'one manifest, one copy of the shared font')
    const manifest=await zip.file('template.json').async('string')
    assert.ok(!manifest.includes('/Users/author')&&!manifest.includes(id))
    const instances=[original]
    async function reopen(archive){
        await openTemplateProject(service,archive,'Published',()=>{})
        const project=service.project
        t.after(()=>project.terminate())
        const boxes=project.boxGraph.boxes()
        const ids=new Set(boxes.map(b=>UUID.toString(b.address.uuid)))
        for(const source of instances)assert.ok(source.boxGraph.boxes().every(b=>!ids.has(UUID.toString(b.address.uuid))))
        instances.push(project)
        const devices=boxes.filter(b=>b.name==='SoundfontDeviceBox')
        const file=box(project,'SoundfontFileBox')
        assert.equal(file.fileName.getValue(),'Bank.sf2')
        assert.equal(devices.length,2)
        for(const device of devices)assert.equal(device.file.targetVertex.unwrap().box,file)
        assert.ok(fonts.has(UUID.toString(file.address.uuid)))
        const piano=boxes.find(b=>b.name==='AudioUnitBox'&&MetaData.read(b,'flowtu:instrument:gm:v1')?.program===0)
        assert.equal(piano.volume.getValue(),-9)
        const lane=automationRegions(envelopeTrack(project,piano,'volume'))[0]
        assert.equal(lane.valueAt(960,1),.25)
        assert.equal(lane.valueAt(2880,1),.875)
        return {project,devices,effect:box(project,'ReverbDeviceBox'),note:boxes.find(b=>b.name==='NoteEventBox'&&b.pitch.getValue()!==65)}
    }
    const first=await reopen(bytes)
    assert.deepEqual(first.devices.map(d=>d.presetIndex.getValue()).sort((a,b)=>a-b),[0,24])
    assert.equal(first.effect.dry.getValue(),-17)
    assert.equal(first.note.pitch.getValue(),64)
    first.project.editing.modify(()=>{
        first.devices.find(d=>d.presetIndex.getValue()===24).presetIndex.setValue(27)
        first.effect.dry.setValue(-7)
        first.note.pitch.setValue(70)
    },true)
    // Reload Studio's own saved binary before republishing an edited copy.
    const saved=Project.load(service,first.project.toArrayBuffer())
    t.after(()=>saved.terminate())
    assert.equal(box(saved,'ReverbDeviceBox').dry.getValue(),-7)
    assert.ok(fonts.has(UUID.toString(box(saved,'SoundfontFileBox').address.uuid)))
    const edited=await exportTemplateProject(service,saved)
    first.project.editing.undo()
    assert.equal(first.note.pitch.getValue(),64)
    assert.equal(first.effect.dry.getValue(),-17)
    assert.equal(box(saved,'ReverbDeviceBox').dry.getValue(),-7)
    const second=await reopen(bytes)
    assert.equal(second.note.pitch.getValue(),64)
    assert.equal(second.effect.dry.getValue(),-17)
    const third=await reopen(new Uint8Array(await edited.arrayBuffer()))
    assert.equal(third.note.pitch.getValue(),70)
    assert.equal(third.effect.dry.getValue(),-7)
    assert.ok(third.devices.some(d=>d.presetIndex.getValue()===27))
    assert.equal(fonts.size,4)
    assert.equal(JSON.stringify(original.boxGraph.toJSON()),before,'publishing and editing copies leave original graph untouched')
})
