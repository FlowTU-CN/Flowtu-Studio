import {TempoRange} from '../../tempo-range.js'
import {Interpolation, PPQN, TimeBase} from '@opendaw/lib-dsp'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import {SignatureEventBox} from '@opendaw/studio-boxes'
import {UUID} from '@opendaw/lib-std'
import {pickupInfo} from '../StudioConductor'
import {regridAnalysis} from '../StudioChordTrack'
import {projectGrid} from './tempo-calibration-clicks.js'
import {captureConductor, writeConductor} from './tempo-calibration-conductor.js'

// ScoreGrid is the same classic script loaded by Studio and the clip editor.
// Work in clip-relative seconds between two unaffected project downbeats.
const native={noInterpolation:Interpolation.None,uuid:UUID,signatureEvent:SignatureEventBox}
const same=(a,b)=>Math.abs(a-b)<.0005
const sorted=items=>items.sort((a,b)=>a.time-b.time)

// A linear ramp in ticks is exponential in seconds. Keep only bends needed
// to reproduce the stroke within half a BPM, including both endpoints.
function simplifyStroke(points){
    const keep=new Set([0,points.length-1]),pending=[[0,points.length-1]]
    while(pending.length){
        const [lo,hi]=pending.pop(),a=points[lo],b=points[hi]
        let error=.5,split
        for(let i=lo+1;i<hi;i++){
            const t=(points[i].time-a.time)/(b.time-a.time)
            const diff=Math.abs(points[i].bpm-a.bpm*(b.bpm/a.bpm)**t)
            if(diff>error){error=diff;split=i}
        }
        if(split!==undefined){
            keep.add(split)
            pending.push([lo,split],[split,hi])
        }
    }
    return points.filter((_,i)=>keep.has(i))
}

// The pencil is drawn in seconds. A native linear BPM ramp is linear in
// musical ticks, so its elapsed-time average is the logarithmic mean.
export function drawProjectTempo(p,points){
    if(points.length<2)return
    for(const [i,{time,bpm}] of points.entries()){
        if(!Number.isFinite(time)||!Number.isFinite(bpm)||bpm<30||bpm>TempoRange.max)throw Error('速度范围为 30 到 300 BPM。')
        if(i&&time<=points[i-1].time)throw Error('速度线的位置需要按时间递增。')
    }
    points=simplifyStroke(points)
    const clock=p.tempoMap,first=pickupInfo(p).first
    const anchor=Math.max(first,Math.round(clock.secondsToPPQN(points[0].time)))
    const end=Math.round(clock.secondsToPPQN(points.at(-1).time))
    if(end<=anchor)return
    const tempos=[]
    let position=anchor
    for(const [i,{time,bpm}] of points.entries()){
        if(i){
            const prev=points[i-1]
            const mean=bpm===prev.bpm?bpm:(bpm-prev.bpm)/Math.log(bpm/prev.bpm)
            position+=(time-prev.time)*mean*PPQN.Quarter/60
        }
        const tick=Math.round(position)
        if(tempos.at(-1)?.tick===tick)tempos.pop()
        tempos.push({tick,value:bpm,interpolation:Interpolation.Curve(.5)})
    }
    const endTick=Math.round(position)
    if(endTick<=anchor)return
    // Leave the release tick for the original tempo and its outgoing curve.
    const last=tempos.pop()
    if(endTick-1>tempos.at(-1).tick && last.value!==tempos.at(-1).value)
        tempos.push({tick:endTick-1,value:last.value})
    tempos.at(-1).interpolation=Interpolation.None
    const plan={anchor,end,endTick,resume:true,tempos,nominalBpm:tempos[0].value}
    const capture=captureConductor(p),copy=p.copy()
    try{
        copy.editing.modify(()=>writeConductor(copy,plan,capture,native))
        const moves=[]
        for(const unit of p.rootBoxAdapter.audioUnits.adapters()){
            for(const lane of unit.tracks.values())for(const region of lane.regions.collection.asArray()){
                if(!(region instanceof AudioRegionBoxAdapter)||region.timeBase!==TimeBase.Seconds||region.position<=anchor)continue
                const tick=Math.round(copy.tempoMap.secondsToPPQN(clock.ppqnToSeconds(region.position)))
                if(tick!==region.position)moves.push({region,tick})
            }
        }
        p.editing.modify(()=>{
            writeConductor(p,plan,capture,native)
            for(const {region,tick} of moves)region.position=tick
        },true)
    }finally{copy.terminate()}
}

