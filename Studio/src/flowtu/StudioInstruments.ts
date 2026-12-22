import {UUID} from '@opendaw/lib-std'
import {InstrumentFactories,MetaData,NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import {SoundfontDeviceBox,SoundfontFileBox,type AudioUnitBox} from '@opendaw/studio-boxes'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {assignStudioTint} from './StudioPalette'
import type {Tone} from './commands'
import {markSystemTrack} from './NightFerryLabels'
import {setMidiTrackName} from './track-name'
import {setUnitSoundfont} from './track-sound'
import {fluidPresets,instrumentPreset,loadInstrument,studioSoundfont,type Patch,type FluidPreset} from './StudioSoundfonts'
export {instrumentPreset} from './StudioSoundfonts'

const gmKey='flowtu:instrument:gm:v1'
type Note={pitch:number;velocity:number;position:number;duration:number}
export type Voice=Patch & {name:string;notes:Note[];systemTitle?:string}
export type Transcription=Patch & {name:string;notes:{pitch:number;start:number;duration:number;velocity:number}[]}
type Bank={uuid:UUID.Bytes;name:string;presets:{bank:number;program:number;index:number}[]}
const names:[RegExp,number][]=[
    [/timpani|定音鼓/i,47],[/drum|鼓|kick|snare|percussion|打击/i,-1],
    [/contrabass|double bass|低音提琴/i,43],[/acoustic bass|原声贝斯/i,32],[/picked bass|拨片贝斯/i,34],
    [/fretless|无品贝斯/i,35],[/slap bass|拍弦贝斯/i,36],[/synth bass|合成贝斯/i,38],[/bass(?!oon)|贝斯|贝司|低音(?!区)/i,33],
    [/nylon|尼龙|古典吉他/i,24],[/jazz guitar|爵士吉他/i,26],[/distortion|失真吉他/i,30],[/overdrive|过载吉他/i,29],
    [/clean guitar|electric guitar|电吉他/i,27],[/viola|中提琴/i,41],[/bassoon|巴松/i,70],
    [/electric piano|rhodes|电钢|epiano/i,4],[/piano|钢琴|keys|键盘/i,0],[/guitar|吉他/i,25],
    [/violin|小提琴/i,40],[/cello|大提琴/i,42],[/strings|弦乐/i,48],[/flute|笛/i,73],
    [/brass|铜管/i,61],[/sax|萨克斯/i,65],[/vocal|choir|人声|合唱/i,52],[/pad|铺底/i,89],
    [/synth|lead|合成器/i,80],[/organ|风琴/i,19],[/trumpet|小号/i,56],[/harp|竖琴/i,46]
]

export function guessInstrument(name:string):Patch|undefined{
    const known=fluidPresets.find(p=>p.name.toLowerCase()===name.trim().toLowerCase() && (p.bank===0 && p.program!==2 || /kit|drum/i.test(name)))
    if(known)return {program:known.program,isDrum:known.bank===128}
    const hit=names.find(([re])=>re.test(name))?.[1]
    if(hit!==undefined)return {program:Math.max(0,hit),isDrum:hit<0}
    return undefined
}
export function sampledTone(prompt:string,tone:Tone) {
    const hint=guessInstrument(prompt)
    if (hint && !hint.isDrum && hint.program !== 80 && hint.program !== 89) return instrumentPreset(hint)
    if (tone==='pad'||tone==='lead') return undefined
    return instrumentPreset({program:{keys:0,bell:9,bass:33,pluck:25}[tone],isDrum:false})
}

// Match the current project's SF2 first, then use the bundled bank for missing programs.
function activeBanks(p:Project):Bank[]{
    const banks:Bank[]=[],seen=new Set<string>()
    for(const u of p.rootBoxAdapter.audioUnits.adapters()){
        const box=u.input.adapter().unwrapOrNull()?.box
        if(!(box instanceof SoundfontDeviceBox))continue
        const file=box.file.targetVertex.unwrapOrNull()?.box
        if(!(file instanceof SoundfontFileBox))continue
        const uuid=file.address.uuid, id=UUID.toString(uuid)
        if(seen.has(id)||studioSoundfont(id))continue
        seen.add(id)
        const sf=p.soundfontManager.getOrCreate(uuid).soundfont.unwrapOrNull()
        if(sf)banks.push({uuid,name:file.fileName.getValue(),presets:sf.presets.map(({header},index)=>({bank:header.bank,program:header.preset,index}))})
    }
    return banks
}

// Native preset indices are local to their SF2 file. Keep the file and index paired
// across import, manual changes, auto-matching, undo, and project serialization.
export function createSampledInstrument(p:Project,preset=instrumentPreset({program:0,isDrum:false}),name=preset.name) {
    const uuid=UUID.parse(preset.font.uuid)
    const file=p.boxGraph.findBox<SoundfontFileBox>(uuid).unwrapOrElse(()=>
        SoundfontFileBox.create(p.boxGraph,uuid,b=>b.fileName.setValue(preset.font.name)))
    const product=p.api.createInstrument(InstrumentFactories.Soundfont,{name,attachment:file})
    ;(product.instrumentBox as SoundfontDeviceBox).presetIndex.setValue(preset.index)
    return product
}

export function applySampledInstrument(p:Project,unit:AudioUnitBox,preset:FluidPreset,name=preset.name){
    const box=setUnitSoundfont(p,unit,preset.font)
    box.presetIndex.setValue(preset.index)
    box.label.setValue(name)
}
function resolve(banks:Bank[],patch:Patch){
    for(const bank of banks){
        const preset=bank.presets.find(p=>p.bank===(patch.isDrum?128:0)&&p.program===patch.program)
        if(preset)return {bank,index:preset.index}
    }
    return undefined
}

export function transcribedVoices(p:Project,start:number,end:number,tracks:Transcription[]):Voice[]{
    const origin=p.tempoMap.ppqnToSeconds(start)
    const toTick=(seconds:number)=>Math.round(p.tempoMap.secondsToPPQN(origin+seconds))-start
    return tracks.map(({program,isDrum,name,notes})=>{
        const patch={program:Number.isInteger(program)&&program>=0&&program<128?program:0,isDrum:!!isDrum}
        return {...patch,name:name||instrumentPreset(patch).name,systemTitle:name||undefined,notes:notes.flatMap(n=>{
            if(!Number.isInteger(n.pitch)||n.pitch<0||n.pitch>127||!Number.isFinite(n.start)||!Number.isFinite(n.duration)||
                n.duration<=0||!Number.isFinite(n.velocity))throw Error('转录包含无效音符，请重试。')
            const position=Math.max(0,toTick(n.start))
            const limit=Math.min(end-start,Math.max(position+1,toTick(n.start+n.duration)))
            return limit>position?[{position,duration:limit-position,pitch:n.pitch,velocity:Math.max(1,Math.min(127,n.velocity))/127}]:[]
        })}
    }).filter(v=>v.notes.length>0)
}

export async function insertVoices(service:StudioService,p:Project,voices:Voice[],start:number,duration:number,anchor?:AudioUnitBox,check?:()=>void){
    if(!voices.length)throw Error('未识别到可写入的音符。')
    if(voices.length>128||!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(duration)||duration<1||start+duration>0x7fffffff)
        throw Error('声部过多或超出时间线范围，请缩短后重试。')
    const banks=activeBanks(p)
    const needed=new Map<string,FluidPreset>()
    const patches=voices.map(v=>{
        const custom=resolve(banks,v)
        if(custom)return custom
        const preset=instrumentPreset(v)
        needed.set(preset.font.uuid,preset)
        return {bank:{uuid:UUID.parse(preset.font.uuid),name:preset.font.name},index:preset.index}
    })
    await Promise.all([...needed.values()].map(({font})=>loadInstrument(p,font)))
    check?.()
    if(!service.hasProfile||service.project!==p||anchor&&!anchor.isAttached())throw Error('工程或参考轨道已变化，请重新选择。')
    return p.editing.modify(()=>{
        const inserted=voices.map((voice,i)=>{
            const {bank,index}=patches[i], {name,program,isDrum}=voice
            const file=p.boxGraph.findBox<SoundfontFileBox>(bank.uuid).unwrapOrElse(()=>
                SoundfontFileBox.create(p.boxGraph,bank.uuid,b=>b.fileName.setValue(bank.name)))
            const {audioUnitBox:unit,instrumentBox,trackBox}=p.api.createInstrument(InstrumentFactories.Soundfont,{name,attachment:file})
            ;(instrumentBox as SoundfontDeviceBox).presetIndex.setValue(index)
            setMidiTrackName(unit,name)
            MetaData.store(unit,{program,isDrum},gmKey)
            assignStudioTint(p,unit)
            if(anchor)p.api.placeAudioUnit(unit,anchor.index.getValue()+i+1)
            const region=p.api.createNoteRegion({trackBox,position:start,duration,name})
            if(voice.systemTitle){
                markSystemTrack(p,UUID.toString(trackBox.address.uuid),voice.systemTitle,instrumentBox.label.getValue(),name)
                markSystemTrack(p,UUID.toString(region.address.uuid),voice.systemTitle,name,name)
            }
            for(const note of voice.notes)p.api.createNoteEvent({owner:region,...note})
            const length=p.timelineBox.durationInPulses
            if(i===0&&length.getValue()<start+duration)length.setValue(start+duration)
            return region
        })
        const first=p.boxAdapters.adapterFor(inserted[0],NoteRegionBoxAdapter)
        p.regionSelection.deselectAll()
        p.regionSelection.select(first)
        p.timelineFocus.focusRegion(first)
        return UUID.toString(first.uuid)
    },true).unwrap()
}

export async function autoMatchInstrument(p:Project,unit:AudioUnitBox,name:string,check:()=>void){
    const meta=MetaData.read(unit,gmKey)
    const patch=meta&&typeof meta==='object'&&!Array.isArray(meta)&&typeof meta.program==='number'
        ?{program:meta.program,isDrum:!!meta.isDrum}:guessInstrument(name)
    if(!patch)throw Error('未找到乐器信息。可先把 MIDI 轨命名为「贝斯」「钢琴」等乐器名。')
    const preset=instrumentPreset(patch)
    await loadInstrument(p,preset.font)
    check()
    if(!unit.isAttached())throw Error('目标轨道已移除。')
    p.editing.modify(()=>{
        applySampledInstrument(p,unit,preset,name)
        setMidiTrackName(unit,name)
    },true)
    return preset.name
}
