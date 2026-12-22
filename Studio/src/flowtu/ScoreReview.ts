import {chordInfo} from './StudioHarmonyMusic'

export type Interval={start:number,end:number}
export type ScoreChord=Interval&{name:string}
export type Pulse=Interval&{down:boolean,bar:number}
export type Score=Interval&{chords:ScoreChord[],beats:Pulse[],bpm:number,meter:string}
export type Fault=Interval&{reason:string,expected?:string}
export type Review={faults:Fault[],uncertain:string[],method:string}
export const maxPatches=2
const letters='C C# D D# E F F# G G# A A# B'.split(' ')
const stamp=(s:number)=>s.toFixed(3)
const overlap=(a:Interval,b:Interval)=>Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start))

export function tones(name:string){
    const c=chordInfo(name)
    if(!c)return ''
    return c.degrees.map(n=>letters[(c.root+n)%12]).join(' ')
}
export function matchesChord(want:string,heard:string){
    const a=chordInfo(want),b=chordInfo(heard)
    return !!a&&!!b&&a.root===b.root&&a.degrees.join()===b.degrees.join()&&
        (!want.includes('/')||a.bass===b.bass)
}

// All times here are seconds from the beginning of the reference, including pickup and tempo changes.
export function scoreGuide(score:Score,focus:Interval=score){
    const changes=score.chords.filter(c=>overlap(c,focus)>0&&chordInfo(c.name)).map(c=>
        stamp(c.start)+'-'+stamp(c.end)+' '+c.name+' ('+tones(c.name)+')')
    const beats=score.beats.filter(b=>overlap(b,focus)>0).map(b=>(b.down?'|':'')+stamp(b.start))
    return ['Fixed score, reference seconds. Follow the chord tones, thirds and sevenths exactly. Keep the original groove. '+score.meter+'.',
        changes.length?'Harmony: '+changes.join(', ')+'.':'',
        'Beat grid (| downbeat): '+beats.join(' ')+'.'].filter(Boolean).join(' ')
}

export function assessScore(score:Score,observed:ScoreChord[],pulses:number[],downbeats:number[]):Review{
    const faults:Fault[]=[],uncertain:string[]=[]
    for(const c of score.chords){
        const duration=c.end-c.start
        if(duration<.12||!chordInfo(c.name)){uncertain.push('和弦过短或无法识别');continue}
        // Allow small detector boundary jitter, never substitute a different third or seventh.
        const pad=Math.min(.09,duration*.1), core={start:c.start+pad,end:c.end-pad}
        const heard=observed.filter(o=>overlap(o,core)>0&&chordInfo(o.name))
        const good=heard.reduce((t,o)=>t+(matchesChord(c.name,o.name)?overlap(o,core):0),0)
        if(good>=(core.end-core.start)*.80)continue
        const bad=heard.filter(o=>!matchesChord(c.name,o.name)).sort((a,b)=>overlap(b,core)-overlap(a,core))[0]
        if(!bad||overlap(bad,core)<(core.end-core.start)*.18){uncertain.push(c.name+' 证据不足');continue}
        faults.push({...c,expected:c.name,reason:bad.name+' → '+c.name})
    }
    const grid=score.beats.filter(b=>b.start>=score.start-.001&&b.start<score.end-.001)
    if(!grid.length||!pulses.length)uncertain.push('无法确认拍点')
    else for(const b of grid){
        const points=b.down?downbeats:pulses
        if(!points.length){uncertain.push('无法确认重拍');break}
        const delta=points.reduce((d,t)=>Math.min(d,Math.abs(t-b.start)),Infinity)
        if(delta>Math.min(.075,(b.end-b.start)*.14))faults.push({start:Math.max(b.start,score.start),end:Math.min(b.end,score.end),
            reason:(b.down?'重拍':'拍点')+'偏差 '+Math.round(delta*1000)+' ms'})
    }
    return {faults,uncertain,method:'和弦与拍点检测'}
}

