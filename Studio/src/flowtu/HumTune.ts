import type {NoteCheck} from './hum-lock'

const unit=(x:number)=>Math.max(0,Math.min(1,x))

// Pitch synchronous overlap-add on the isolated singer. Estimate period from
// the actual vowel, not the score. Keep a shared phase map for both channels.
export function tuneVowel(voice:AudioBuffer,destination:AudioBuffer,note:NoteCheck):boolean {
    const rate=voice.sampleRate, period=rate/(440*2**((note.pitch-69)/12))
    const lo=Math.ceil(note.from*rate), hi=Math.ceil(note.until*rate)
    if(lo<0||hi>voice.length||hi-lo<rate*.09||period<rate/1050||period>rate/72)return false
    const channels=Array.from({length:voice.numberOfChannels},(_,c)=>voice.getChannelData(c))
    const mono=new Float32Array(hi-lo)
    for(const source of channels)for(let i=0;i<mono.length;i++)mono[i]+=source[lo+i]/channels.length
    const hop=Math.round(rate*.006), width=Math.round(Math.max(rate*.021,period*4))
    const stride=Math.max(1,Math.round(rate/12000))
    const frames=Math.ceil(mono.length/hop)
    const cycle=new Float64Array(frames),weight=new Float64Array(frames)
    let peak=0
    const rms=new Float64Array(frames)
    for(let f=0;f<frames;f++){
        const a=Math.max(0,Math.min(mono.length-width-Math.ceil(1.5*period),Math.round(f*hop-width/2-period/2)))
        let best=0,lag=0
        for(let j=Math.round(period*.725);j<=Math.round(period*1.38);j+=stride){
            let xx=0,xy=0,yy=0
            for(let k=a;k<a+width;k+=stride){
                const x=mono[k],y=mono[k+j]
                xy+=x*y;xx+=x*x;yy+=y*y
            }
            const score=xy/Math.sqrt(1e-15+xx*yy)
            if(score>best){best=score;lag=j;rms[f]=Math.sqrt(xx*stride/width)}
        }
        cycle[f]=lag||period
        weight[f]=unit((best-.47)/.29)
        peak=Math.max(peak,rms[f])
    }
    if(peak<.006)return false
    const threshold=Math.max(.003,peak*.078)
    let first=frames,last=-1,voiced=0
    for(let f=0;f<frames;f++){
        weight[f]*=unit((rms[f]-threshold)/threshold)
        if(weight[f]>.55){first=Math.min(f,first);last=f;voiced++}
    }
    if(voiced*hop<Math.max(.065*rate,.22*mono.length))return false
    // Stretch only a continuous, early-release vowel, never a word onset,
    // consonant, or the following note. Keep a short breath after release.
    let end=last
    while(end>first&&rms[end]<peak*.22)end--
    let onset=end
    while(onset>first&&weight[onset-1]>.35&&rms[onset-1]>threshold)onset--
    const hold=(end-onset)*hop
    const extra=hold>rate*.15?Math.max(0,Math.min(.255*rate,hold*.65,mono.length-end*hop-rate*.12)):0
    const anchor=onset*hop
    const map=(t:number)=>t<=anchor?t:t<=end*hop+extra?anchor+(t-anchor)*hold/(hold+extra):t-extra
    const frame=(i:number)=>Math.min(frames-1,Math.max(0,Math.round(i/hop)))
    // Refine each analysis epoch against the preceding glottal pulse. The
    // search stays near one period even with a loud second harmonic.
    const marks=[0]
    while(true){
        const prev=marks[marks.length-1],f=frame(prev)
        const p=cycle[f],half=Math.round(.49*p)
        let next=prev+Math.round(p),best=-Infinity
        if(weight[f]>.15&&prev>half&&next+half+p*.16<mono.length){
            for(let d=Math.round(.86*p);d<=1.14*p;d++){
                let xx=0,xy=0,yy=0
                for(let i=prev-half;i<=prev+half;i+=2){
                    const x=mono[i],y=mono[i+d]
                    xx+=x*x;xy+=x*y;yy+=y*y
                }
                const score=xy/Math.sqrt(xx*yy+1e-16)-.4*((d-p)/p)**2
                if(score>best){best=score;next=prev+d}
            }
        }
        if(next>=mono.length)break
        marks.push(next)
    }
    const norm=new Float32Array(mono.length)
    const out=channels.map(()=>new Float32Array(mono.length))
    for(let t=0,k=0;t<mono.length+period;t+=period){
        const sourceTime=map(t)
        while(k+1<marks.length&&marks[k+1]+marks[k]<2*sourceTime)k++
        const source=marks[k],dest=Math.round(t)
        const radius=Math.round(Math.max(period,cycle[frame(source)]))
        for(let j=Math.max(-radius,-source,-dest);j<=Math.min(radius,mono.length-source-1,mono.length-dest-1);j++){
            const w=.5+.5*Math.cos(Math.PI*j/radius)
            norm[dest+j]+=w
            for(let c=0;c<channels.length;c++)out[c][dest+j]+=channels[c][lo+source+j]*w
        }
        // Leave a little of the singer's natural vibrato.
        t+=Math.max(-.016,Math.min(.016,(cycle[frame(source)]/period-1)*.2))*period
    }
    for(let i=0;i<mono.length;i++){
        const f=frame(map(i))
        let w=(weight[Math.max(0,f-1)]+weight[f]*2+weight[Math.min(frames-1,f+1)])/4
        if(extra&&i>end*hop&&i<end*hop+extra)w*=1-.24*(i-end*hop)/extra
        // Rejoin the untouched signal through a smooth envelope.
        norm[i]=Math.max(1e-5,norm[i])
        for(let c=0;c<channels.length;c++)out[c][i]/=norm[i]
        norm[i]=w
    }
    for(let c=0;c<channels.length;c++){
        const dst=destination.getChannelData(c)
        let w=0
        for(let i=0;i<mono.length;i++){
            w+=(norm[i]-w)*Math.min(1,450/rate)
            dst[lo+i]=channels[c][lo+i]*(1-w)+out[c][i]*w
        }
    }
    return true
}
