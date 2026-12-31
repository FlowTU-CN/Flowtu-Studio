import {requestAssistant} from './studio-api.ts'
import type {StudioService} from '../service/StudioService'
import type {Project} from '@opendaw/studio-core'
import type {SimpleSelection} from './simple-types'
import {analyzeStudioHarmony} from './StudioHarmony'
import {scoreContext} from './StudioActions'
import {mixSnapshot} from './StudioMixPlan'
import {conductorPoints} from './StudioConductor'
import {readChordTrack} from './StudioChordTrack'
import {captureProducer} from './ProducerCapture'
import {buildProducerLayers} from './ProducerLayers'
import {studioSources} from './StudioSource'
import {previewChannels,toChannelSteps} from './ProducerGlobal'
import {insertProducerMix} from './ProducerInsert'
import {checkConsoleRequest,checkReference,requestsWhole,localOnly,rememberConsole,type Recalled,type MixReceipt} from './producer-controls.mjs'
import {wavBytes} from './producer-audio.mjs'
import {producerSession,type Control,type Decision} from './producer-session.mjs'
import type {StudioAction} from './smart-music'
import {caption} from './workbench-copy'
import type {Music} from './StudioModels'
import './video-import.css'

// 用户授权仅对当前计划的一次音乐提交生效。即使嵌入工作台，也不依赖浏览器的 confirm。
function confirmLayer(cloud:NonNullable<Decision['cloud']>,area:SimpleSelection,signal:AbortSignal){
    const provider=cloud.tool.startsWith('lyria.')?'Lyria':'Mureka'
    const action=cloud.tool.endsWith('.separate')?'提取声部':provider==='Lyria'?'添加并提取声部（两次生成）':'新增声部'
    return confirmMusicTask(provider+' · '+action+' · '+cloud.instrument,cloud.prompt,area,signal,true)
}

// 生成与制作复听共用一次性确认。普通工作台生成不承诺额外的 GPT 复听。
export function confirmMusicTask(label:string,prompt:string,area:SimpleSelection,signal:AbortSignal,review=false){
    signal.throwIfAborted()
    const dialog=document.createElement('dialog')
    dialog.className='flowtu-video-import ft-producer-confirm'
    dialog.ariaLabel='确认音乐任务'
    dialog.innerHTML=`<form method="dialog"><h2>确认音乐任务</h2>
        <p class="video-import-name"></p><p class="video-import-hint"></p>
        <p class="video-import-hint">将按平台定价使用积分。生成后 GPT 会复听，未通过时保留原轨，已完成的生成仍可能计费。</p>
        <footer><button value="cancel" autofocus>取消</button>
        <button value="generate" class="video-import-confirm">确认生成并复听</button></footer></form>`
    dialog.querySelector('.video-import-name')!.textContent=
        label+' · '+area.start.toFixed(2)+'–'+area.end.toFixed(2)+' s'
    dialog.querySelector('.video-import-hint')!.textContent=prompt
    if(!review){
        dialog.querySelector('.video-import-hint:last-of-type')!.textContent='将上传当前选区音频，按平台定价使用积分。生成后加入新轨，原轨保持不变。'
        dialog.querySelector('.video-import-confirm')!.textContent='确认生成'
    }
    dialog.onkeydown=e=>e.stopPropagation()
    return new Promise<boolean>(resolve=>{
        const cancel=()=>dialog.close('cancel')
        dialog.onclose=()=>{
            signal.removeEventListener('abort',cancel)
            dialog.remove()
            resolve(!signal.aborted&&dialog.returnValue==='generate')
        }
        document.body.append(dialog)
        dialog.showModal()
        signal.addEventListener('abort',cancel,{once:true})
    })
}

