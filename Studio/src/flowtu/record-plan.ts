import {PPQN} from '@opendaw/lib-dsp'
import type {Project} from '@opendaw/studio-core'
import {pickupInfo} from './StudioConductor'

/** Clicks are relative to the start of the count-in. Start playback at
 * leadPulse after missing seconds. The punch-in itself is never clicked. */
export function recordPlan(p:Project,pulse:number,bars:0|1|2){
    const clock=p.tempoMap,meter=p.timelineBoxAdapter.signatureTrack
    const end=clock.ppqnToSeconds(pulse)
    const clicks:{at:number,strong:boolean}[]=[]
    if(!bars)return {leadPulse:pulse,leadSeconds:end,missing:0,clicks}

    // Walk whole bar boundaries, retaining the punch's phase within a bar.
    // At a meter change the bar immediately *before* the change counts.
    const {first}=pickupInfo(p)
    const anchor=Math.max(first,pulse)
    let down=meter.floorToBar(anchor),left:number=bars
    const phase=(anchor-down)/meter.barLengthAt(anchor)
    while(left && down>first){
        down=meter.floorToBar(down-1)
        left--
    }
    let leadPulse:number,origin:number
    if(left){
        // A calibrated pickup uses short bridge meters and may even have a
        // different BPM. Extend the first musical grid back in seconds.
        const [n,d]=meter.signatureAt(first)
        const beat=PPQN.pulsesToSeconds(PPQN.Bar/d,clock.getTempoAt(first))
        const firstTime=clock.ppqnToSeconds(first)
        origin=Math.min(firstTime,end)-(left-phase)*n*beat
        leadPulse=origin>0?clock.secondsToPPQN(origin):0
        for(let i=Math.floor((firstTime-origin)/beat+1e-9);i>0;i--){
            const time=firstTime-i*beat
            if(time>=end-1e-9)break
            clicks.push({at:Math.max(0,time-origin),strong:i%n===0})
        }
    }else{
        leadPulse=down+Math.round(phase*meter.barLengthAt(down))
        origin=clock.ppqnToSeconds(leadPulse)
    }

    // Convert every beat, including each eighth of a 6/8 bar, through the
    // tempo map so changes and ramps have the same timing as the transport.
    for(;down<pulse;){
        const [n,d]=meter.signatureAt(down),step=PPQN.Bar/d
        for(let i=0;i<n;i++){
            const tick=down+i*step
            if(tick>=pulse)break
            if(tick>=leadPulse)clicks.push({at:clock.ppqnToSeconds(tick)-origin,strong:i===0})
        }
        down+=n*step
    }
    return {leadPulse,leadSeconds:Math.max(0,origin),missing:Math.max(0,-origin),clicks}
}
