import {airSpecForTag,airLabel} from './airwindows-spec.mjs'

// Deliberately opt in to each native box type. New plug-ins, code-bearing
// devices, external MIDI outputs and user/session data are not portable here.
const supported = new Set((
    'RootBox UserInterfaceBox MetaDataBox TimelineBox TrackBox NoteEventBox NoteEventRepeatBox NoteEventCollectionBox '+
    'NoteRegionBox NoteClipBox ValueEventBox ValueEventCollectionBox ValueEventCurveBox ValueRegionBox ValueClipBox '+
    'SignatureEventBox AudioRegionBox AudioClipBox AudioPitchStretchBox AudioTimeStretchBox AudioSignalsmithBox '+
    'TransientMarkerBox WarpMarkerBox MarkerBox AudioFileBox SoundfontFileBox AudioUnitBox AudioBusBox AuxSendBox '+
    'GrooveShuffleBox LfoModulatorBox StepsModulatorBox MacroModulatorBox RandomModulatorBox ModulationBox '+
    'DeviceInterfaceKnobBox StereoToolDeviceBox MaximizerDeviceBox CompressorDeviceBox GateDeviceBox DelayDeviceBox '+
    'AutotuneDeviceBox CrusherDeviceBox DattorroReverbDeviceBox ConvolverDeviceBox VelocityDeviceBox FoldDeviceBox '+
    'TidalDeviceBox RevampDeviceBox ReverbDeviceBox VaporisateurDeviceBox SoundfontDeviceBox NeonDeviceBox '+
    'TubularDeviceBox NanoDeviceBox PlayfieldDeviceBox PlayfieldSampleBox TapeDeviceBox ArpeggioDeviceBox PitchDeviceBox '+
    'ZeitgeistDeviceBox VocoderDeviceBox WaveshaperDeviceBox CubedDeviceBox NoopInstrumentBox InstrumentCompositeBox '+
    'InstrumentCompositeCellBox AudioEffectCompositeBox AudioEffectCompositeCellBox StereoCompositeBox FrequencySplitBox '+
    'AudioSinkDeviceBox ModularBox ModularDeviceBox ModuleConnectionBox ModularAudioInputBox ModularAudioOutputBox '+
    'ModuleDelayBox ModuleMultiplierBox ModuleGainBox WerkstattDeviceBox WerkstattParameterBox'
).split(' '))

const origins=new Set([
    'flowtu:workbench:key','flowtu:timeline:firstDownbeat','flowtu:timeline:Arrangement:v1','flowtu:timeline:Chords:v1',
    'flowtu:overlap-lane','flowtu:crossfades:v1','flowtu:slip-guard-v1','flowtu:instrument:gm:v1','flowtu:midi-track-name',
    'flowtu:device-color:v1','flowtu:fx-bypass:v1','flowtu:fx-compare:v1','flowtu:producer:fx:v1',
    'flowtu:track-folders:v1','flowtu:routing-position:v1','flowtu:export-work-area:v1','flowtu:simple-loop:v1'
])
export const portableOrigin=origin=>origins.has(origin)
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
function check(ok){
    if(!ok)throw Error('工程包含不支持的设备、私密数据或无效参数。')
}
function safeText(text){
    check(!/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]|(?:https?|file|blob|javascript|data|opfs):|(?:sk[-_]|op_|AIza)[A-Za-z0-9_-]{14,}|Bearer\s+\S+|-----BEGIN|\/(?:Users|home)\/|[A-Z]:\\|<\s*\/?\s*[a-z]/i.test(text))
}
function values(value,depth=0,meta=false){
    check(depth<12)
    if(typeof value==='string'){check(value.length<=4096);safeText(value);return}
    if(value===null||typeof value==='boolean')return
    if(typeof value==='number'){check(Number.isFinite(value)&&Math.abs(value)<=0xffffffff);return}
    if(Array.isArray(value)){check(value.length<=32768);for(const item of value)values(item,depth+1,meta);return}
    check(record(value))
    for(const [key,v] of Object.entries(value)){
        if(meta){
            check(key.length<=128&&!/^(?:__proto__|constructor|prototype|prompt|signature|token|api[_-]?key|secret|lyrics|password)$/i.test(key))
            safeText(key)
        }else check(/^\d{1,5}$/.test(key))
        values(v,depth+1,meta)
    }
}

