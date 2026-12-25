import {UUID} from '@opendaw/lib-std'
import {optimizeUpdates,type Update} from '@opendaw/lib-box'
import {MetaData,TrackType,type AudioUnitBoxAdapter} from '@opendaw/studio-adapters'
import {CompressorDeviceBox,ReverbDeviceBox,RevampDeviceBox,DelayDeviceBox,MaximizerDeviceBox,WerkstattDeviceBox} from '@opendaw/studio-boxes'
import {EffectFactories,type Project} from '@opendaw/studio-core'
import {readFolders,folderOrigin,isColor} from './folder-tree'
import {clearTrackLabel,displayNames} from './NightFerryLabels'
import {setMidiTrackName,studioTrackName} from './track-name'
import {liteTracks} from './lite-track-edit'
import {mixSnapshot} from './StudioMixPlan'
import {createStudioMidi,type StudioMidiModel} from './StudioMidi'
import {validateProducerChannel,writeProducerChannel,type ProducerChannelStep} from './ProducerChannels'
import type {SimpleSelection} from './simple-types'
import {caption} from './workbench-copy'
import {airParamName} from './AirwindowsLabels'
import {airNames,airSpecs,airwindowsControls,airwindowsId,insertAirwindowsBox,type AirId} from './Airwindows'
import {controlRange,localIntent} from './control/ControlRange'
import {controlCatalog,controlEdit,draw,type Prepared} from './control/ControlCatalog'

type Row=ReturnType<typeof liteTracks>[number]
type AirStep={op:AirId;instance:number;enabled:boolean|null;params:{key:string,value:number}[]}
type AirEdit={step:AirStep;device?:WerkstattDeviceBox}
type Changes=Omit<ProducerChannelStep,'trackId'>&{
    rename?:string;color?:string;delay?:{wet:number,feedback:number};maximizer?:{threshold:number}
    air?:AirEdit[]
}
type Tool={track:number}&(
    AirStep|
    {op:'ramp';field:'volume'|'panning';from:number;to:number}|
    {op:'control';ref:string;value:number}|{op:'controlRamp';ref:string;from:number;to:number}|
    {op:'volume'|'panning',value:number}|{op:'mute'|'solo',value:boolean}|
    {op:'rename',name:string}|{op:'color',hex:string}|
    {[K in 'eq'|'compressor'|'reverb'|'maximizer'|'delay']:{op:K}&NonNullable<Changes[K]>}['eq'|'compressor'|'reverb'|'maximizer'|'delay'])
export type DawPlan={kind:'tools';steps:(Tool|({op:'midi'}&StudioMidiModel))[]}

const owner='flowtu:producer:fx:v1'
const invalid='请检查混音参数和效果器设置。'
const stale='工程或选区已变化，请核对后再创建。'
const fxNames={eq:'EQ',compressor:'Compressor',reverb:'Reverb',delay:'Delay',maximizer:'Maximizer'}
const round=(n:number)=>Number(n.toFixed(3))

const isTrim=(key:string)=>key==='input'||key==='output'
const airWireValue=(key:string,x:number)=>round(isTrim(key)?(x-.5)*24:key==='sense'?Number(x>.49999):x*100)
const airNativeValue=(key:string,x:number)=>isTrim(key)?x/24+.5:key==='sense'?x:x/100

// Include manual inserts, ordered like the rack. Box references stay in this
// browser so a changed chain cannot retarget a request while the model runs.
function readAir(box:AudioUnitBoxAdapter['box']){
    const counts=new Map<AirId,number>()
    return box.audioEffects.pointerHub.incoming().map(p=>p.box)
        .filter(d=>d instanceof WerkstattDeviceBox)
        .sort((a,b)=>a.index.getValue()-b.index.getValue())
        .flatMap(device=>{
            const op=airwindowsId(device)
            if(!op)return []
            const instance=(counts.get(op)??0)+1
            counts.set(op,instance)
            const params=Object.fromEntries(airwindowsControls(device).map(({key,value})=>[key,airWireValue(key,value.getValue())]))
            return [{device,state:{op,instance,enabled:device.enabled.getValue(),params}}]
        })
}

