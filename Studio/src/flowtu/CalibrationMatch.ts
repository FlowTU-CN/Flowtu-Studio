export type PCM={frames:readonly Float32Array[],sampleRate:number}
type Anchor={source:number,target:number}
const fps=200,bands=7,block=64
const duration=(pcm:PCM)=>(pcm.frames[0]?.length??0)/pcm.sampleRate

// A 5 ms Haar spectrum on a common clock. Sum and difference pairs give
// octave bands without requiring an FFT or a second full-length PCM buffer.
function spectrum(pcm:PCM){
    const {frames,sampleRate}=pcm
    if(!Number.isFinite(sampleRate)||sampleRate<8000||sampleRate>192000||
        !frames.length||frames.length>2||frames.some(f=>f.length!==frames[0].length))return
    const count=Math.floor(duration(pcm)*fps)
    const energy=new Float32Array(count*bands),work=new Float64Array(block)
    const [left,right=left]=frames,step=sampleRate/(fps*block)
    let peak=0
    for(let i=0;i<count;i++){
        for(let j=0;j<block;j++){
            const x=(i*block+j)*step,k=Math.floor(x),next=Math.min(k+1,left.length-1)
            const a=left[k]+right[k],b=left[next]+right[next]
            work[j]=(a+(b-a)*(x-k))*.5
            peak=Math.max(peak,Math.abs(work[j]))
        }
        for(let size=block/2,band=0;size>=1;size/=2,band++){
            let power=0
            for(let j=0;j<size;j++){
                const a=work[2*j],b=work[2*j+1]
                work[j]=(a+b)*.5
                power+=(a-b)*(a-b)
            }
            energy[i*bands+band]=power/(4*size)
        }
        energy[i*bands+bands-1]=work[0]*work[0]
    }
    if(!Number.isFinite(peak)||peak<.0001)return

    // Compare changes in smoothed log power. This suppresses phase, gain
    // and sample-rate differences introduced by the old calibration render.
    const levels=new Float32Array(energy.length),motion=new Float32Array(energy.length)
    for(let b=0;b<bands;b++){
        let sum=0
        for(let i=0;i<count;i++){
            sum+=energy[i*bands+b]
            if(i>=7)sum-=energy[(i-7)*bands+b]
            if(i>=6)levels[(i-3)*bands+b]=Math.log(1e-8+Math.max(0,sum)/7)
        }
    }
    for(let i=12*bands;i<motion.length-12*bands;i++){
        const delta=levels[i+8*bands]-levels[i-8*bands]
        motion[i]=Math.min(3,Math.max(-3,delta))
    }
    return {levels,motion,count}
}

function series(data:Float32Array,stride=1){
    const count=Math.floor(data.length/(bands*stride))
    const values=stride===1?data:new Float32Array(count*bands)
    const energy=new Float64Array(count+1)
    for(let i=0;i<count;i++){
        let sum=0
        for(let b=0;b<bands;b++){
            const v=data[i*stride*bands+b]
            if(stride>1)values[i*bands+b]=v
            sum+=v*v
        }
        energy[i+1]=energy[i]+sum
    }
    return {values,energy,count}
}
type Series=ReturnType<typeof series>

function scoreAt(a:Series,b:Series,source:number,target:number,length:number){
    const power=(a.energy[source+length]-a.energy[source])*(b.energy[target+length]-b.energy[target])
    if(!(power>0))return 0
    let sum=0
    for(let i=source*bands,j=target*bands,end=j+length*bands;j<end;i++,j++)sum+=a.values[i]*b.values[j]
    return sum/Math.sqrt(power)
}

/** Recover the clocks of two complete, nearly equal-length renders, never
 * two user selections. Source is the original file, target the calibrated file.
 * This deliberately rejects uncertain legacy pairs instead of guessing. */
export function matchCalibration(original:PCM,calibrated:PCM):Anchor[]|undefined{
    const from=duration(original),to=duration(calibrated)
    if(![from,to].every(t=>t>=9&&t<=180)||Math.abs(from-to)>.01*to)return
    const a=spectrum(original),b=spectrum(calibrated)
    if(!a||!b)return
    const src=series(a.motion),dst=series(b.motion)
    const stride=5,coarseSrc=series(a.motion,stride),coarseDst=series(b.motion,stride)
    const windows=Math.round(to/3)
    const points:Anchor[]=[{source:0,target:0}]
    let total=0
    for(let n=0;n<windows;n++){
        const start=Math.round(n*b.count/windows),end=Math.round((n+1)*b.count/windows)
        const length=end-start,mid=(start+end)/2
        if(dst.energy[end]-dst.energy[start]<length*bands*.02)return
        const predicted=start+Math.round(mid*(from/to-1))
        const lo=Math.max(0,predicted-fps/2),hi=Math.min(a.count-length,predicted+fps/2)
        let best=0,at=-1
        for(let i=lo;i<=hi;i++){
            const score=scoreAt(src,dst,i,start,length)
            if(score>best){best=score;at=i}
        }
        if(best<.56)return
        total+=best

        // Search the entire original on a coarser grid for competing matches.
        // Refine the strongest rival at full resolution to catch repeated loops.
        const first=Math.ceil(start/stride),size=Math.floor(end/stride)-first
        let rival=0,other=-1
        for(let i=0;i+size<=coarseSrc.count;i++){
            if(Math.abs((i-first)*stride+start-at)<.15*fps)continue
            const score=scoreAt(coarseSrc,coarseDst,i,first,size)
            if(score>rival){rival=score;other=(i-first)*stride+start}
        }
        if(other>=0&&rival>best-.25){
            for(let i=Math.max(0,other-stride);i<=Math.min(a.count-length,other+stride);i++)
                if(scoreAt(src,dst,i,start,length)>=best-.07)return
        }

        // A common beat alone is insufficient. Require matching band levels
        // after removing the window's overall gain difference.
        let delta=0,error=0
        const offset=(at-start)*bands
        for(let i=start*bands;i<end*bands;i++)delta+=a.levels[i+offset]-b.levels[i]
        delta/=length*bands
        for(let i=start*bands;i<end*bands;i++)error+=Math.abs(a.levels[i+offset]-b.levels[i]-delta)
        if(error>length*bands*.58)return

        const previous=points[points.length-1]
        const target=mid/fps,source=(mid+at-start)/fps
        if(Math.abs(source-previous.source-(target-previous.target))>.03*(target-previous.target))return
        points.push({source,target})
    }
    const last=points[points.length-1]
    if(total/windows<.76||Math.abs(from-last.source-(to-last.target))>.03*(to-last.target))return
    points.push({source:from,target:to})
    return points
}
