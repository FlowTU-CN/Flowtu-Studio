import type {PitchSpan} from './StudioMidiPitch'
import {inspectHumPhrase} from './HumReview'
import {wrongPitches,maxRetakes,type Correction,type PhraseCheck} from './hum-lock'
import {humShift,spliceHum} from './HumSplice'
import {tuneVowel} from './HumTune'

type AudioPair={mix:AudioBuffer,voice:AudioBuffer}
type Job=AudioPair & {
    starts:readonly number[],spans:readonly PitchSpan[],signal:AbortSignal,valid:()=>boolean
    retake:(c:Correction)=>Promise<AudioPair>
}
type Patch={start:number,end:number,source:'lyria'|'local'}
const count=(checks:PhraseCheck[])=>checks.reduce((sum,c)=>sum+c.matched,0)

// The isolated lead is not necessarily at the level of the same singer in
// the stereo master. Reject weak correlation rather than doubling a voice.
function leadGain(mix:AudioBuffer,voice:AudioBuffer,start:number,end:number){
    let xx=0,xy=0,yy=0
    for(let c=0;c<mix.numberOfChannels;c++){
        const x=mix.getChannelData(c),y=voice.getChannelData(Math.min(c,voice.numberOfChannels-1))
        for(let i=Math.ceil(start*mix.sampleRate);i<Math.ceil(end*mix.sampleRate);i++){
            xx+=x[i]*x[i];xy+=x[i]*y[i];yy+=y[i]*y[i]
        }
    }
    return xy>.18*Math.sqrt(xx*yy)&&yy>0?Math.min(1.3,xy/yy):0
}

export async function repairHum(job:Job) {
    const {mix,voice,signal,spans,starts}=job
    const check=()=>{
        signal.throwIfAborted()
        if(!job.valid())throw Error('工程或选区已变化，请核对后再创建。')
    }
    const scan=async (buffer:AudioBuffer)=>{
        const values:PhraseCheck[]=[]
        for(const start of starts){
            check()
            values.push(await inspectHumPhrase(spans,buffer,start,signal))
        }
        check()
        return values
    }
    const original=await scan(voice)
    const before=count(original),total=original.reduce((sum,c)=>sum+c.total,0)
    let current=voice,accepted=original
    const windows:Patch[]=[]
    const report=()=>({mix,voice:current,before,after:count(accepted),total,windows})
    if(before===total||mix.sampleRate!==voice.sampleRate)return report()
    const notes=original.flatMap(p=>p.notes)
    if(notes.some((n,i)=>i>0&&n.from<notes[i-1].until-1e-6))return report()
    const admissible=(next:PhraseCheck[],baseline:PhraseCheck[])=>baseline.every((p,index)=>
        p.notes.every((n,i)=>!n.hit||(next[index].notes[i]?.hit&&next[index].notes[i].pitch===n.pitch)))
    const fittable=(start:number,end:number)=>start>=0&&end<=Math.min(mix.duration,voice.duration)&&leadGain(mix,voice,start,end)>0
    // Do not use Lyria's returned full song as the master. Even unedited
    // material can have different gain, codec delay and stereo content.
    for(const c of wrongPitches(original).filter(w=>fittable(w.start,w.end)).slice(0,maxRetakes)){
        check()
        try{
            const take=await job.retake(c)
            check()
            if(take.mix.sampleRate!==mix.sampleRate||take.voice.sampleRate!==mix.sampleRate)continue
            const shift=humShift(mix,take.mix,c)
            if(c.start+shift<0||c.end+shift>Math.min(take.voice.duration,take.mix.duration))continue
            const proposal=spliceHum(current,take.voice,[c],shift)
            const result=await scan(proposal)
            const tested=result.flatMap(p=>p.notes)
            if(count(result)<=count(accepted)||!admissible(result,accepted)
                ||!c.notes.every(n=>tested.some(t=>t.hit&&t.from===n.from&&t.pitch===n.pitch)))continue
            accepted=result
            current=proposal
            windows.push({start:c.start,end:c.end,source:'lyria'})
        }catch{check();break}
    }

    const pending:Patch[]=[]
    const tuned=new AudioBuffer({sampleRate:voice.sampleRate,length:voice.length,numberOfChannels:voice.numberOfChannels})
    for(const [j,p] of original.entries()){
        if(p.matched<3||p.matched<p.total*.35)continue
        for(const [i,n] of p.notes.entries()){
            const next=accepted[j].notes[i]
            if(n.hit||next.hit||n.support>=.52||n.support<.12&&n.heard===undefined||!fittable(n.from,n.until))continue
            await new Promise(resolve=>setTimeout(resolve,0))
            check()
            if(tuneVowel(voice,tuned,n))pending.push({start:n.from,end:n.until,source:'local'})
        }
    }
    // Re-run the independent pitch detector after the fades. Drop every
    // unresolved note, then re-check the final union against all prior hits.
    if(pending.length){
        const probe=await scan(spliceHum(current,tuned,pending))
        const hits=probe.flatMap(p=>p.notes)
        const improved=pending.filter(w=>hits.some((n,i)=>n.from===w.start&&n.hit&&n.pitch===notes[i].pitch))
        if(improved.length){
            const proposal=spliceHum(current,tuned,improved)
            const result=await scan(proposal)
            if(admissible(result,accepted)&&count(result)>count(accepted)&&improved.every(w=>
                result.some(p=>p.notes.some(n=>n.from===w.start&&n.hit)))){
                current=proposal
                accepted=result
                windows.push(...improved)
            }
        }
    }
    if(!windows.length)return report()
    const rendered=new AudioBuffer({sampleRate:mix.sampleRate,length:mix.length,numberOfChannels:mix.numberOfChannels})
    for(let c=0;c<mix.numberOfChannels;c++)rendered.getChannelData(c).set(mix.getChannelData(c))
    for(const {start,end} of windows.sort((a,b)=>a.start-b.start)){
        const gain=leadGain(mix,voice,start,end)
        for(let c=0;c<mix.numberOfChannels;c++){
            const k=Math.min(c,voice.numberOfChannels-1)
            const a=voice.getChannelData(k),b=current.getChannelData(k),out=rendered.getChannelData(c)
            for(let i=Math.ceil(start*mix.sampleRate);i<Math.ceil(end*mix.sampleRate);i++){
                if(a[i]!==b[i])out[i]=Math.max(-1,Math.min(1,out[i]+gain*(b[i]-a[i])))
            }
        }
    }
    check()
    return {...report(),mix:rendered}
}