export function editProjectRhythm(p,lane,from,to,read,save){
    const clock=p.tempoMap,track=p.timelineBoxAdapter.signatureTrack,pickup=pickupInfo(p)
    const barAt=t=>track.floorToBar(Math.round(clock.secondsToPPQN(t)))
    const next=t=>t+track.barLengthAt(t)
    const a=barAt(Math.min(from??to,to??from)),b=barAt(Math.max(from??to,to??from))
    const anchor=Math.max(pickup.first,a>0?track.floorToBar(a-1):0),end=next(next(b))
    const start=clock.ppqnToSeconds(anchor),stop=clock.ppqnToSeconds(end),duration=stop-start
    if((from??to)<start-.0005 || (to??from)<start-.0005)throw Error('请在工程首拍以后编辑记号。')
    const source=projectGrid(p,anchor,end,pickup)
    const nodes=times=>times.map((time,id)=>({time,id}))
    const model={...source,bars:nodes(source.downbeats),beats:nodes(source.beats)}
    const score=ScoreGrid.build(model,duration,source.bpm,'anchors',undefined,model.meters,model.bars,source)
    const ranges=ScoreGrid.measureRanges(score,duration)
    const marks=(kind,base)=>read(kind,base.map(m=>({time:start+m.time})))
        .filter(m=>m.time>=start-1e-7&&m.time<stop-1e-7)
        .map((m,i)=>{
            const time=m.time-start,match=base.find(n=>same(n.time,time))
            return {time:match?.time??time,manual:m.manual,id:match?.id??'new-'+i}
        })
    const bars=marks('bar',model.bars),beats=marks('beat',model.beats)
    const points=lane==='bar'?bars:beats
    const prior=from===null?null:points.find(n=>same(n.time,from-start))
    if(from!==null&&!prior)return
    if(to!==null&&points.some(n=>n!==prior&&same(n.time,to-start)))return
    const marker=prior??{id:'added',manual:true}
    const old=prior?.time
    let at=to===null?null:to-start
    const linked=lane==='bar'&&prior&&to!==null?beats.find(n=>same(n.time,old)):null
    if(at!==null&&!linked){
        const other=lane==='bar'?beats:bars
        const near=other.filter(n=>Math.abs(n.time-at)<=.03).sort((x,y)=>Math.abs(x.time-at)-Math.abs(y.time-at))[0]
        if(near)at=near.time
        if(points.some(n=>n!==prior&&same(n.time,at)))return
    }
    if(linked&&beats.some(n=>n!==linked&&same(n.time,at)))throw Error('目标位置已有节拍记号。')
    if(to===null)points.splice(points.indexOf(marker),1)
    else{
        if(!prior)points.push(marker)
        marker.time=at
        marker.manual=true
        if(linked){linked.time=at;linked.manual=true;sorted(beats)}
        sorted(points)
    }
    let result=score
    if(lane==='bar'){
        const edit={}
        const index=prior?ScoreGrid.boundaryIndex({time:old},score,ranges):-1
        if(index===0)throw Error('工程首个小节起点固定。')
        if(to===null){
            if(index>0)ScoreGrid.mergeGridBoundary(edit,score,ranges,index,marker)
        }else{
            if(at<=0)throw Error('不能移到工程首拍之前。')
            ScoreGrid.placeBarLine(marker,prior?{time:old}:null,score,ranges,beats,duration,old??at,!!linked)
        }
        result=ScoreGrid.localBarGrid(score,ranges,[marker],beats,duration,{},[],edit.hiddenBarIds,edit.mergedGridAnchors).score
        sorted(bars)
    }else{
        const aligned=ScoreGrid.alignEditedDownbeats(score,ranges,{bars,beats},model,duration)
        const snaps={...aligned.updates}
        for(const time of [old,at]){
            if(time==null)continue
            const range=ranges.findLast(r=>aligned.score[r.left].time<=time+1e-7)
            const fit=ScoreGrid.matchBeatRange(aligned.score,range,beats,duration)
            if(fit?.times&&!fit.aligned)snaps[fit.key]=fit.times
        }
        result=ScoreGrid.applyGridSnaps(aligned.score,ranges,snaps,duration)
        for(const r of ranges){
            const boundary=bars.find(n=>same(n.time,score[r.left].time))
            if(boundary)boundary.time=result[r.left].time
        }
    }
    const commit=prepareGrid(p,anchor,end,duration,score,result)
    // Actual grid pulses and independently editable marks may diverge, e.g.
    // when a new bar divides four input beats into two incomplete groups.
    const absolute=items=>items.map(n=>({time:start+n.time,manual:n.manual}))
    p.editing.modify(()=>{
        commit?.()
        save(start,stop,absolute(bars),absolute(beats),absolute(result.filter(n=>n.beat===1)),absolute(result))
    },true)
}