export function validateTemplateManifest(manifest){
    check(record(manifest)&&manifest.format==='flowtu-project-v1'&&record(manifest.boxes)&&Object.keys(manifest).length===2)
    const entries=Object.entries(manifest.boxes),resources=[],counts=new Map()
    check(entries.length<=120000)
    const banks=new Map()
    // Accept only our exact static markers, never a script header/body or an
    // extra field alias. Parameters may precede their owning device in the file.
    for(const [id,box] of entries)if(box?.name==='WerkstattDeviceBox'){
        const f=box.fields,spec=airSpecForTag(f?.[10])
        check(spec && Object.keys(f).join(',')==='1,2,3,4,5,10' && typeof f[1]==='string' &&
            Number.isInteger(f[2]) && typeof f[3]==='string' && typeof f[4]==='boolean' && typeof f[5]==='boolean')
        banks.set(id+'/11',{spec,seen:new Set()})
    }
    for(const [id,box] of entries){
        check(uuid.test(id)&&record(box)&&Object.keys(box).length===2&&supported.has(box.name)&&record(box.fields))
        const {name,fields:f}=box
        counts.set(name,(counts.get(name)||0)+1)
        if(name==='MetaDataBox'){
            check(Object.keys(f).length===3&&uuid.test(f[1])&&portableOrigin(f[2])&&typeof f[3]==='string'&&f[3].length<=524288)
            values(JSON.parse(f[3]),0,true)
        }else values(f)
        if(name==='WerkstattParameterBox'){
            const bank=banks.get(f[1])
            check(bank && Object.keys(f).join(',')==='1,2,3,4,5' && Number.isInteger(f[3]))
            const {spec,seen}=bank,i=f[3]-spec.base
            check(i>=0 && i<spec.keys.length && !seen.has(i) && f[2]===airLabel(spec.keys[i]) &&
                Number.isFinite(f[4]) && f[4]>=0 && f[4]<=1 && f[5]===Math.fround(spec.initial[i]))
            seen.add(i)
        }
        if(name==='AudioFileBox')resources.push('samples/'+id+'.wav')
        if(name==='SoundfontFileBox')resources.push('soundfonts/'+id+'.sf2')
        if(name==='RootBox')check(!f[101]&&!f[100])
        if(name==='AudioUnitBox')check(!f[26])
        if(name==='UserInterfaceBox')check(!f[21]&&!f[22]&&!f[23])
        if(name==='SignatureEventBox')check(Number.isInteger(f[21])&&f[21]>=1&&f[21]<=32&&[1,2,4,8,16,32].includes(f[22]))
        if(name==='TimelineBox'&&f[31]!==undefined)check(f[31]>=30&&f[31]<=1000)
        if(name==='TimelineBox'&&f[10]!==undefined){
            const signature=f[10]
            check(record(signature)&&Number.isInteger(signature[1])&&signature[1]>=1&&signature[1]<=32&&
                [1,2,4,8,16,32].includes(signature[2]))
        }
        if(name==='AudioRegionBox'||name==='NoteRegionBox'||name==='ValueRegionBox'){
            // A zero-length region passes the native field clamp but breaks
            // track validation when attached to the live transport.
            check(Number.isFinite(f[11])&&f[11]>0&&Number.isInteger(f[10]))
        }
    }
    for(const {spec,seen} of banks.values())check(seen.size===spec.keys.length)
    for(const name of ['RootBox','UserInterfaceBox','TimelineBox'])check(counts.get(name)===1)
    for(const name of ['AudioBusBox','AudioUnitBox'])check(counts.has(name)&&counts.get(name)<=512)
    check(resources.length<=512)
    return resources
}

// SF2 is data only. Reject compressed samples, unknown containers, malformed
// chunk lengths and out-of-range sample offsets before invoking the SF2 reader.
export function checkFont(data){
    const view=new DataView(data.buffer,data.byteOffset,data.length)
    const size=(at)=>view.getUint32(at,true)
    const tag=(at)=>String.fromCharCode(...data.subarray(at,at+4))
    const widths={phdr:38,pbag:4,pmod:10,pgen:4,inst:22,ibag:4,imod:10,igen:4,shdr:46}
    check(tag(0)==='RIFF'&&size(4)+8===data.length&&tag(8)==='sfbk')
    let pos=12,samples=0
    const chunks=new Set()
    for(const list of ['INFO','sdta','pdta']){
        check(tag(pos)==='LIST'&&tag(pos+8)===list)
        const end=pos+8+size(pos+4)
        check(end<=data.length)
        pos+=12
        while(pos<end){
            const name=tag(pos),length=size(pos+4)
            pos+=8
            check(pos+length<=end&&!chunks.has(name))
            chunks.add(name)
            if(list==='INFO')check(length<=65536)
            if(list==='sdta'){
                check(name==='smpl'||name==='sm24')
                if(name==='smpl'){check(length%2===0&&tag(pos)!=='OggS');samples=length/2}
            }
            if(list==='pdta'){
                const width=widths[name]
                check(width&&length%width===0&&length/width<=65536)
                if(name==='shdr')for(let at=pos;at<pos+length-width;at+=width)
                    check(size(at+20)<=size(at+24)&&size(at+24)<=samples)
            }
            pos+=length+(length%2)
        }
        check(pos===end)
    }
    check(pos===data.length&&samples>0&&Object.keys(widths).every(k=>chunks.has(k)))
}

