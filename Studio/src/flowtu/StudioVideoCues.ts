// Visual hints only. This decoder never plays, transfers a frame or alters the Studio monitor.
type Frame = {time:number, rgb:Uint8ClampedArray, light:number}
const width=24, height=14
function difference(a:Frame,b:Frame){
    let delta=0
    for(let i=0;i<a.rgb.length;i+=4){
        for(let j=i;j<i+3;j++)delta+=Math.abs(a.rgb[j]-b.rgb[j])
    }
    return delta/(width*height*3*255)
}

export function wait(video:HTMLVideoElement,event:string,signal:AbortSignal,begin:()=>void){
    return new Promise<void>((resolve,reject)=>{
        signal.throwIfAborted()
        function cleanup(){
            video.removeEventListener(event,ready)
            video.removeEventListener('error',fail)
            signal.removeEventListener('abort',fail)
        }
        function ready(){cleanup();resolve()}
        function fail(){cleanup();reject(signal.reason??Error('Unreadable video'))}
        video.addEventListener(event,ready)
        video.addEventListener('error',fail)
        signal.addEventListener('abort',fail)
        try{begin()}catch{fail()}
    })
}

/** start and end are source seconds. Accent times are relative to start, never project time. */
export async function videoCueHint(url:string,start:number,end:number,signal:AbortSignal):Promise<string>{
    signal.throwIfAborted()
    if(!url.startsWith('blob:')||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||typeof document==='undefined')return ''
    const video=document.createElement('video')
    const timeout=new AbortController()
    const deadline=performance.now()+2450
    const timer=setTimeout(()=>timeout.abort(),2450)
    const abort=()=>timeout.abort(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    const check=()=>{
        if(performance.now()>=deadline)timeout.abort()
        timeout.signal.throwIfAborted()
    }
    try{
        const canvas=document.createElement('canvas')
        canvas.width=width;canvas.height=height
        const ctx=canvas.getContext('2d',{willReadFrequently:true})
        if(!ctx)return ''
        video.muted=true;video.playsInline=true;video.preload='auto'
        await wait(video,'loadedmetadata',timeout.signal,()=>{video.src=url})
        const span=Math.min(end,video.duration)-start
        if(!Number.isFinite(span)||span<.1||!video.videoWidth||!video.videoHeight)return ''
        const sample=async(time:number):Promise<Frame>=>{
            check()
            if(video.currentTime!==time||video.seeking){
                await wait(video,'seeked',timeout.signal,()=>{video.currentTime=time})
            }else if(video.readyState<2)await wait(video,'loadeddata',timeout.signal,()=>{})
            check()
            ctx.drawImage(video,0,0,width,height)
            const rgb=ctx.getImageData(0,0,width,height).data
            let sum=0
            for(let i=0;i<rgb.length;i+=4)sum+=.2126*rgb[i]+.7152*rgb[i+1]+.0722*rgb[i+2]
            return {time,rgb,light:sum/(width*height*255)}
        }
        const n=Math.max(4,Math.min(16,Math.ceil(span*3)))
        const frames:Frame[]=[]
        for(let i=0;i<n;i++)frames.push(await sample(start+span*(i+.5)/n))
        const light=frames.reduce((sum,f)=>sum+f.light,0)/n
        const changes=frames.slice(1).map((f,i)=>({i,delta:difference(frames[i],f)})).sort((a,b)=>b.delta-a.delta)
        const typical=changes[Math.floor(changes.length/2)].delta
        const exposure=light<.32?'dark':light>.67?'bright':'mid-tone'
        const motion=typical<.025?'little':typical>.14?'strong':'moderate'
        const accents:number[]=[]
        // Reject one-frame flashes. Narrow a few large jumps before suggesting hit points.
        for(const {i,delta} of changes){
            if(delta<Math.max(.17,typical*2.4)||accents.length>=3||performance.now()>deadline-500)break
            let left=frames[i],right=frames[i+1]
            if((i>0&&difference(frames[i-1],right)<delta*.4)||
                (i+2<n&&difference(left,frames[i+2])<delta*.4))continue
            for(let j=0;j<4&&right.time-left.time>.1&&performance.now()<deadline-450;j++){
                const mid=await sample((left.time+right.time)/2)
                if(difference(left,mid)>difference(mid,right))right=mid
                else left=mid
            }
            if(right.time-left.time<.55&&difference(left,right)>.7*delta)accents.push((left.time+right.time)/2-start)
        }
        check()
        const times=accents.sort((a,b)=>a-b).map(t=>t.toFixed(2)+'s').join(', ')
        return 'Sampled picture is '+exposure+' with '+motion+' visual change.'+
            (times?' Possible cuts near '+times+' from cue start.':'')
    }catch{
        signal.throwIfAborted()
        return ''
    }finally{
        clearTimeout(timer)
        signal.removeEventListener('abort',abort)
        video.removeAttribute('src')
        video.load()
    }
}