function prepareGrid(p,anchor,end,duration,original,result){
    if(original.length===result.length&&original.every((n,i)=>Math.abs(n.time-result[i].time)<1e-7))return
    if(!result.length || Math.abs(result[0].time)>1e-7)throw Error('不能移动工程首拍。')
    // Neighbours are needed to count beats, but their existing tempo curves
    // should survive intact. Keep only complete bars whose timing changed.
    const before=ScoreGrid.measureRanges(original,duration),after=ScoreGrid.measureRanges(result,duration)
    const unchanged=(a,b)=>a.right-a.left===b.right-b.left &&
        original.slice(a.left,a.right).every((n,i)=>Math.abs(n.time-result[b.left+i].time)<1e-7) &&
        Math.abs((original[a.right]?.time??duration)-(result[b.right]?.time??duration))<1e-7
    while(before.length>1&&after.length>1&&unchanged(before[0],after[0])){
        anchor+=p.timelineBoxAdapter.signatureTrack.barLengthAt(anchor)
        before.shift();after.shift()
    }
    while(before.length>1&&after.length>1&&unchanged(before.at(-1),after.at(-1))){
        end=p.timelineBoxAdapter.signatureTrack.floorToBar(end-1)
        before.pop();after.pop()
    }
    const left=after[0].left,right=after.at(-1).right,offset=result[left].time
    duration=(result[right]?.time??duration)-offset
    result=result.slice(left,right).map(n=>({...n,time:n.time-offset}))
    const tempos=[],meters=[],downbeats=[]
    let tick=anchor
    for(const [i,n] of result.entries()){
        const {numerator,denominator}=n.meter,step=PPQN.Bar/denominator
        const value=60*step/PPQN.Quarter/((result[i+1]?.time??duration)-n.time)
        if(!Number.isFinite(value)||value<30-1e-6||value>TempoRange.max+1e-6)
            throw Error('相邻网格间距超出工程速度范围（30 到 300 BPM），请调整记号位置。')
        if(n.beat===1){
            downbeats.push(tick)
            if(meters.at(-1)?.n!==numerator||meters.at(-1)?.d!==denominator)
                meters.push({tick,n:numerator,d:denominator})
        }
        tempos.push({tick,value})
        tick+=step
    }
    const capture=captureConductor(p)
    const steps=tempos.filter((n,i)=>!i||Math.abs(n.value-tempos[i-1].value)>1e-7)
    const plan={anchor,end,endTick:tick,tempos:steps,nominalBpm:tempos[0].value,resume:true,
        meters:tick!==end&&capture.meters.some(m=>m.tick>anchor)?meters:[]}
    const scratch=p.copy()
    try{
        scratch.editing.modify(()=>writeConductor(scratch,plan,capture,native))
        const clock=scratch.tempoMap,origin=clock.ppqnToSeconds(anchor)
        if(tempos.some((n,i)=>Math.abs(clock.ppqnToSeconds(n.tick)-origin-result[i].time)>.001)||
            Math.abs(clock.ppqnToSeconds(tick)-origin-duration)>.001||
            downbeats.some(t=>scratch.timelineBoxAdapter.signatureTrack.floorToBar(t)!==t))
            throw Error('无法保持相邻小节的位置，请检查拍号和记号间距。')
        const regrid=regridAnalysis(p,scratch,anchor),positions=[]
        for(const unit of p.rootBoxAdapter.audioUnits.adapters()){
            for(const lane of unit.tracks.values())for(const region of lane.regions.collection.asArray()){
                if(!(region instanceof AudioRegionBoxAdapter)||region.position<anchor)continue
                const position=Math.round(clock.secondsToPPQN(p.tempoMap.ppqnToSeconds(region.position)))
                if(position!==region.position)positions.push({region,position})
            }
        }
        return ()=>{
            writeConductor(p,plan,capture,native)
            regrid?.()
            for(const {region,position} of positions)region.position=position
        }
    }finally{scratch.terminate()}
}
