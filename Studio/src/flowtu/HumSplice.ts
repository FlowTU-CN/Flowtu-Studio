type Interval = {start:number,end:number}

/** [start, end) in seconds. Positive shift reads later samples from the candidate. */
export function spliceHum(original:AudioBuffer,candidate:AudioBuffer,windows:readonly Interval[],shift=0):AudioBuffer {
    const {sampleRate,numberOfChannels,length}=original
    if(candidate.sampleRate!==sampleRate||!Number.isFinite(shift))throw RangeError('音频格式无效。')
    const offset=Math.round(shift*sampleRate)
    const spans:Interval[]=[]
    for(const {start,end} of windows){
        if(!Number.isFinite(start)||!Number.isFinite(end))continue
        const a=Math.max(0,-offset,Math.ceil(start*sampleRate))
        const b=Math.min(length,candidate.length-offset,Math.ceil(end*sampleRate))
        if(a<b)spans.push({start:a,end:b})
    }
    // Overlapping fixes are a single edit. Leave even a one-sample gap intact.
    const merged:Interval[]=[]
    for(const span of spans.sort((a,b)=>a.start-b.start)){
        const last=merged.at(-1)
        if(last&&last.end>=span.start)last.end=Math.max(last.end,span.end)
        else merged.push(span)
    }
    const result=new AudioBuffer({sampleRate,numberOfChannels,length})
    const out=Array.from({length:numberOfChannels},(_,c)=>{
        const pcm=result.getChannelData(c)
        pcm.set(original.getChannelData(c))
        return pcm
    })
    const input=Array.from({length:candidate.numberOfChannels},(_,c)=>candidate.getChannelData(c))
    const read=(channel:number,index:number)=>numberOfChannels===1&&input.length>1?
        (input[0][index]+input[1][index])*.5:input[input.length===1?0:channel][index]
    const channels=input.length===1?numberOfChannels:Math.min(numberOfChannels,input.length)
    for(const {start,end} of merged){
        const fade=Math.min(Math.round(.012*sampleRate),Math.floor((end-start-1)/2))
        if(fade<1)continue
        // One gain per edit preserves stereo balance. A hot replacement never
        // normalizes the rest of the song or other independent repairs.
        let peak=0
        for(let c=0;c<channels;c++)for(let i=start+1;i<end-1;i++){
            const x=read(c,i+offset)
            if(Number.isFinite(x))peak=Math.max(peak,Math.abs(x))
        }
        const gain=peak>1?.99/peak:1
        // Complementary raised cosines sum to unity even on coherent material.
        for(let i=start+1;i<end-1;i++){
            const edge=Math.min(i-start,end-1-i)
            const mix=edge>=fade?1:.5-.5*Math.cos(Math.PI*edge/fade)
            for(let c=0;c<channels;c++){
                const x=read(c,i+offset)
                if(!Number.isFinite(x))continue
                const y=out[c][i]*(1-mix)+x*gain*mix
                out[c][i]=Math.max(-1,Math.min(1,y))
            }
        }
    }
    return result
}

/** Estimate a constant delay, never a tempo change. Only use unchanged
 * neighbours, excluding the repair interval in both buffers at every lag. */
export function humShift(original:AudioBuffer,candidate:AudioBuffer,window:Interval):number {
    const rate=original.sampleRate
    if(candidate.sampleRate!==rate||!Number.isFinite(window.start+window.end))return 0
    const start=Math.max(0,Math.ceil(window.start*rate)),end=Math.min(original.length,Math.ceil(window.end*rate))
    if(end<=start)return 0
    const radius=Math.floor(.25*rate),probes=56
    const scores=new Float32Array(radius*2+1),indices=new Int32Array(probes),ref=new Float64Array(probes)
    const votes:number[]=[]
    function scan(a:number,b:number,before:boolean){
        const from=Math.max(0,a),to=Math.min(original.length,b)
        if(to-from<Math.max(probes,.045*rate))return
        const lo=Math.max(-radius,(before?0:end)-from)
        const hi=Math.min(radius,(before?Math.min(start,candidate.length):candidate.length)-to)
        if(hi-lo<.05*rate)return
        // Irregular probes keep the full sample resolution of the lag search
        // without performing a whole-song correlation on the UI thread.
        for(let j=0;j<probes;j++)indices[j]=from+Math.floor((j+(j*.618033989)%1)*(to-from)/probes)
        let power=0,channel=0
        for(let c=0;c<Math.min(2,original.numberOfChannels);c++){
            const pcm=original.getChannelData(c)
            let sum=0,energy=0
            for(const index of indices){
                const x=pcm[index]
                sum+=x;energy+=x*x
            }
            energy-=sum*sum/probes
            if(energy>power){
                power=energy;channel=c
                for(let j=0;j<probes;j++)ref[j]=pcm[indices[j]]-sum/probes
            }
        }
        if(power<probes*1e-8)return
        const pcm=candidate.getChannelData(Math.min(channel,candidate.numberOfChannels-1))
        let best=0,lag=0
        for(let k=lo;k<=hi;k++){
            let sum=0,energy=0,dot=0
            for(let j=0;j<probes;j++){
                const x=pcm[indices[j]+k]
                sum+=x;energy+=x*x;dot+=x*ref[j]
            }
            energy-=sum*sum/probes
            const score=energy>probes*1e-8?dot/Math.sqrt(power*energy):0
            scores[k+radius]=score
            if(score>best){best=score;lag=k}
        }
        if(best<.8)return
        // Repeated beats and sustained tones have competing peaks.
        for(let k=lo;k<=hi;k++)if(Math.abs(k-lag)>.001*rate&&scores[k+radius]>best-.05)return
        // Verify the winning hypothesis on every frame. A loud harmonic can
        // otherwise line up by chance at a handful of probe positions.
        const source=original.getChannelData(channel),n=to-from
        let sx=0,sy=0,xx=0,yy=0,xy=0
        for(let i=from;i<to;i++){
            const x=source[i],y=pcm[i+lag]
            sx+=x;sy+=y;xx+=x*x;yy+=y*y;xy+=x*y
        }
        xx-=sx*sx/n;yy-=sy*sy/n
        if(xx>n*1e-8&&yy>n*1e-8&&xy-sx*sy/n>.8*Math.sqrt(xx*yy))votes.push(lag)
    }
    // Fit disjoint blocks to the available material on each side. A repair
    // touching the beginning or end can still be measured on its other side.
    const guard=Math.round(.012*rate)
    for(const before of [true,false]){
        const span=Math.min(Math.round(.56*rate),before?start:original.length-end)-guard
        const count=Math.min(4,Math.floor(span/(.046*rate)))
        for(let i=0;i<count;i++){
            const x=guard+Math.floor(span*i/count),y=guard+Math.floor(span*(i+1)/count)
            if(before)scan(start-y,start-x,true)
            else scan(end+x,end+y,false)
        }
    }
    votes.sort((a,b)=>a-b)
    if(votes.length<2||votes[votes.length-1]-votes[0]>Math.max(1,.00025*rate))return 0
    return votes[Math.floor(votes.length/2)]/rate
}
