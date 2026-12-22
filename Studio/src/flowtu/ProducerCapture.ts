import {PPQN} from '@opendaw/lib-dsp'
import {Option,UUID} from '@opendaw/lib-std'
import {AudioRegionBoxAdapter,MetaData,type ExportConfiguration} from '@opendaw/studio-adapters'
import type {TrackBox} from '@opendaw/studio-boxes'
import {AudioBounce,OfflineEngineRenderer,type Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import type {SimpleSelection} from './simple-types'
import {liteTracks} from './lite-track-edit'
import {mixSnapshot} from './StudioMixPlan'
import {audioOrigin,audioOriginKey,type VoiceCheck} from './music-separation'
import {inspectMusicVoice} from './SmartVoice'
import {exportTracks,prepareExportCopy} from './work-area-render'

type Stereo = [Float32Array,Float32Array]
type Intent = {scope:'focus'|'ensemble'|'project',kind:string,protectVoice:boolean}
type Row = ReturnType<typeof liteTracks>[number]
type Clip = Row['clips'][number]
type Span = {start:number,end:number}
type Target = {from:number,channels:Stereo,index:number}
type Channel = {id:number,role:string,selected:boolean,protected:boolean,audible:boolean,editable:boolean,level?:number}
export type ProducerCapture = {
    area:SimpleSelection
    tracks:{id:string,channels:Stereo,protected:boolean}[]
    channels:Channel[]
    mix:Stereo
    focus?:Stereo
    overview:Stereo
    borders:[Stereo,Stereo]
    trackIds:string[]
    protectedIds:string[]
    bpm:number
    beats:number
    instrumental:boolean
    reference:Stereo
    context:string
}
const rate=48000
const frames=(seconds:number)=>Math.round(seconds*rate)
const stereo=(n:number):Stereo=>[new Float32Array(n),new Float32Array(n)]
const stale='工程、选区或录音状态已变化，请重新选择。'
const empty='选区内没有可听见的音乐，请检查音轨、静音和独奏。'
const vocal=/人声|主唱|伴唱|歌手|哼唱|歌声|配音|旁白|ボーカル|보컬|\b(?:vocals?|vox|singer|voice|singing|voz|voces|vozes|vocais|choir|acapella)\b/i
const fixed=(n:number)=>Math.round(n*100)/100
const overlap=(clip:Clip,range:Span)=>clip.start<range.end&&clip.end>range.start
const enabled=({region}:Clip)=>!region.mute&&region.trackBoxAdapter.unwrap().enabled.getValue()

function sourceKind(row:Row,clips:Clip[]):VoiceCheck {
    if(vocal.test(row.label))return 'vocals'
    let result:VoiceCheck='instrumental'
    for(const {region} of clips){
        if(!(region instanceof AudioRegionBoxAdapter))continue
        const file=region.optFile.unwrapOrNull()
        const origin=file?audioOrigin(MetaData.read(file.box,audioOriginKey)):undefined
        if(origin?.endsWith('-voice'))return 'vocals'
        if(!origin?.endsWith('-instrument'))result='unknown'
    }
    return clips.length?result:'unknown'
}

async function detect(audio:Stereo,signal:AbortSignal):Promise<VoiceCheck>{
    // The local detector inspects at most 14 windows per call. Cover the
    // whole clip in bounded blocks and keep uncertainty explicit.
    const size=Math.min(audio[0].length,36*rate)
    if(typeof AudioBuffer==='undefined'||size<rate*.25)return 'unknown'
    const block=new AudioBuffer({sampleRate:rate,numberOfChannels:2,length:size})
    let verdict:VoiceCheck='instrumental'
    for(let i=0;;){
        signal.throwIfAborted()
        audio.forEach((channel,c)=>block.getChannelData(c).set(channel.subarray(i,i+size)))
        const voice=await inspectMusicVoice(block,signal).catch(()=>'unknown' as const)
        signal.throwIfAborted()
        if(voice==='vocals')return voice
        if(voice==='unknown')verdict=voice
        if(i+size>=audio[0].length)return verdict
        i=Math.min(audio[0].length-size,i+size-rate)
    }
}

// A single pass retains only requested windows. Discard pre-roll in blocks,
// preserving sustained notes, automation, reverb and the project sample clock.
async function captureWindows(copy:Project,config:Option<ExportConfiguration>,targets:Target[],
    signal:AbortSignal,check:()=>void){
    check()
    const last=Math.max(...targets.map(t=>t.from+t.channels[0].length))
    const renderer=await OfflineEngineRenderer.create(copy,config,rate,signal)
    try{
        await renderer.waitForLoading()
        check()
        await renderer.play()
        const block=128*128
        for(let start=0;start<last;start+=block){
            check()
            const end=Math.min(last,start+block)
            const chunk=await renderer.step(end-start)
            for(const {from,channels,index} of targets){
                const lo=Math.max(from,start),hi=Math.min(from+channels[0].length,end)
                if(hi<=lo)continue
                for(let c=0;c<2;c++){
                    const data=chunk[2*index+c]
                    if(!data||data.length<hi-start)throw Error('工程音频渲染不完整。')
                    channels[c].set(data.subarray(lo-start,hi-start),lo-from)
                }
            }
        }
    }finally{renderer.terminate()}
    check()
}

async function mixWindows(p:Project,song:Span,area:Span,signal:AbortSignal,check:()=>void){
    const from=frames(area.start),to=frames(area.end)
    const first=Math.min(from,frames(song.start)),last=Math.max(to,frames(song.end))
    const mix=stereo(to-from)
    const borders:[Stereo,Stereo]=[stereo(Math.min(2*rate,from-first)),stereo(Math.min(2*rate,last-to))]
    const targets:Target[]=[{from,channels:mix,index:0},{from:from-borders[0][0].length,channels:borders[0],index:0},
        {from:to,channels:borders[1],index:0}]
    const size=Math.min(27*rate,last-first)
    const overview=stereo(size)
    if(size===last-first)targets.push({from:first,channels:overview,index:0})
    else{
        const part=size/3
        for(const [i,at] of [first,first+Math.floor((last-first-part)/2),last-part].entries()){
            const slice=(buffer:Float32Array)=>buffer.subarray(i*part,(i+1)*part)
            targets.push({from:at,channels:[slice(overview[0]),slice(overview[1])],index:0})
        }
    }
    const copy=p.copy()
    try{
        prepareExportCopy(copy,true)
        await captureWindows(copy,Option.None,targets,signal,check)
    }finally{copy.terminate()}
    return {mix,borders,overview}
}

// Native post-fader taps include the instrument, clip edits, track FX and
// fader, before the master. Never bake master FX into a new track that will
// pass through that same master again. Separate shared-unit lanes by pass.
async function stems(p:Project,rows:Row[],area:Span,signal:AbortSignal,check:()=>void){
    const from=frames(area.start),count=frames(area.end)-from
    const pending=new Set(rows.map(r=>r.id))
    const result=new Map<string,Stereo>()
    const units=exportTracks(p)
    while(pending.size){
        const taps:Record<string,ReturnType<typeof AudioBounce.stemConfiguration>>={}
        const active=new Set<string>(),targets:Target[]=[]
        for(const row of rows){
            if(!pending.has(row.id))continue
            const unit=UUID.toString(row.unit.uuid)
            if(taps[unit])continue
            const info=units.find(t=>t.unit===unit&&t.lanes.includes(row.id))
            if(!info)throw Error(stale)
            info.lanes.forEach(id=>active.add(id))
            taps[unit]=AudioBounce.stemConfiguration('post-fader',row.id)
            const channels=stereo(count)
            targets.push({from,channels,index:targets.length})
            result.set(row.id,channels)
            pending.delete(row.id)
            if(targets.length===8)break
        }
        const copy=p.copy()
        try{
            prepareExportCopy(copy,true)
            copy.editing.modify(()=>{
                for(const {unit,lanes} of units)if(taps[unit]){
                    for(const id of lanes)if(!active.has(id))
                        copy.boxGraph.findBox<TrackBox>(UUID.parse(id)).unwrap(stale).enabled.setValue(false)
                }
            })
            await captureWindows(copy,Option.wrap({stems:taps}),targets,signal,check)
        }finally{copy.terminate()}
    }
    return result
}

function level(audio:Stereo){
    let sum=0
    for(const channel of audio)for(let i=0;i<channel.length;i++)sum+=channel[i]*channel[i]
    if(!Number.isFinite(sum))throw Error('工程音频含无效采样。')
    return fixed(Math.max(-192,Math.min(20,10*Math.log10(sum/(audio[0].length*2)))))
}

export async function captureProducer(service:StudioService,origin:SimpleSelection,intent:Intent,
    signal:AbortSignal,progress:(message:string)=>void):Promise<ProducerCapture>{
    signal.throwIfAborted()
    if(!service.hasProfile)throw Error(stale)
    if(!Number.isFinite(origin.start)||!Number.isFinite(origin.end)||origin.start<0||origin.end<origin.start)
        throw Error('请先选择有效的工作区域。')
    const p=service.project
    const rows=liteTracks(p)
    if(rows.length>128)throw Error('制作人最多支持 128 条工程轨道。')
    const selected=rows.find(row=>origin.clipId?row.clips.some(c=>c.id===origin.clipId):row.id===origin.trackId)
    if((origin.trackId&&selected?.id!==origin.trackId)||(origin.clipId&&!selected))throw Error(stale)
    const solo=rows.some(r=>r.unit.box.solo.getValue())
    const playing=(r:Row)=>r.track.enabled.getValue()&&!r.unit.box.mute.getValue()&&
        (!solo||r.unit.box.solo.getValue())&&r.unit.box.volume.getValue()>-96
    const active=rows.filter(playing)
    const clips=active.flatMap(r=>r.clips.filter(enabled))
    if(!clips.length)throw Error(empty)
    const song=clips.reduce((span,c)=>({start:Math.min(span.start,c.start),end:Math.max(span.end,c.end)}),
        {start:Infinity,end:0})
    const anchor=selected?.clips.find(c=>c.id===origin.clipId)
    const explicit=origin.end>origin.start
    if(anchor&&(!enabled(anchor)||explicit&&!overlap(anchor,origin)))throw Error('所选片段无声或不在选区内。')
    const fallback=anchor??song
    const area:SimpleSelection={...origin,trackId:selected?.id,
        start:explicit?origin.start:fallback.start,end:explicit?origin.end:fallback.end}
    if(!explicit&&intent.kind!=='production'&&area.end-area.start>40){
        area.start=Math.max(area.start,Math.min(origin.start,area.end-40))
        area.end=area.start+40
    }
    if(!Number.isFinite(area.start)||!Number.isFinite(area.end)||area.start<0||area.end-area.start<.05)throw Error(empty)
    const first=p.tempoMap.secondsToPPQN(area.start),last=p.tempoMap.secondsToPPQN(area.end)
    const beats=(last-first)/PPQN.Quarter
    const bpm=p.tempoMap.getTempoAt(first)
    const candidates=active.filter(r=>r.clips.some(c=>enabled(c)&&overlap(c,area)))
    if(!candidates.length)throw Error(empty)
    if((area.end-area.start)*(candidates.length+5)*rate*8>240*1024*1024||beats>1024)
        throw Error('工程选区过大，请框选要处理的乐段。')
    const snapshot=mixSnapshot(p,selected?.id)
    let changed=false
    const watch=p.editing.subscribe(()=>{changed=true})
    const check=()=>{
        signal.throwIfAborted()
        if(changed||!service.hasProfile||service.project!==p||p.isRecording())throw Error(stale)
    }
    try{
        check()
        progress('正在回听选区、前后衔接及全曲…')
        const windows=await mixWindows(p,song,area,signal,check)
        if(level(windows.mix)<-90)throw Error(empty)
        progress('正在读取各轨的演奏与效果器…')
        const captured=await stems(p,candidates,area,signal,check)
        const tracks:ProducerCapture['tracks']=[],channels:Channel[]=[],trackIds:string[]=[],protectedIds:string[]=[]
        const context=[
            'Selection '+fixed(area.start)+'–'+fixed(area.end)+' s, '+fixed(bpm)+' BPM, '+p.timelineBoxAdapter.signatureTrack.signatureAt(first).join('/')+
            '. Song '+fixed(song.start)+'–'+fixed(song.end)+' s. '+(song.end-song.start>27?'Overview: beginning, middle and end.':'Overview: entire song.'),
            'Per-track audio is post-fader before master. Level is RMS dBFS. Settings by channel:'
        ]
        let instrumental=true,focus:Stereo|undefined,focusInstrumental=false
        for(const [i,row] of rows.entries()){
            check()
            const audio=captured.get(row.id)
            const wire=snapshot[i].wire
            const rms=audio?level(audio):-192
            const audible=!!audio&&rms>-96
            const occupied=row.clips.filter(c=>enabled(c)&&overlap(c,area))
            const inScope=intent.scope!=='focus'||wire.selected
            let voice=sourceKind(row,occupied)
            if(voice==='unknown'&&audio&&audible){
                progress('正在检查第 '+(i+1)+' 轨是否含有人声…')
                voice=await detect(audio,signal)
                check()
            }
            if(audible&&voice!=='instrumental')instrumental=false
            if(wire.selected&&audible){
                focus=audio
                focusInstrumental=voice==='instrumental'
            }
            // A global channel change also affects unobserved regions. Do
            // not assume they are instrumental based on a shorter audition.
            const uncertainOutside=intent.kind==='console'&&row.clips.some(c=>enabled(c)&&
                (c.start<area.start-.001||c.end>area.end+.001)&&sourceKind(row,[c])!=='instrumental')
            const protect=!inScope||intent.protectVoice&&(voice!=='instrumental'||uncertainOutside)||p.audioUnitFreeze.isFrozen(row.unit)
            const editable=audible&&!protect&&intent.kind!=='listen'
            const role=voice==='vocals'?'Vocal':wire.category
            const channel={id:i+1,role,selected:wire.selected,protected:protect,audible,editable,level:rms}
            channels.push(channel)
            if(protect)protectedIds.push(row.id)
            if(editable)trackIds.push(row.id)
            if(audible&&audio)tracks.push({id:String(i+1),channels:audio,protected:protect})
            const fx=row.unit.audioEffects.mapOr(chain=>chain.adapters().filter(d=>d.enabledField.getValue()).length,0)
            context.push('#'+(i+1)+' '+role+' '+wire.volume+' dB, pan '+wire.panning+', '+fx+' FX, '+row.clips.length+' clips'+
                (wire.mute?' muted':'')+(wire.solo?' solo':'')+(voice==='unknown'?' voice uncertain':''))
        }
        if(!tracks.length)throw Error(empty)
        if(!focus&&selected&&(origin.clipId||intent.scope==='focus'&&selected.clips.some(c=>overlap(c,area))))
            throw Error('所选片段无声或被静音，请检查选区和独奏状态。')
        if(intent.kind==='production'){
            const routed=rows.some(r=>trackIds.includes(r.id)&&(r.unit.auxSends.adapters().length||
                !r.unit.output.adapter.mapOr(bus=>bus.audioUnitBoxAdapter().isOutput,false)))
            if(routed)throw Error('选区经过编组或发送，无法保证落轨后音色一致。请使用全轨混音。')
            const out=p.rootBoxAdapter.audioUnits.adapters().find(unit=>unit.isOutput)
            if(out&&(out.box.volume.getValue()!==0||out.audioEffects.mapOr(c=>c.adapters().some(d=>d.enabledField.getValue()),false)))
                progress('按总线前信号处理，落轨后仍经过工程总线。')
        }
        check()
        return {area,tracks,channels,...windows,focus,trackIds,protectedIds,bpm,beats,
            instrumental:focus?focusInstrumental:instrumental,reference:focus??windows.mix,
            context:context.join('\n').slice(0,4000)}
    }finally{watch.terminate()}
}