// A model must not silently pick copy #1 when several inserts have the same
// name. Exclude track numbers before checking the requested effect ordinal.
function explicitCopy(prompt:string,instance:number){
    if(instance<1)return false
    const names=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth']
    const cn='一二三四五六七八九十'[instance-1]
    const en=names[instance-1]
    const rest=prompt.split(/[,，。;；]/).filter(part=>!/不动|不变|别改|不要改|保持原|untouched|unchanged|do not change/i.test(part)).join(' ')
        .replace(/第?\s*[0-9一二三四五六七八九十]+\s*(?:到|至|[-~–—])\s*第?\s*[0-9一二三四五六七八九十]+\s*小节/gi,'')
        .replace(/第\s*[0-9一二三四五六七八九十]+\s*(?:小节|拍|秒)/gi,'')
        .replace(/\bbars?\s*#?\d+\b/gi,'')
        .replace(/第\s*[0-9一二三四五六七八九十]+\s*(?:条|个)?(?:音)?轨/gi,'')
        .replace(/\b(?:track|channel|pista|faixa)\s*#?\s*\d+\b/gi,'')
        .replace(/\b\w+\s+(?:track|channel)\b/gi,'')
    const refs=[`#\\s*${instance}\\b`,`第\\s*${instance}(?!\\d)`,`\\b${instance}(?:st|nd|rd|th)\\b`]
    if(cn)refs.push(`第\\s*${cn}(?![一二三四五六七八九十])`)
    if(en)refs.push(`\\b${en}\\b`)
    return new RegExp(refs.join('|'),'i').test(rest)
}

function prepareAir(step:AirStep,chain:ReturnType<typeof readAir>,prompt:string):AirEdit{
    const {op,instance,enabled,params}=step
    const same=chain.filter(d=>d.state.op===op)
    if(!Number.isInteger(instance)||instance< -1||instance>same.length||
        enabled!==null&&typeof enabled!=='boolean'||!Array.isArray(params)||
        new Set(params.map(p=>p.key)).size!==params.length||
        params.some(({key,value})=>!airSpecs[op].keys.includes(key)||!Number.isFinite(value)||
            (isTrim(key)?Math.abs(value)>12:key==='sense'?value!==0&&value!==1:value<0||value>100)))throw Error(invalid)
    if(instance===-1&&same.length&&!/再(?:加|挂|插|来|添)|另(?:加|挂|插|一)|额外|多加|another|additional|extra|new (?:copy|instance)|追加|추가/i.test(prompt))throw Error(invalid)
    if(same.length>1&&instance!==-1&&!explicitCopy(prompt,instance))throw Error(invalid)
    const device=instance<0?undefined:same[(instance||1)-1]?.device
    if(!device&&enabled===false)throw Error(invalid)
    return {step,device}
}

// Do not send every track title to a remote model. Only echo titles the user
// already typed. The local table binds numbers to native units across the call.
function effects(box:AudioUnitBoxAdapter['box']){
    const devices=box.audioEffects.pointerHub.incoming().map(p=>p.box).filter(d=>
        (d instanceof RevampDeviceBox||d instanceof CompressorDeviceBox||d instanceof ReverbDeviceBox||
            d instanceof DelayDeviceBox||d instanceof MaximizerDeviceBox)&&MetaData.read(d,owner)===true)
    return {
        eq:devices.find(d=>d instanceof RevampDeviceBox),compressor:devices.find(d=>d instanceof CompressorDeviceBox),
        reverb:devices.find(d=>d instanceof ReverbDeviceBox),delay:devices.find(d=>d instanceof DelayDeviceBox),
        maximizer:devices.find(d=>d instanceof MaximizerDeviceBox)
    }
}
function readFx(unit:AudioUnitBoxAdapter){
    const {eq,compressor:c,reverb:r,delay:d,maximizer:m}=effects(unit.box)
    return {
        eq:eq&&{hz:eq.midBell.frequency.getValue(),db:eq.midBell.gain.getValue(),q:eq.midBell.q.getValue()},
        compressor:c&&{threshold:c.threshold.getValue(),ratio:c.ratio.getValue(),attack:c.attack.getValue(),
            release:c.release.getValue(),makeup:c.makeup.getValue()},
        reverb:r&&{wet:r.wet.getValue(),decay:r.decay.getValue()},
        delay:d&&{wet:d.wet.getValue(),feedback:d.feedback.getValue()},maximizer:m&&{threshold:m.threshold.getValue()}
    }
}
export function toolSnapshot(p:Project,area:SimpleSelection,prompt:string,local=false){
    const rows=liteTracks(p).slice(0,128),names=displayNames(p)
    const master=p.rootBoxAdapter.audioUnits.adapters().find(u=>u.isOutput)
    const channels=mixSnapshot(p,area.trackId).map(m=>m.wire)
    const air=new Map<number,ReturnType<typeof readAir>>()
    function describe(unit:AudioUnitBoxAdapter,track:number,name?:string){
        const matched=name&&name.length<=96&&prompt.toLowerCase().includes(name.toLowerCase())?name:undefined
        const chain=readAir(unit.box)
        air.set(track,chain)
        return {track,matched,air:chain.length?chain.map(d=>d.state):undefined,volume:round(Math.max(-96,unit.box.volume.getValue())),
            fx:JSON.stringify(readFx(unit),(_,v)=>typeof v==='number'?round(v):v)}
    }
    const inventory=local?[]:rows.map((r,i)=>describe(r.unit,i+1,names(r.id,r.label)))
    if(!local&&master)inventory.push(describe(master,0))
    // A tool invocation has a destination, independent of which instruments
    // provided harmony. A visible piano is not the newly requested piano.
    const selected=channels.find(c=>c.selected)
    const ids=Array.from(prompt.matchAll(/(?:第\s*(\d+)\s*(?:条|个)?(?:音)?轨|\btrack\s*#?(\d+)\b)/gi),m=>Number(m[1]??m[2]))
    const multi=/其他轨|全[部轨]|所有轨|原(?:来的?)?(?:音)?轨|已有轨|主输出|母线|master|other tracks|existing track|original track/i.test(prompt)
    const single=/选中(?:的)?(?:音)?轨|当前(?:的)?(?:音)?轨|这(?:条|个)(?:音)?轨|selected (?:channel|track)|this track|pista seleccionada|faixa selecionada|選択トラック|선택 트랙/i.test(prompt)
    const destination=local||multi||ids.length>1?undefined:wantsMidiWrite(prompt)?ids.length?undefined:-1:
        (single||/选区|这段|(?:this |the )?selection/i.test(prompt)&&!inventory.some(c=>c.matched))&&!ids.length?selected?.track:undefined
    const range=controlRange(p,area,prompt)
    const wanted=[...ids,...inventory.filter(c=>c.matched).map(c=>c.track)]
    if(selected)wanted.push(selected.track)
    if(master&&/母线|主输出|master/i.test(prompt))wanted.unshift(0)
    const tracks=Array.from(new Set([...wanted,...inventory.map(c=>c.track)]))
    const targets=tracks.flatMap(track=>{
        const unit=track===0?master:rows[track-1]?.unit
        return unit&&(destination===undefined||destination===track)?[{unit,track}]:[]
    })
    const {controls,bindings}=controlCatalog(p,local?[]:targets)
    return {rows,master,channels,inventory,destination,air,controls,bindings,range}
}

export function wantsMidiWrite(s:string){
    return !/自动化|automation/i.test(s)&&/midi|音符|钢琴卷帘/i.test(s)&&
        /写|编(?:曲|配)|加.{0,12}(?:小节|midi|音符)|创作|来一|生成|做.{0,12}(?:小节|midi|音符)|配一|新建|create|write|add.{0,14}(?:bars|midi|notes)|compose|generate|make|compon|crear|escrev|作曲|作成|書い|작성|만들/i.test(s)&&
        !/如何|怎么|[?？]|转(?:成|为|换为)?\s*midi|to midi|提取|渲染|render|export|导出|不要|不用|别|do not|don't/i.test(s)
}
export function wantsDawTools(s:string){
    if(/(?:写|来|生成|创作|做)(?:一首|首|一段).{0,12}(?:歌|音乐|配乐|音频)|(?:生成|生成一段|创作).{0,8}(?:吉他|乐器|人声)(?!.*midi)/i.test(s)&&!wantsMidiWrite(s))return false
    if(/^(?:请|帮我|请帮我)?(?:不要|不用|别|无需|不需要|do not|don't)|先听|听一下|听完|自动混音|auto.?mix|重绘|分轨|拆分|转成音频|render|audio to midi/i.test(s))return false
    if(/自动化|渐强|渐弱|渐变|淡入|淡出|声像|音量|推子|包络|压缩比|阈值|门限|截止频率|共振|振荡器|波形|起音|释音|衰减时间|合成器参数|乐器参数|效果器参数|滤波器|旋钮|调制深度|压缩器|混响发送|颤音|泛音|失真度|门噪|\b(?:automation|ramp|crescendo|decrescendo|pan|panning|volume|cutoff|resonance|oscillator|waveform|threshold|ratio|attack|release|decay|sustain|lfo|vaporisateur|tubular|neon|arpeggio|revamp|crusher|gate|stereo ?tool|vocoder|waveshaper|dattorro|autotune|velocity|neural ?amp|convolver|tune|glide|unison|saturation|feedback|detune|envelope)\b/i.test(s))return true
    if(/(?:只|仅)(?:在|改|处理)?(?:这段|选区)|only (?:in )?(?:this |the )?selection/i.test(s))return false
    if(/air\s*windows|de\s*bess|to\s*tape\s*6|clip\s*only\s*2|de[- ]?ess|tape saturation|\bclipper\b|去齿音|消齿音|齿音消除|磁带饱和|削波器|旁通|旁路|干湿比|差值监听|低频隆起|抖晃|输入增益|输出增益|\bbypass\b|listen\s*Δ/i.test(s))return true
    if(/(?:强度|锐度|深度|滤波|柔化|\b(?:head\s*bump|flutter|soften|intense|intensity|sharp(?:ness)?|depth|filter|sense|mix|input|output|dry\s*\/\s*wet)\b).{0,24}(?:\d|on\b|off\b|开启|关闭|调高|调低|增加|减少)/i.test(s))return true
    return /改名|重命名|取名|命名|命个名|轨名|名字|改叫|轨.{0,8}(?:叫做|改为|改成|换成|叫)|颜色|色彩|换色|染色|推子|声像|静音|独奏(?!曲|轨|乐器)|音量|分贝|[+-]?\d+\s*db|压缩器?|均衡|混响|延时器|延迟器?|限幅|最大化器|挂.{0,5}效果|插入效果|(?:调整?|改|拉|降|升).{0,5}(?:低|高|大|小|左|右).{0,6}轨|rename|colou?r|fader|panning|compressor|reverb|limiter|maximizer|equalizer|\b(?:pan|volume|mute|unmute|solo|eq|delay|fx)\b|renombrar|renomear|compresor|compressão|volumen|リネーム|トラック名|音量|コンプ|이름|볼륨|컴프레서/i.test(s)
}

function write(p:Project,box:AudioUnitBoxAdapter['box'],row:Row|undefined,c:Changes,newId?:string){
    const {rename,color,delay,maximizer,air,...common}=c
    if(rename&&(row||newId)){
        clearTrackLabel(p,newId??row!.id)
        if(newId||row?.track.type===TrackType.Notes)setMidiTrackName(box,rename)
        else row!.unit.input.label=rename
    }
    if(color){
        const state=readFolders(p)
        state.colors[UUID.toString(box.address.uuid)]=color
        MetaData.store(p.rootBox,state,folderOrigin)
    }
    if(Object.keys(common).length)writeProducerChannel(p,box,{trackId:row?.id??'',...common})
    if(delay){
        const d=effects(box).delay??p.api.insertEffect(box.audioEffects,EffectFactories.Delay)
        if(!(d instanceof DelayDeviceBox))throw Error(invalid)
        MetaData.store(d,true,owner)
        d.enabled.setValue(true);d.dry.setValue(0);d.wet.setValue(delay.wet);d.feedback.setValue(delay.feedback)
    }
    if(maximizer){
        const d=effects(box).maximizer??p.api.insertEffect(box.audioEffects,EffectFactories.Maximizer)
        if(!(d instanceof MaximizerDeviceBox))throw Error(invalid)
        MetaData.store(d,true,owner)
        d.enabled.setValue(true);d.threshold.setValue(maximizer.threshold)
    }
    for(const edit of air??[]){
        const {op,enabled,params}=edit.step
        const device=edit.device??=insertAirwindowsBox(p,box,op)
        const controls=airwindowsControls(device)
        for(const {key,value} of params){
            const control=controls.find(c=>c.key===key)
            if(!control)throw Error(invalid)
            control.value.setValue(airNativeValue(key,value))
        }
        if(enabled!==null)device.enabled.setValue(enabled)
    }
}

// The chat receipt is built from committed native state, never model prose.
function receipt(p:Project,unit:AudioUnitBoxAdapter,row:Row|undefined,c:Changes){
    const name=row?displayNames(p)(row.id,studioTrackName(unit,row.track.type)):'Master'
    const fx=readFx(unit),box=unit.box,parts:string[]=[]
    if(c.color)parts.push(readFolders(p).colors[UUID.toString(unit.uuid)])
    if(c.volume!==undefined)parts.push(round(box.volume.getValue())+' dB')
    if(c.panning!==undefined){
        const n=Math.round(100*box.panning.getValue())
        parts.push(n===0?'C':(n<0?'L':'R')+Math.abs(n)+'%')
    }
    if(c.mute!==undefined)parts.push('M '+(box.mute.getValue()?'✓':'–'))
    if(c.solo!==undefined)parts.push('S '+(box.solo.getValue()?'✓':'–'))
    for(const key of Object.keys(fxNames) as (keyof typeof fxNames)[]){
        if(!c[key])continue
        const v=fx[key]
        parts.push(fxNames[key]+' '+(!v?'?':'hz' in v?round(v.hz)+' Hz '+round(v.db)+' dB':
            'wet' in v?round(v.wet)+' dB':'ratio' in v?
                round(v.threshold)+' dB · '+round(v.ratio)+':1 · Attack '+round(v.attack)+' ms · Release '+round(v.release)+' ms · Makeup '+round(v.makeup)+' dB':
                round(v.threshold)+' dB'))
    }
    if(c.air){
        const chain=readAir(box)
        for(const {step,device} of c.air){
            const state=chain.find(d=>d.device===device)?.state
            if(!device||!state)throw Error(stale)
            const values=airwindowsControls(device).filter(({key})=>!step.params.length||step.params.some(p=>p.key===key))
                .map(({key,label})=>airParamName(key,label)+' '+state.params[key]+(isTrim(key)?' dB':key==='sense'?'':'%'))
            parts.push([airNames[state.op]+' #'+state.instance,state.enabled?'ON':caption('旁通'),...values].join(' '))
        }
    }
    return [name,...parts].join(' · ')
}

export function applyDawTools(p:Project,snapshot:ReturnType<typeof toolSnapshot>,plan:DawPlan,area:SimpleSelection,
    prompt:string,valid:()=>boolean){
    const fail=():never=>{throw Error(invalid)}
    if(!Array.isArray(plan.steps)||!plan.steps.length||plan.steps.length>128)fail()
    const changes=new Map<number,Changes>(),fresh=liteTracks(p),used=new Set<AudioUnitBoxAdapter>()
    const {range}=snapshot
    if(JSON.stringify(range)!==JSON.stringify(controlRange(p,area,prompt)))throw Error(stale)
    const prepared=new Map<number,Prepared[]>(),keys=new Set<string>()
    const timeLimited=localIntent(prompt)&&!wantsMidiWrite(prompt)
    const rampIntent=/渐强|渐弱|渐变|淡入|淡出|\b(?:ramp|crescendo|decrescendo|fade)\b/i.test(prompt)
    let score:StudioMidiModel|undefined
    for(const s of plan.steps){
        if(s.op==='midi'){
            if(score||!wantsMidiWrite(prompt))fail()
            score=s
            continue
        }
        const t=snapshot.destination??s.track
        if(!Number.isInteger(t)||t< -1||t>snapshot.rows.length||!t&&['rename','color','panning','solo','mute'].includes(s.op))fail()
        const c=changes.get(t)??{}
        const unit=t===0?snapshot.master:snapshot.rows[t-1]?.unit
        const native=s.op==='control'||s.op==='controlRamp'
        const channel=s.op==='volume'||s.op==='panning'
        const key=t+'/'+(native?s.ref:s.op==='ramp'?s.field:s.op)
        if((native||channel||s.op==='ramp')&&keys.has(key))fail()
        keys.add(key)
        if(t>=0&&timeLimited&&!range&&s.op!=='rename'&&s.op!=='color')
            throw Error('请先划选时间范围，或写明起止小节，例如「第 1 到第 2 小节」。')
        if(native||s.op==='ramp'||t>=0&&range&&channel){
            if(!unit||s.track!==t||t===-1)throw Error(stale)
            const items=prepared.get(t)??[]
            if(native){
                const binding=snapshot.bindings.get(s.ref)
                if(!binding||binding.device.track!==t||binding.unit!==unit)throw Error(stale)
                if(binding.device.instances>1&&!explicitCopy(prompt,binding.device.instance))
                    throw Error('同名设备有多台，请明确第几台。')
                if(s.op==='controlRamp'&&!range)throw Error('请先划选时间范围，或写明起止小节。')
                items.push(controlEdit(p,unit,binding,range,s.op==='control'?s.value:s.from,s.op==='control'?s.value:s.to))
            }else{
                const field=s.op==='ramp'?s.field:s.op
                if(!range||field!=='volume'&&field!=='panning'||!t&&field==='panning')
                    throw Error('请先划选时间范围，或写明起止小节。')
                if(s.op!=='ramp'&&rampIntent)throw Error('渐变需要指定起点和终点，请重新提交。')
                const param=unit.namedParameter[field]
                items.push(draw(p,unit,param,range,s.op==='ramp'?s.from:s.value,s.op==='ramp'?s.to:s.value,
                    field==='volume'?'音量':'声像'))
            }
            prepared.set(t,items)
            changes.set(t,c)
            continue
        }
        if(t>=0&&range&&s.op!=='rename'&&s.op!=='color')
            throw Error('此操作会影响整轨。请取消时间选区后再试。')

        if(Object.hasOwn(c,s.op))fail()
        switch(s.op){
            case 'rename':
                if(!s.name.trim()||s.name.length>96||/[\p{Cc}\p{Cf}]/u.test(s.name))fail()
                c.rename=s.name.trim();break
            case 'color':if(!isColor(s.hex))fail();c.color=s.hex;break
            case 'mute':case 'solo':case 'volume':case 'panning':
                Object.assign(c,{[s.op]:s.value});break
            case 'eq':case 'reverb':case 'compressor':case 'delay':case 'maximizer':{
                const expected=s.op==='eq'?'Revamp':fxNames[s.op]
                const matches=unit?.audioEffects.unwrapOrUndefined()?.adapters().filter(d=>d.box.name===expected+'DeviceBox')??[]
                if(matches.length>1||matches.length===1&&unit&&effects(unit.box)[s.op]!==matches[0].box)
                    throw Error('请按已有设备的具体参数调整，或明确同名设备的序号。')
                const {op,track,...v}=s
                Object.assign(c,{[op]:v});break
            }
            case 'debess':case 'totape6':case 'cliponly2':{
                if(c.air?.some(e=>e.step.op===s.op))fail()
                c.air??=[]
                c.air.push(prepareAir(s,snapshot.air.get(t)??[],prompt))
                break
            }
            default:fail()
        }
        changes.set(t,c)
    }
    if(!score&&(changes.has(-1)||wantsMidiWrite(prompt)))fail()
    for(const [t,c] of changes){
        const {delay,maximizer,rename,color,air,...common}=c
        if(Object.keys(common).length)validateProducerChannel({trackId:'',...common})
        if(delay&&!(delay.wet>=-60&&delay.wet<=0&&delay.feedback>=0&&delay.feedback<=.8)||
           maximizer&&!(maximizer.threshold>=-24&&maximizer.threshold<=0))fail()
        if(t===-1)continue
        const row=snapshot.rows[t-1],unit=t===0?snapshot.master:row.unit
        if(!unit||!unit.box.isAttached()||used.has(unit)||p.audioUnitFreeze.isFrozen(unit)||
            row&&fresh[t-1]?.id!==row.id)throw Error(stale)
        if(prepared.has(t)&&(c.compressor||c.reverb||c.delay||c.eq||c.maximizer))fail()
        if(air){
            const before=snapshot.air.get(t),now=readAir(unit.box)
            if(!before||before.length!==now.length||now.some(({device,state},i)=>device!==before[i].device||
                JSON.stringify(state)!==JSON.stringify(before[i].state)))throw Error(stale)
        }
        used.add(unit)
    }
    if(!valid()||p.isRecording()||p.boxGraph.inTransaction())throw Error(stale)
    const targets:{unit:AudioUnitBoxAdapter,row?:Row,c:Changes;reads?:(()=>string)[]}[]=[]
    const commit=()=>p.editing.modify(()=>{
        // New instrument adapters are indexed at commit. Configure the actual
        // box now, then look up its row only when reading the transaction back.
        const result=score?createStudioMidi(p,area,prompt,score,0,undefined,(box,id)=>{
            const c=changes.get(-1)
            if(c)write(p,box,undefined,c,id)
        }):undefined
        for(const [t,c] of changes){
            if(t===-1)continue
            const row=snapshot.rows[t-1]
            const unit=t===0?snapshot.master:row?.unit
            if(!unit)throw Error(stale)
            write(p,unit.box,row,c)
            const reads=prepared.get(t)?.map(apply=>apply())
            targets.push({unit,row,c,reads})
        }
        return {midi:result}
    },true).unwrap()
    // Unchanged parameters produce no undo entry. Avoid suggesting an undo that
    // would revert the user's previous edit instead of this request.
    const updates:Update[]=[]
    const listener=p.boxGraph.subscribeToAllUpdates({onUpdate(update){updates.push(update)}})
    let result:ReturnType<typeof commit>
    try{result=commit()}finally{listener.terminate()}
    const {midi}=result
    if(midi&&changes.has(-1)){
        const row=liteTracks(p).find(r=>r.id===midi.selection.trackId)
        if(row)targets.unshift({row,unit:row.unit,c:changes.get(-1)!})
    }
    const lines=targets.map(({unit,row,c,reads})=>['✓ '+receipt(p,unit,row,c),...(reads??[]).map(read=>read())].join(' · '))
    if(prepared.size&&range)lines.push('自动化 '+round(p.tempoMap.ppqnToSeconds(range.start))+'–'+round(p.tempoMap.ppqnToSeconds(range.end))+' s')
    const status=optimizeUpdates(updates).length?caption('可一次撤销'):'当前值已符合要求，工程没有变化。'
    return {midi,summary:[...lines,status].join('\n')}
}
