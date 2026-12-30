import {TempoRange} from '../tempo-range.js'
import type {Project} from '@opendaw/studio-core'
import {Interpolation,PPQN} from '@opendaw/lib-dsp'
import {MetaData} from '@opendaw/studio-adapters'
import {UUID} from '@opendaw/lib-std'
import {SignatureEventBox} from '@opendaw/studio-boxes'
import {pickupPlan} from './analysis/tempo-pickup.js'
import {setTempoPoint} from '../ui/timeline/tracks/primary/conductor-points'

export const songKeyId='flowtu:workbench:key'

const pickupId='flowtu:timeline:firstDownbeat'
export function savePickup(p:Project,first:number){
    if(first>0||MetaData.read(p.rootBox,pickupId))MetaData.store(p.rootBox,first,pickupId)
}
export function pickupInfo(p:Project){
    const first=MetaData.read(p.rootBox,pickupId),track=p.timelineBoxAdapter.signatureTrack
    if(typeof first==='number'&&first>0&&track.floorToBar(first)===first)
        return {first,bars:track.toParts(first).bars}
    return {first:0,bars:0}
}

// Seed an empty demo. Commit this edit before converting seconds or cutting
// regions so their offsets use the updated clock, including the recording lead.
export function seedSongTempo(p:Project,bpm:number,onset:number,n=4,d=4){
    const t=p.timelineBoxAdapter, collection=t.tempoTrackEvents.unwrap()
    if(!collection.events.isEmpty()||t.signatureTrack.size)throw Error('已有速度或拍号事件，请使用速度校准。')
    if(!Number.isFinite(bpm)||bpm<30||bpm>TempoRange.max||!Number.isFinite(onset)||onset<0)throw Error('速度或首拍位置无效。')
    const {downbeat,meters}=pickupPlan(t.signatureTrack,0,onset,0,bpm,n,d)
    if(downbeat>0&&60*downbeat/(PPQN.Quarter*onset)>TempoRange.max+1e-6)throw Error('弱起速度超过 300 BPM，请调整首拍位置。')
    p.api.setBpm(bpm)
    t.box.tempoTrack.enabled.setValue(true)
    t.box.signatureTrack.enabled.setValue(true)
    t.box.signature.nominator.setValue(meters[0].n)
    t.box.signature.denominator.setValue(meters[0].d)
    meters.slice(1).forEach((m,i)=>SignatureEventBox.create(p.boxGraph,UUID.generate(),b=>{
        b.index.setValue(i);b.relativePosition.setValue(1)
        b.nominator.setValue(m.n);b.denominator.setValue(m.d)
        b.events.refer(t.signatureTrack.object.events)
    }))
    if(downbeat>0)collection.createEvent({position:0,index:0,value:60*downbeat/(PPQN.Quarter*onset),interpolation:Interpolation.None})
    collection.createEvent({position:downbeat,index:0,value:bpm,interpolation:Interpolation.None})
    savePickup(p,downbeat)
    return downbeat
}

export function keyName(raw:unknown){
    return typeof raw==='string' && /^[A-G][#♯b♭]?m?$/.test(raw)?raw.replace('#','♯').replace('b','♭'):''
}
export function tempoAt(project:Project,tick:number) {
    return Math.round(project.tempoMap.getTempoAt(tick)*100)/100
}
export function hasTempoLane(p:Project){
    return p.timelineBox.tempoTrack.enabled.getValue() && p.timelineBoxAdapter.tempoTrackEvents.nonEmpty() &&
        !p.timelineBoxAdapter.tempoTrackEvents.unwrap().events.isEmpty()
}
export function updateBpm(p:Project,tick:number,bpm:number) {
    if(!Number.isFinite(bpm)||bpm<30||bpm>TempoRange.max)throw Error('速度范围为 30 到 300 BPM。')
    // A scalar BPM edit is inaudible under automation. Keep earlier and later events intact.
    if(hasTempoLane(p))setTempoPoint(p,tick,bpm)
    else p.editing.modify(()=>p.api.setBpm(bpm),true)
}

export function conductorPoints(p:Project,extent:number,includeMeters=true) {
    const meter=p.timelineBoxAdapter.signatureTrack
    const ticks=new Set<number>([includeMeters?0:pickupInfo(p).first])
    if(hasTempoLane(p)){
        for(const e of p.timelineBoxAdapter.tempoTrackEvents.unwrap().events.asArray())ticks.add(e.position)
    }
    if(includeMeters)for(const e of meter.iterateAll())ticks.add(e.accumulatedPpqn)
    return [...ticks].sort((a,b)=>a-b).flatMap(tick=>{
        const sec=p.tempoMap.ppqnToSeconds(tick)
        if(sec<0||sec>=extent)return []
        return [{sec,tick,bpm:tempoAt(p,tick),meter:meter.signatureAt(tick).join('/')}]
    })
}

// Timeline lanes use elapsed seconds for their x axis. Repeating the first bar's
// width drifts out of phase at the first tempo or meter change. Walk just the
// visible bars and convert every displayed beat through the playback tempo map.
export function conductorGrid(p:Project,from:number,to:number,pixelsPerSecond:number) {
    const clock=p.tempoMap, track=p.timelineBoxAdapter.signatureTrack
    const first=clock.secondsToPPQN(Math.max(0,from)),last=clock.secondsToPPQN(to)
    const meters=Array.from(track.iterateAll()), pickup=pickupInfo(p)
    const marks:{x:number;label:string}[]=[], lines:string[]=[]
    const pulses:{tick:number,x:number,bar:number,beat:number}[]=[]
    let labeled=-Infinity,drawn=-Infinity
    const line=(x:number,major:boolean)=>{
        if(x<drawn+5)return
        const pos=Math.round(x)
        lines.push('transparent '+pos+'px,'+(major?'#ffffff17':'#ffffff09')+' '+pos+'px '+(pos+1)+'px,transparent '+(pos+1)+'px')
        drawn=pos
    }
    for(let i=0;i<meters.length;i++){
        const {accumulatedPpqn:start,accumulatedBars:bar,nominator:n,denominator:d}=meters[i]
        const stop=Math.min(last,meters[i+1]?.accumulatedPpqn??last)
        if(stop<=first||start>=last)continue
        const unit=PPQN.Bar/d, span=n*unit
        const begin=Math.max(0,Math.floor((first-start)/span))
        for(let index=begin;start+index*span<stop;index++){
            const tick=start+index*span
            if(tick<pickup.first)continue
            const x=clock.ppqnToSeconds(tick)*pixelsPerSecond
            const next=clock.ppqnToSeconds(tick+span)*pixelsPerSecond
            if(x>=labeled+48){
                marks.push({x,label:String(bar+index+1-pickup.bars)})
                labeled=x
            }
            line(x,true)
            const number=bar+index+1-pickup.bars
            if(x>=(pulses.at(-1)?.x??-Infinity)+7)pulses.push({tick,x,bar:number,beat:1})
            if(next-x>=n*10)for(let j=1;j<n;j++){
                const beatTick=tick+j*unit,bx=clock.ppqnToSeconds(beatTick)*pixelsPerSecond
                line(bx,false)
                pulses.push({tick:beatTick,x:bx,bar:number,beat:j+1})
            }
        }
    }
    const gradient=lines.length?'linear-gradient(90deg,'+lines.join(',')+')':'none'
    return {marks,gradient,pulses}
}