export function nextPatch(review:Review,attempts:Interval[]){
    if(attempts.length>=maxPatches)return
    const candidates=review.faults.filter(f=>f.end-f.start>=.1)
    // Never expand to a union that might include correct measures. Try each bad interval before another pass.
    return candidates.find(f=>!attempts.some(a=>overlap(f,a)>.001))??candidates[0]
}

export function spliceInside(base:Float32Array,next:Float32Array,start:number,end:number,rate:number){
    const lo=Math.round(start*rate),hi=Math.round(end*rate)
    if(lo<0||hi<=lo||hi>Math.min(base.length,next.length))throw Error('局部重绘长度不足。')
    const fade=Math.min(Math.floor((hi-lo)/2),Math.round(.012*rate))
    for(let i=lo;i<hi;i++){
        const t=fade?Math.min(1,(i-lo)/fade,(hi-1-i)/fade):1
        base[i]+=(next[i]-base[i])*(t<1?Math.sin(t*Math.PI/2)**2:1)
    }
}

// An MP3 upload can add encoder padding. Measure a real common waveform outside
// the edit. Refuse low-correlation estimates rather than shifting a new phrase by its attack.
export function commonOffset(original:Float32Array,take:Float32Array,rate:number,range:Interval){
    const before=range.start,after=Math.min(original.length,take.length)/rate-range.end
    if(Math.max(before,after)<.4)return 0
    const first=Math.round((before>=after?Math.max(.14,before-1.2):range.end+.12)*rate)
    const last=Math.min(first+Math.round(.85*rate),Math.round((before>=after?before-.08:range.end+after-.13)*rate))
    const horizon=Math.round(rate*.12)
    if(last-first<rate*.14)return 0
    let best=0,offset=0
    const test=(lag:number,stride:number)=>{
        let a=0,b=0,ab=0
        for(let i=first;i<last;i+=stride){
            const x=original[i],y=take[i+lag]
            a+=x*x;b+=y*y;ab+=x*y
        }
        const corr=ab/Math.sqrt(a*b+1e-15)
        if(corr>best){best=corr;offset=lag}
    }
    const step=Math.max(1,Math.round(rate/12000))
    for(let lag=-horizon;lag<=horizon;lag+=step)test(lag,Math.max(1,Math.floor(rate/800)))
    const coarse=offset
    best=0
    for(let lag=coarse-step;lag<=coarse+step;lag++)test(lag,5)
    return best>.65?offset:0
}

// The lightweight detector does not receive the target symbol. Avoid inferring
// an inversion or a missing third from the chart when a recording is ambiguous.
export function chromaChord(bins:Float32Array){
    const peak=Math.max(...bins)
    if(!(peak>.001))return
    const notes=Array.from(bins,x=>x/peak)
    const choices:{name:string,score:number}[]=[]
    for(let root=0;root<12;root++){
        const at=(i:number)=>notes[(root+i)%12]
        if(at(0)<.4||at(7)<.18)continue
        const minor=at(3)>at(4),third=minor?at(3):at(4),other=minor?at(4):at(3)
        if(third<.23||third<other*1.35)continue
        const seventh=Math.max(at(10),at(11))
        if(seventh>.18&&(seventh<.26||Math.min(at(10),at(11))>.75*seventh))continue
        const suffix=seventh>.18?(at(10)>at(11)?'7':'maj7'):''
        const name=letters[root]+(minor?'m':'')+suffix
        // A much stronger unexplained note is evidence against this template.
        const explained=new Set([0,minor?3:4,7,...(suffix?[at(10)>at(11)?10:11]:[])])
        if(notes.some((energy,i)=>energy>.68&&!explained.has((i-root+12)%12)))continue
        const score=1.2*at(0)+third+at(7)-other*.6+(suffix?seventh-.15:0)
        choices.push({name,score})
    }
    choices.sort((a,b)=>b.score-a.score)
    if(!choices.length||choices.length>1&&choices[0].score-choices[1].score<.12)return
    return choices[0].name
}
