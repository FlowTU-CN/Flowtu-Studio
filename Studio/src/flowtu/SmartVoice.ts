import {checkStemVocals} from './StemVocalCheck.ts'
import type {VoiceCheck} from './music-separation'

// A quiet, closed-mouth melody can be tagged as Music with no Singing by
// YAMNet. Require several sustained, modulated notes before overriding that
// result. Strong periodicity by itself would also pick bass, synth and piano.
function humPitch(pcm:Float32Array, start:number, size:number, hz:number, power:number) {
    let left=0, mid=0
    const min=Math.max(2,Math.floor(hz/600)), max=Math.ceil(hz/90)
    for(let lag=min-1;lag<=max+1;lag++){
        let dot=0, energy=0
        for(let j=start;j<start+size-lag;j++){
            const x=pcm[j], y=pcm[j+lag]
            dot+=x*y
            energy+=x*x+y*y
        }
        const right=2*dot/energy
        if(lag>min&&mid>.86&&left<=mid&&mid>right){
            const period=lag-1+.5*(left-right)/(left-2*mid+right)
            // Goertzel power at the interpolated pitch and its first overtone.
            const ratio=(n:number)=>{
                const c=2*Math.cos(2*Math.PI*n/period)
                let a=0,b=0
                for(let j=start;j<start+size;j++){
                    const next=pcm[j]+c*a-b
                    b=a
                    a=next
                }
                return 2*(a*a+b*b-c*a*b)/(size*power)
            }
            const fundamental=ratio(1), overtone=ratio(2)
            if(fundamental>.60&&fundamental<.965&&overtone>.016&&fundamental+overtone>.77)
                return 69+12*Math.log2(hz/period/440)
            return
        }
        left=mid
        mid=right
    }
    return undefined
}

function hasHummedPhrase(audio:AudioBuffer) {
    // At most six seconds of read-only input regardless of project duration.
    // Analyze one channel rather than cancelling a phase-inverted stereo pair.
    const rate=audio.sampleRate, stride=Math.max(1,Math.round(rate/4400)), hz=rate/stride
    const size=Math.round(hz*.05), hop=Math.round(hz*.025)
    const width=Math.min(audio.length,Math.round(rate*3))
    const pcm=new Float32Array(Math.floor(width/stride))
    const notes=new Set<number>()
    let active=0, tonal=0, bends=0
    const starts=width===audio.length?[0]:[0,Math.max(width,audio.length-width)]
    for(const start of starts){
        const count=Math.min(pcm.length,Math.floor((audio.length-start)/stride))
        let channel=audio.getChannelData(0)
        if(audio.numberOfChannels>1){
            const other=audio.getChannelData(1)
            let diff=0
            for(let i=start;i<start+count*stride;i+=7)diff+=other[i]**2-channel[i]**2
            if(diff>0)channel=other
        }
        let dc=0, peak=0
        for(let i=0;i<count;i++){
            let x=0
            for(let j=0;j<stride;j++)x+=channel[start+i*stride+j]
            x/=stride
            dc+=.014*(x-dc)
            pcm[i]=x-dc
            peak=Math.max(peak,Math.abs(pcm[i]))
        }
        const gate=size*Math.max(.0004,peak*.05)**2
        let last=0, frames=0, delta=0, min=0, max=0, turns=0
        function endNote(){
            if(frames>=8&&max-min>=.12&&max-min<.8&&turns>=2){
                bends++
                notes.add(Math.round((min+max)/2))
            }
            frames=turns=delta=0
        }
        for(let i=0;i+size<=count;i+=hop){
            let power=0
            for(let j=i;j<i+size;j++)power+=pcm[j]**2
            if(power>=gate)active++
            const pitch=power>=gate?humPitch(pcm,i,size,hz,power):undefined
            if(pitch===undefined){endNote();continue}
            tonal++
            if(frames&&Math.abs(pitch-last)>.55)endNote()
            if(!frames)min=max=pitch
            else{
                const step=pitch-last
                if(step*delta<0&&Math.abs(step-delta)>.016)turns++
                delta=step
                min=Math.min(min,pitch)
                max=Math.max(max,pitch)
            }
            last=pitch
            frames++
        }
        endNote()
    }
    return active>=60&&tonal>=active*.68&&bends>=3&&notes.size>=3
}

/** Local suggestion for an unsigned selection only. An explicit user request
 * for humming still takes precedence over this fallible acoustic estimate. */
export async function inspectMusicVoice(audio:AudioBuffer,signal?:AbortSignal):Promise<VoiceCheck>{
    signal?.throwIfAborted()
    if(!(audio.duration>=.25&&audio.numberOfChannels>0&&audio.length>0&&audio.sampleRate>=8000))return 'unknown'
    const voice=await checkStemVocals(audio,signal)
    signal?.throwIfAborted()
    if(voice==='vocals'||audio.duration<1.5)return voice
    return hasHummedPhrase(audio)?'vocals':voice
}
