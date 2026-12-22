import {renderProducer,measureProducer} from './producer-engine.mjs'
import {combine,listeningCopy} from './producer-audio.mjs'

const rate=48000

function checks(result){
    const {before,metrics:m}=result
    const problems=[]
    if(!result.channels.some((ch,c)=>ch.some((v,i)=>Math.abs(v-result.original[c][i])>.00001)))
        problems.push('No audible change')
    if(m.clipCount||m.peakDb>-.05)problems.push('Clipping or insufficient headroom')
    if(m.rmsDb< -65||m.silentRatio>Math.max(.65,before.silentRatio+.25))problems.push('Signal dropout')
    if(m.correlation<-.35&&m.correlation<before.correlation-.1)problems.push('Phase cancellation')
    if(m.rmsDb>before.rmsDb+4.5&&before.rmsDb>-45)problems.push('Excess level jump')
    if(result.gainReductionDb>6)problems.push('Severe limiting')
    return problems
}
export function renderSettings(tracks,settings,bpm){
    const master={},map=new Map()
    for(const {track,control,value} of settings){
        const id=String(track)
        const item=track?map.get(id)??{id}:master
        item[control]=['mute','solo'].includes(control)?!!value:value
        if(track)map.set(id,item)
    }
    const render=()=>renderProducer({sampleRate:rate,bpm,tracks,plan:[...map.values()],master,fadeMs:35,ceilingDb:-1})
    const first=render()
    // Adding another performance should not cost the original attacks.
    // Reduce only the newly rendered bus, preserve protected parts and
    // never try to rescue a severely overloaded pass by turning it down.
    if(!tracks.some(t=>t.added)||first.gainReductionDb<=2.5||first.gainReductionDb>6)return first
    const trimDb=-Math.min(3,first.gainReductionDb-2.2)
    master.gainDb=(master.gainDb??0)+trimDb
    const adjusted=render()
    if(adjusted.gainReductionDb>=first.gainReductionDb||adjusted.metrics.rmsDb<first.before.rmsDb-.75)return first
    return {...adjusted,trimDb:Math.round(trimDb*100)/100}
}
export async function producerSession({input,tracks,bpm,focus,overview,borders,decide,makeLayers,check,progress,mix,previewGlobal}){
    const origin=mix??combine(tracks.map(t=>t.channels))
    const dry=measureProducer(origin,rate)
    if(dry.rmsDb< -72)throw Error('选区没有可听见的音乐，请重新选择。')
    check()
    progress('GPT 正在听选区和全曲…')
    const first=await decide({...input,phase:'plan',...listeningCopy([
        ['Target mix',origin,34],['Selected lane',focus,12],['Project context',overview,28]])})
    check()
    const log=[first]
    if(first.action!=='apply')return {log}
    if(input.goal==='listen'||(input.goal==='console'&&(!previewGlobal||first.cloud||first.midi)))
        throw Error('操作与授权范围不符。')
    const layers=await makeLayers(first)
    check()
    if(!first.steps.length&&!layers.length)throw Error('本次没有可执行的调整。')
    const all=[...tracks,...layers.map(t=>({...t,added:true}))]
    const scope={...input,available:[],channels:[...input.channels,...layers.map(t=>({id:Number(t.id),role:t.role,selected:false,audible:true,editable:true,protected:false}))]}
    const settings=[...first.steps,...layers.map(t=>({track:Number(t.id),control:'gainDb',value:t.gainDb}))]
    const added=layers.map(t=>({track:Number(t.id),source:t.id==='127'?first.cloud?.tool:'MIDI',part:t.role,
        noteCount:t.id==='128'?first.midi?.notes.length:undefined,signal:measureProducer(t.channels,rate)}))
    const history=[]
    // Keep parameters only. If a later change trades away transient headroom,
    // re-render the best measured earlier revision and audition it on its own.
    let best,restored=false
    const stages=['review','review','final']
    for(const phase of stages){
        progress(phase==='review'?'正在渲染选区与效果器…':'正在局部修正并复听…')
        check()
        let render
        if(input.goal==='console'){
            const channels=await previewGlobal(settings)
            if(channels[0].length!==origin[0].length)throw Error('预览范围与选区不一致。')
            render={channels,original:origin,accompaniment:channels,metrics:measureProducer(channels,rate),before:dry,gainReductionDb:0}
        }else render=renderSettings(all,settings,bpm)
        const problems=checks(render)
        const report={before:render.before,after:render.metrics,limitingDb:render.gainReductionDb,trimDb:render.trimDb??0,problems}
        history.push(report)
        const joined=render.channels.map((ch,c)=>{
            const left=borders?.[0]?.[c]??[],right=borders?.[1]?.[c]??[]
            const dst=new Float32Array(left.length+ch.length+right.length)
            dst.set(left);dst.set(ch,left.length);dst.set(right,left.length+ch.length);return dst
        })
        check()
        progress(phase==='review'?'GPT 正在对比原版和处理版…':'GPT 正在复核修正结果…')
        const previous=JSON.stringify({pass:history.length,renderedInB:added,settings,report,
            reason:restored?'Independent audition of an earlier render with less peak reduction. Judge this version on its own actual A/B.':log.at(-1).message,initial:first.heard}).slice(0,7400)
        const reply=await decide({...scope,phase,previous,...listeningCopy([
            ['A original',render.original,22],['B processed',render.channels,22],
            ['B in context including transitions',joined,18],
            ...layers.map(t=>['New part in B #'+t.id+' '+t.role,t.channels,6])])})
        check()
        log.push(reply)
        if(reply.action==='revise'&&phase==='review'){
            // Explicit console settings are the user's, never silently substitute a different value.
            if(input.goal==='console'){
                const fixed=reply.steps.some(s=>{
                    const current=settings.find(o=>o.track===s.track&&o.control===s.control)
                    if(!current)return true
                    if(current.value===s.value)return false
                    if(!['compress','reverb'].includes(s.control))return true
                    const label=s.control==='compress'?/压缩|compress|コンプ|컴프/i:/混响|reverb|リバーブ|리버브/i
                    return input.request.split(/[，。；,;!?]/).some(v=>label.test(v)&&/\d+(?:\.\d+)?\s*(?:%|％|db|:|毫秒|ms)|(?:压缩|混响|compress\w*|reverb)\D{0,10}0?\.\d/i.test(v))
                })
                if(fixed)return {log,history,problems:[...problems,'Explicit mixer values need confirmation']}
            }
            if(!problems.length&&(!best||best.limitingDb>report.limitingDb))
                best={...report,settings:settings.slice()}
            for(const s of reply.steps){
                const i=settings.findIndex(o=>s.control===o.control&&s.track===o.track)
                if(i===-1)settings.push(s)
                else settings[i]=s
            }
            continue
        }
        if(phase==='final'&&!restored&&best&&reply.action==='hold'&&
            report.limitingDb>best.limitingDb+2&&report.after.crestDb<best.after.crestDb-.5){
            restored=true
            settings.splice(0,settings.length,...best.settings)
            stages.push('final')
            progress('修正后动态变小，正在复核较早的版本…')
            continue
        }
        if(problems.length||reply.action!=='accept')return {log,history,problems,
            candidate:!problems.length&&reply.action==='hold'?render.channels:undefined,settings}
        return {log,history,settings,render}
    }
}
