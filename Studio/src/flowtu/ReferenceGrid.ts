import type {Score} from './ScoreReview'

export type DetectedGrid={
    bpm:number, beats:number[], downbeats:number[], confidence?:number,
    meters?:{numerator:number,denominator:number,confidence?:number}[]
}
type Anchor={source:number,target:number}
export type Alignment={offset:number,markers:Anchor[],stretch:boolean,count:number}

export const downbeatsOf=(score:Score)=>score.beats.filter(b=>b.down&&b.start>=-.0005).map(b=>Math.max(0,b.start))
const median=(values:number[])=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]
const clean=(beats:number[],duration:number)=>beats.filter((t,i)=>Number.isFinite(t)&&t>=0&&t<duration&&(!i||t>beats[i-1]))
export function detectedMeter(data:DetectedGrid){
    const m=data.meters?.[0]
    if(!m||!Number.isInteger(m.numerator)||m.numerator<1||m.numerator>16||![2,4,8,16].includes(m.denominator))return
    return {n:m.numerator,d:m.denominator}
}
export function usableGrid(d:DetectedGrid){
    return Number.isFinite(d.bpm)&&d.bpm>=30&&d.bpm<=300&&(d.confidence??1)>=.45&&
        d.beats.length>=3&&d.downbeats.length>0
}

// Ignore isolated clicks and inspect channels independently (anti-phase stereo
// must not look silent). Only scan the part we could safely skip.
export function firstSound(audio:Pick<AudioBuffer,'length'|'numberOfChannels'|'sampleRate'|'getChannelData'>,limit:number){
    const block=Math.max(1,Math.round(audio.sampleRate*.005))
    const end=Math.min(audio.length,Math.ceil(limit*audio.sampleRate)+2*block)
    const channels=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i))
    let previous=false
    for(let i=0;i+block<=end;i+=block){
        const active=channels.some(samples=>{
            let energy=0
            for(let j=i;j<i+block;j++)energy+=samples[j]*samples[j]
            return energy>block*.003*.003
        })
        if(active&&previous)return (i-block)/audio.sampleRate
        previous=active
    }
    return undefined
}

// An overlong response can contain several seconds of digital silence.
// Detectors sometimes extrapolate beats backwards into this padding.
// Keep written rests and pickups. Only rebase a bar-aligned phrase with
// a matching attack and independently detected downbeats in the music.
export function planReferenceTake(score:Score,heard:DetectedGrid,duration:number,sourceAttack?:number,attack?:number){
    const normal=planAlignment(score,heard,duration)
    if(sourceAttack===undefined||sourceAttack>.1||attack===undefined||!usableGrid(heard)||
        attack-sourceAttack<Math.max(.45,60/score.bpm)||(downbeatsOf(score)[0]??Infinity)>.001)return normal
    const skip=Math.max(0,attack-Math.max(.005,sourceAttack))
    if(duration-skip<score.end-.001)return normal
    const inMusic=heard.downbeats.filter(t=>t>=attack-.075)
    if(!inMusic.length||Math.abs(inMusic[0]-attack)>.075)return normal
    const rebase=(times:number[])=>times.filter(t=>t>=attack-.075).map(t=>Math.max(0,t-skip))
    const plan=planAlignment(score,{...heard,beats:rebase(heard.beats),downbeats:rebase(inMusic)},duration-skip)
    if(!plan||plan.count<2||Math.abs(plan.offset)>.08)return normal
    // Never cut through the first transient just to remove detector jitter.
    if(!plan.stretch)return {...plan,offset:skip,markers:[{source:0,target:0},{source:duration-skip,target:duration-skip}]}
    return {...plan,offset:skip+plan.offset}
}

// For the first recording only. Keep its pickup when it's already on the timeline.
export function initialScore(duration:number,bpm:number,n:number,d:number,onset=0):Score{
    const beat=60/bpm*4/d,beats:Score['beats']=[]
    for(let i=0;onset+i*beat<duration-.00001;i++)
        beats.push({start:onset+i*beat,end:onset+(i+1)*beat,down:i%n===0,bar:1+Math.floor(i/n)})
    return {start:0,end:duration,bpm,meter:n+'/'+d,beats,chords:[]}
}

