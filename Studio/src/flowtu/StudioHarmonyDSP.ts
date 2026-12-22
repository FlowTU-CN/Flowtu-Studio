import {FFT} from '@opendaw/lib-dsp'
import {extractMelody, type PitchSpan} from './StudioMidiPitch'

export type SoundSlice={sampleRate:number;frames:readonly Float32Array[];from:number;at:number;duration:number}
export type SourceAudio={slices:SoundSlice[];lead:boolean;drums:boolean}
type Focus={from:number;until:number}
export type AnalysisInput={tracks:SourceAudio[];duration:number;projectBpm:number;focus?:Focus}
export type PartSummary={pitchClasses:number[]; attacks:number[]}
export type Spectrum={chroma:Float32Array; bpm:number; beatConfidence:number; melody:PitchSpan[]; parts?:PartSummary[]}

const rate=8000, size=2048
const windowed=Float32Array.from({length:size},(_,i)=>.5-.5*Math.cos(i*Math.PI*2/size))
const fft=new FFT(size)
export const hopSeconds=.1

// Each source uses its own timeline origin, loop pass and source offset. Never transfer the original buffers.
function read(slices:SoundSlice[],seconds:number) {
    const output=new Float32Array(Math.ceil(seconds*rate))
    for (const {sampleRate,frames,from,at,duration} of slices) {
        const ratio=sampleRate/rate, start=Math.round(from*sampleRate), base=Math.round(at*rate)
        const length=Math.min(Math.round(duration*rate),output.length-base)
        let source=frames[0], best=-1
        for (const channel of frames) {
            let energy=0
            for(let j=start;j<Math.min(channel.length,start+length*ratio);j+=43) energy+=(channel[j]??0)**2
            if(energy>best){source=channel;best=energy}
        }
        for(let i=0;i<length;i++) {
            const lo=start+Math.floor(i*ratio),hi=Math.min(source.length,start+Math.floor((i+1)*ratio))
            if(lo<0||hi<=lo)continue
            let sum=0
            for(let j=lo;j<hi;j++) sum+=source[j]
            output[i+base]+=sum/(hi-lo)
        }
    }
    return output
}

function accumulateChroma(data:Float32Array,chroma:Float32Array,weight:number,focus?:Focus) {
    const energy=new Float32Array(12)
    const real=new Float32Array(size),imag=new Float32Array(size),power=new Float32Array(size/2)
    const bins=new Float32Array(12)
    for (let k=0;k<chroma.length/12;k++) {
        const at=Math.round((k+.5)*hopSeconds*rate)-size/2
        for(let i=0;i<size;i++)real[i]=(data[at+i]??0)*windowed[i]
        imag.fill(0);fft.process(real,imag)
        let max=0
        for(let i=9;i<401;i++)max=Math.max(max,power[i]=real[i]**2+imag[i]**2)
        if(max<.0001)continue
        bins.fill(0)
        for(let i=10;i<400;i++) {
            const a=power[i-1],b=power[i],c=power[i+1]
            if(b<a || b<=c || b<max*.015)continue
            const hz=(i+.5*(a-c)/(a-2*b+c))*rate/size
            const pitch=69+12*Math.log2(hz/440), nearest=Math.round(pitch)
            const strength=Math.sqrt(b/max)*(1-.8*Math.abs(pitch-nearest))*(hz<180?1.25:hz>800?.65:1)
            bins[nearest%12]=Math.max(bins[nearest%12],strength)
        }
        for(let i=0;i<12;i++)chroma[k*12+i]+=weight*bins[i]
        // Capture an individual part's strongest pitch classes before its spectrum is summed.
        if(focus&&k*hopSeconds<focus.until&&(k+1)*hopSeconds>focus.from)
            for(let i=0;i<12;i++)energy[i]+=bins[i]
    }
    const peak=Math.max(...energy)
    return [...energy.keys()].filter(i=>energy[i]>.35*peak).sort((a,b)=>energy[b]-energy[a]).slice(0,4)
}

// Positive short-term energy changes, including high-frequency transients.
function accumulateOnsets(data:Float32Array, out:Float32Array,focus?:Focus) {
    const attacks:number[]=[]
    let prev=0,peak=0
    const flux=new Float32Array(out.length)
    for(let i=0;i<out.length;i++) {
        let power=0
        for(let j=i*80;j<Math.min(data.length,(i+1)*80);j++) {
            const x=data[j],dx=x-(data[j-1]??0)
            power+=x*x+dx*dx
        }
        const energy=Math.sqrt(power)
        peak=Math.max(peak,flux[i]=Math.max(0,energy-prev))
        prev=energy
    }
    if(peak<1e-4)return attacks
    // Suppress continuous beating of sustained notes and smooth sub-frame timing jitter.
    for(let i=1;i<out.length-1;i++){
        const value=Math.max(0,flux[i]/peak-.18)
        out[i-1]+=.45*value
        out[i]+=value
        out[i+1]+=.45*value
        if(focus && attacks.length<6 && value>.16 && flux[i]>=flux[i-1] && flux[i]>flux[i+1]){
            const offset=i/100-focus.from
            if(offset>=0 && i/100<focus.until && offset-(attacks.at(-1)??-1)>.07)attacks.push(offset)
        }
    }
    return attacks
}

function tempo(onsets:Float32Array, fallback:number) {
    const failed={bpm:fallback,beatConfidence:0}
    if(onsets.length<180)return failed
    let energy=0,peak=0
    for(const x of onsets){energy+=x*x;peak=Math.max(peak,x)}
    if(!peak||energy<peak*peak*2.5)return failed
    const similarity=(lag:number)=>{
        let dot=0
        const n=Math.floor(lag),frac=lag-n
        for(let i=n+1;i<onsets.length;i++) dot+=onsets[i]*(onsets[i-n]*(1-frac)+onsets[i-n-1]*frac)
        return dot/energy
    }
    let bpm=fallback,best=0
    for(let candidate=60;candidate<=190;candidate+=.5){
        const lag=6000/candidate
        const score=(similarity(lag)+.4*similarity(2*lag)+.2*similarity(3*lag))/1.6
        const prior=1+.07*Math.exp(-Math.abs(candidate-fallback)/5)
        if(score*prior>best){best=score*prior;bpm=candidate}
    }
    if(best<.21)return failed
    return {bpm,beatConfidence:Math.min(.96,Math.round(best*125)/100)}
}

export function analyzeSpectrum({tracks,duration,projectBpm,focus}:AnalysisInput):Spectrum {
    const parts:PartSummary[]=[]
    const onsets=new Float32Array(Math.ceil(100*duration))
    const drums=new Float32Array(onsets.length)
    const chroma=new Float32Array(12*Math.ceil(duration/hopSeconds))
    let melody:PitchSpan[]=[]
    for(const track of tracks) {
        const data=read(track.slices,duration)
        const attacks=accumulateOnsets(data,track.drums?drums:onsets,focus)
        const pitchClasses=track.drums?[]:accumulateChroma(data,chroma,track.lead&&tracks.length>1?.65:1,focus)
        if(focus)parts.push({pitchClasses,attacks})
        if(!track.drums&&track.lead)melody=extractMelody({sampleRate:rate,frames:[data]})
    }
    const groove=tempo(drums,projectBpm)
    return {chroma,melody,parts,...(groove.beatConfidence>=.32?groove:tempo(onsets,projectBpm))}
}