export type Intent={
    kind:'listen'|'production'|'console'|'midi'|'analysis'|'workbench'|'advice'|'other',
    scope:'focus'|'ensemble'|'project',protectVoice:boolean,cloud:boolean,
    task:StudioAction|'none'|'chords'|'tempo'|'transcribe',provider:'lyria'|'mureka'|'suno'|'auto',purpose:string
}
type Options={
    signal:AbortSignal,valid:()=>boolean,check:()=>void,progress:(s:string)=>void,
    binding?:Recalled,history:string,key:string,ready:(id:Music)=>boolean,music:Music
}
async function ask<T>(data:object,signal:AbortSignal):Promise<T>{
    return requestAssistant<T>(data,signal,'producer')
}
const readonly=/只听|只分析|只评价|不要(?:改(?:动)?(?:任何|工程|了|[。！ ，,]|$)|操作|调整(?:任何|工程|了|[。！ ，,]|$)|动工程|执行|生成(?:任何|了|[。！ ，,]|$))|(?:先|暂时)?别(?:改(?:动)?(?:任何|工程|了|[。！ ，,]|$)|动了|操作|执行|生成(?:任何|了|[。！ ，,]|$))|仅(?:试听|分析)|先别动[。！ ，,]*$|假如|如果.*(?:会|怎样)|\b(?:don't (?:change|edit|modify) anything|listen only|just listen|what if|no edits|do not edit)\b/i
const preserve=/不(?:要)?(?:改|动|碰).*人声|保留.*(?:人声|主唱)|\b(?:protect|preserve|untouched|do not touch)\b.*(?:voice|vox|vocal)/i
export async function routeProducer(p:Project,area:SimpleSelection,request:string,history:string,signal:AbortSignal,binding?:Recalled){
    const hasSelection=area.end>area.start
    const context=JSON.stringify({previouslyAdjustedTrack:binding?.track,start:area.start,end:area.end,bpm:p.tempoMap.getTempoAt(p.tempoMap.secondsToPPQN(area.start)),
        channels:mixSnapshot(p,area.trackId).map(r=>r.wire),chords:readChordTrack(p).slice(0,32)}).slice(0,7000)
    const intent=await ask<Intent>({phase:'intent',request,history,context,hasSelection},signal)
    if(readonly.test(request)&&!['listen','advice'].includes(intent.kind))intent.kind='listen'
    if(preserve.test(request)||/别(?:改|动|碰).*人声/.test(request))intent.protectVoice=true
    if(localOnly(request)&&['console','production'].includes(intent.kind)){
        intent.kind='production'
        if(intent.scope==='project')intent.scope=area.trackId?'focus':'ensemble'
    }
    if(!binding&&intent.kind==='production'&&requestsWhole(request)&&!intent.cloud&&
        /(?:分贝|\bdb\b|声像|推子|音量|静音)/i.test(request)&&!/选区|片段|这段|生成|新建|做歌|替换|重绘|改写|编曲|新轨|only this section/i.test(request)){
        intent.kind='console'
        intent.scope='project'
    }
    if(binding&&!['advice','listen'].includes(intent.kind)){
        if(!['console','production'].includes(intent.kind))throw Error('无法确认上次调整的音轨，请指定轨名或轨号。')
        const project=requestsWhole(request)
        intent.kind=project?'console':'production'
        intent.scope=project?'project':'focus'
        intent.cloud=false
    }
    if(intent.kind==='console'&&requestsWhole(request))intent.scope='project'
    if(intent.kind==='console'&&intent.scope!=='project')intent.kind='production'
    if(hasSelection&&intent.scope==='project'&&!requestsWhole(request)){
        intent.scope='ensemble'
        if(intent.kind==='console')intent.kind='production'
    }
    if(intent.kind==='production'&&intent.scope==='focus'&&!area.trackId&&!area.clipId)intent.scope='ensemble'
    if(intent.kind==='production'&&/(?:只用|仅用).{0,6}(?:效果器|混音|原轨)|(?:不要|不许|不用|无需|别)(?:再)?(?:新建|生成|添加|调用|加轨)|no (?:cloud|new|extra)/i.test(request))intent.cloud=false
    if(!['workbench','analysis'].includes(intent.kind))intent.task='none'
    return intent
}
const controls:Record<string,string>={gainDb:'增益',pan:'声像',lowDb:'低频',midDb:'中频',highDb:'高频',compress:'压缩',
    transient:'瞬态',saturate:'饱和',reverb:'混响',delay:'延迟',width:'宽度',highpassHz:'高通',mute:'静音',solo:'独奏'}
function ledger(settings:Control[],roles:string[]){
    const rows=new Map<string,string[]>()
    for(const {track,control,value} of settings){
        if(control==='gainDb'&&!value)continue
        const name=track?'#'+track+' '+(roles[track-1]??''):'Bus'
        const params=rows.get(name)??[]
        params.push(caption(controls[control]??control)+' '+Number(value.toFixed(3))+(control.endsWith('Db')?' dB':control.endsWith('Hz')?' Hz':''))
        rows.set(name,params)
    }
    return [...rows.entries()].map(([name,params])=>name+' · '+params.join(' / ')).join('\n')
}
export async function runProducer(service:StudioService,origin:SimpleSelection,request:string,intent:Intent,opts:Options){
    const {signal,valid,check,history,progress}=opts
    const p=service.project
    const global=intent.kind==='console'
    if(!global&&intent.kind==='production'&&!(origin.end>origin.start||origin.clipId)&&intent.scope!=='project')
        throw Error('请先选中一段要制作的音乐。')
    const c=await captureProducer(service,origin,intent,signal,progress)
    check()
    const {area,channels,bpm,beats,focus,overview,borders,tracks,protectedIds,reference,instrumental}=c
    // Only the actual focus can be represented by one signed parent. Never
    // look up a branch for a project sum or put its handle in GPT context.
    const source=focus&&intent.kind==='production'&&intent.cloud?studioSources.selected(p,area,true):undefined
    const branch=source?.version&&(source.history==='signed'||source.history==='cloud')?
        {version:source.version,history:source.history,duration:source.duration,cutAt:source.cutAt??0,
            stemClock:source.stemClock?.map(point=>({...point}))}:undefined
    // 没有可以改动的通道时，不让一次听音建议冒充成功的混音。
    if((global||intent.kind==='production'&&/只用均衡器|仅用均衡器|(?:只用|仅用)\s*EQ/i.test(request))&&
        !intent.cloud&&!channels.some(row=>row.editable)){
        if(channels.some(row=>row.protected&&row.audible))throw Error(
            '选区没有可编辑的音轨。请检查人声保护、冻结和选轨状态。单轨成品如需一起处理，请明确说「人声和伴奏一起调整」。未开始混音。')
        throw Error('选区没有可编辑的声音，未开始混音。')
    }
    if(channels.length>126&&intent.kind==='production')throw Error('请先将制作工程缩减到 126 轨以内。')
    progress('正在核对和弦、速度与上下文…')
    const h=await analyzeStudioHarmony(service,area,signal)
    check()
    const guide=scoreContext(h)
    const {binding}=opts
    if(binding&&mixSnapshot(p)[binding.track-1]?.id!==binding.id)throw Error('无法确认上次调整的音轨，请指定轨名或轨号。')
    const target=binding?'Verified reference to previous committed move: ONLY channel #'+binding.track+
        (binding.gainDb!==undefined?', relative gainDb '+binding.gainDb:'')+'. Other channels unchanged. No new parts.':''
    const context=[target,intent.purpose,'Scope '+intent.scope+'; exact seconds '+area.start+' to '+area.end+'.',guide,c.context,
        'Tempo map '+JSON.stringify(conductorPoints(p,Infinity).slice(0,24)),
        'Project chords '+JSON.stringify(readChordTrack(p).slice(0,100))].join('\n').slice(0,11000)
    const providers=['lyria','mureka'] as const
    const choice=intent.provider==='auto'?opts.music:intent.provider
    const available=providers.filter(id=>(choice==='flowtu'||choice===id)&&opts.ready(id)&&
        (id!=='lyria'||instrumental||!!branch))
    const tools=intent.kind==='production'&&intent.cloud?available.flatMap(id=>
        !focus?[id+'.layer']:[id+'.layer',id+'.separate']):[]
    if(intent.kind==='production'&&intent.cloud&&!tools.length)
        throw Error('指定的音乐模型不可用或不支持当前音源。未改用其他付费服务。')
    const input={request,goal:intent.kind,history,context,channels,available:tools,beats}
    let preview:Awaited<ReturnType<typeof previewChannels>>|undefined
    const session=await producerSession({input,tracks,bpm,focus,overview,borders,check,progress,
        mix:intent.kind==='production'?undefined:c.mix,
        previewGlobal:async steps=>{
            checkConsoleRequest(request,channels,steps)
            preview=await previewChannels(p,toChannelSteps(p,steps),area,signal,protectedIds)
            return preview.channels
        },
        decide:async payload=>{
            const decision=await ask<Decision>(payload,signal)
            // 复听只允许调整现有参数，不能追加付费任务。
            if(decision.cloud&&(!('phase' in payload)||payload.phase!=='plan'||decision.action!=='apply'||
                !tools.includes(decision.cloud.tool)))throw Error('未启用此生成工具。')
            if(binding&&(decision.action==='apply'||decision.action==='revise')){
                if(decision.midi||decision.cloud)throw Error('操作与授权范围不符。')
                checkReference(binding,decision.steps)
            }
            return decision
        },
        makeLayers:async first=>{
            if(first.cloud){
                check()
                progress('请确认音乐任务，取消不会提交生成。')
                const confirmed=await confirmLayer(first.cloud,area,signal)
                check()
                if(!confirmed)throw Error('已取消音乐任务，未提交生成，原轨未改动。')
            }
            const signed=first.cloud?.tool.startsWith('lyria.')?branch:undefined
            if(signed){
                const current=studioSources.selected(p,area,true)
                if(current?.version!==signed.version||current.history!==signed.history||
                    (current.cutAt??0)!==signed.cutAt||current.duration!==signed.duration||
                    JSON.stringify(current.stemClock)!==JSON.stringify(signed.stemClock))
                    throw Error('音源已变化，请重新选择。')
            }
            try{
                return await buildProducerLayers(service,area,first,{prompt:request,bpm,key:opts.key||h.key,guide,tracks:h.tracks,
                    reference,instrumental,branch:signed,signal,check,progress,
                    confirmRecovery:async()=>{
                        check()
                        if(!first.cloud||first.cloud.tool!=='lyria.separate'||!opts.ready('mureka'))return false
                        return confirmLayer({...first.cloud,tool:'mureka.separate',
                            prompt:'Lyria 未能分离这个声部。改用 Mureka 将另行发送选区音频，按首计费。'},area,signal)
                    }})
            }catch(error){
                if(signed&&error instanceof Error&&'status' in error&&error.status===410)studioSources.expire(signed.version)
                throw error
            }
        }})
    check()
    const first=session.log[0],last=session.log.at(-1)!
    const report=session.history?.at(-1)
    const roles=channels.map(c=>c.role)
    if(first.cloud)roles[126]=first.cloud.instrument
    if(first.midi)roles[127]='MIDI'
    const notes=[intent.purpose,'GPT Audio · '+area.start.toFixed(2)+'–'+area.end.toFixed(2)+' s · '+h.summary,
        first.cloud&&first.cloud.tool+' · '+first.cloud.instrument,first.midi&&'MIDI · '+first.midi.tone+' × '+first.midi.notes.length,
        last.message,session.problems?.map(p=>caption(p)).join(' / '),
        report&&'A/B × '+session.history!.length+' · Peak '+report.after.peakDb.toFixed(1)+' dBFS · Clip '+report.after.clipCount]
    const details=[first.heard,...session.log.slice(1).map((v,i)=>'A/B '+(i+1)+' · ' +caption(v.action)+'\n'+v.heard),
        ledger(session.settings??[],roles),report?.trimDb?'Trim '+report.trimDb+' dB':''].filter(Boolean).join('\n\n')
    let selection:SimpleSelection|undefined,receipt:MixReceipt|undefined
    if(!session.render){
        if(first.action==='answer')notes.push('本次仅返回听感，未执行混音或 A/B 复听。')
        else if(!report)notes.push('本次未生成可执行的制作方案，原轨未改动。')
        else notes.push('复核未通过，已保留原轨。')
    }else if(global&&preview){
        preview.commit(valid)
        receipt=rememberConsole(session.settings??[],mixSnapshot(p))
        notes.push('已调整全轨混音，可一次撤销。')
    }else if(intent.kind==='production'){
        const samples=session.render.accompaniment
        const audio=new AudioBuffer({sampleRate:48000,length:samples[0].length,numberOfChannels:2})
        samples.forEach((s,i)=>audio.getChannelData(i).set(s))
        progress('复听通过，正在写入选区…')
        selection=await insertProducerMix(service,area,audio,{valid,signal,protectedIds,trackIds:c.trackIds,
            midi:first.midi?{model:first.midi,prompt:first.midi.tone}:undefined})
        notes.push('已写入新轨，选区外保持原样。可一次撤销。')
    }else throw Error('制作范围不一致。')
    return {selection,receipt,details,candidate:session.candidate?new Blob([wavBytes(session.candidate)],{type:'audio/wav'}):undefined,summary:notes.filter(Boolean).map(v=>caption(String(v))).join('\n')}
}