export function referenceGuide(score:Score){
    const down=downbeatsOf(score).map(t=>+t.toFixed(3))
    const beat=score.beats.find(b=>b.start>=-.0005)
    return ['Lock timing to '+score.bpm+' quarter-note BPM, '+score.meter+'. Keep pickup, bar phase, groove and tempo changes.',
        score.chords.length?'Follow these project chords (seconds from selection start): '+
            score.chords.slice(0,64).map(c=>+c.start.toFixed(3)+' '+c.name).join(', ')+'.':'',
        beat?'First grid pulse at '+Math.max(0,beat.start).toFixed(3)+' s from output start.':'',
        down.length?'Bar downbeats in output seconds: '+down.slice(0,160).join(', ')+'.':'Keep the partial bar. Do not reset the downbeat.',
        'No added intro, count-in or speed change.'].filter(Boolean).join(' ')
}

// Match downbeats, not the first loud note. Skip a missing leading bar, tolerate
// jitter, and never pair a dropped detection with the following bar by index.
export function planAlignment(score:Score,heard:DetectedGrid,duration:number):Alignment|undefined{
    if(!usableGrid(heard)||duration<=0)return
    const targets=downbeatsOf(score),source=clean(heard.downbeats,duration)
    if(!targets.length||!source.length)return
    const [n,d]=score.meter.split('/').map(Number)
    const meter=detectedMeter(heard)
    if(meter&&meter.n/meter.d!==n/d)return
    const bar=60/score.bpm*n*4/d
    const estimate=score.bpm/heard.bpm
    const scale=estimate>.78&&estimate<1.28?estimate:1
    let a=0,b=0
    if(targets.length>1&&source[0]/scale-targets[0]>bar*.57)a=1
    if(source.length>1&&targets[a]-source[0]/scale>bar*.57)b=1
    if(Math.abs(targets[a]-source[b]/scale)>bar*.57)return
    const pairs:Anchor[]=[{source:source[b],target:targets[a]}]
    for(let i=a+1,j=b+1;i<targets.length&&j<source.length;i++){
        const last=pairs.at(-1)!,dt=targets[i]-last.target
        const expected=source[b]+(i-a)*bar*scale
        // A variable-tempo performance may either follow the map or continue at
        // the starting tempo. Match against both, but limit any one stretch.
        const nominal=last.source+dt*scale
        const window=Math.min(bar*.36,dt*.32)
        while(j<source.length&&source[j]<Math.min(expected,nominal)-window)j++
        if(j===source.length)break
        const s=source[j]
        if(Math.min(Math.abs(s-expected),Math.abs(s-nominal))>window)continue
        const ratio=(s-last.source)/dt
        if(ratio<.77||ratio>1.3)return
        pairs.push({source:s,target:targets[i]})
        j++
    }
    if(Math.min(targets.length-a,source.length-b)>1&&pairs.length<2)return
    const first=pairs[0],last=pairs.at(-1)!
    const slope=pairs.length>1?(last.source-first.source)/(last.target-first.target):scale
    const offsets=pairs.map(p=>p.source-p.target)
    const typical=median(offsets)
    const stretch=pairs.length>1?offsets.some(o=>Math.abs(o-typical)>.032):Math.abs(scale-1)>.01
    const offset=stretch?first.source-first.target*slope:typical
    if(duration-offset<.05)return
    const markers:Anchor[]=[{source:0,target:0}]
    for(const p of pairs){
        if(p.target>.005&&p.source-offset>.005&&duration-p.source>.01)
            markers.push({source:p.source-offset,target:p.target})
    }
    const tail=markers.at(-1)!
    markers.push({source:duration-offset,target:tail.target+(duration-offset-tail.source)/slope})
    if(markers.some((m,i)=>!Number.isFinite(m.target)||i>0&&(m.source<=markers[i-1].source||m.target<=markers[i-1].target)))return
    return {offset,markers,stretch,count:pairs.length}
}
