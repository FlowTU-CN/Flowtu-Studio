/** One input stream feeds the encoder and a read-only analyser. The analyser
 * never connects to speakers, so monitoring remains a separate DAW control. */
const rate=30
export function monitorTake(context:AudioContext,stream:MediaStream,start:number,trackId?:string,clock?:number){
    const started=performance.now()
    const duration=()=>clock===undefined?(performance.now()-started)/1000:Math.max(0,context.currentTime-clock)
    let source:MediaStreamAudioSourceNode|undefined, analyser:AnalyserNode|undefined
    let stopped:number|undefined
    const samples=new Float32Array(2048), peaks:number[]=[]
    try{
        analyser=context.createAnalyser()
        analyser.fftSize=samples.length
        source=context.createMediaStreamSource(stream)
        source.connect(analyser)
    }catch{
        // Keep the take and clock usable on devices without analyser support.
        source?.disconnect()
        analyser=undefined
    }
    function position(){
        if(stopped!==undefined)return stopped
        const elapsed=duration()
        const index=Math.floor(elapsed*rate)
        if(analyser && index>=peaks.length){
            analyser.getFloatTimeDomainData(samples)
            let peak=0
            for(let i=0;i<samples.length;i++)peak=Math.max(peak,Math.abs(samples[i]))
            // Index by elapsed time, not frame count. Background tabs can skip frames.
            peaks[index]=Math.min(1,peak)
        }
        return start+elapsed
    }
    function stop(){
        if(stopped===undefined){
            stopped=start+duration()
            source?.disconnect()
            analyser?.disconnect()
        }
        return stopped
    }
    return {start,trackId,peaks,position,stop}
}
export type RecordingPreview=ReturnType<typeof monitorTake>

/** Paint only the visible part of a take. The canvas stays viewport-sized
 * when zooming in on a long recording. No temporary regions enter undo. */
export function recordingLayer(scroller:HTMLElement,lanes:Map<string,HTMLElement>,empty:HTMLElement){
    let take:RecordingPreview|undefined, host:HTMLElement|undefined
    const clip=document.createElement('div'), wave=document.createElement('canvas')
    clip.className='ft-st-recording'
    clip.setAttribute('role','status')
    clip.setAttribute('aria-label','录音中')
    wave.setAttribute('aria-hidden','true')
    wave.height=128
    clip.append(wave)
    function set(next?:RecordingPreview){
        host?.parentElement?.classList.remove('is-recording')
        clip.remove()
        take=next
        lastCount=-1
        host=take?.trackId?lanes.get(take.trackId):take?empty:undefined
        scroller.classList.toggle('is-recording',!!take)
        if(!host)return
        host.parentElement?.classList.add('is-recording')
        host.append(clip)
        const view=scroller.getBoundingClientRect(), bounds=clip.getBoundingClientRect()
        if(bounds.top<view.top+46 || bounds.bottom>view.bottom-96)
            scroller.scrollTop+=bounds.top-view.top-Math.max(46,(view.height-bounds.height-96)/2)
    }
    let lastLeft=NaN,lastScale=NaN,lastCount=-1
    function draw(seconds:number,scale:number,scroll:number,available:number){
        if(!take || !host || available<=0 || scale<=0)return
        const {start,peaks}=take
        const origin=start*scale, length=Math.max(0,(seconds-start)*scale)
        clip.style.left=origin+'px'
        clip.style.width=length+'px'
        const left=Math.max(0,Math.floor(scroll-origin))
        if(left>length || origin>scroll+available)return
        const width=Math.ceil(available)+1
        if(wave.width===width && lastLeft===left && lastScale===scale && lastCount===peaks.length)return
        // CSS scales height with the lane. Fix the horizontal scale independently
        // or the canvas aspect ratio compresses the waveform behind the cursor.
        if(wave.width!==width)wave.width=width
        wave.style.width=width+'px'
        wave.style.left=left+'px'
        lastLeft=left;lastScale=scale;lastCount=peaks.length
        const ctx=wave.getContext('2d')
        if(!ctx)return
        const step=scale/rate, mid=wave.height/2
        ctx.clearRect(0,0,width,wave.height)
        ctx.fillStyle='#ffe1df'
        const end=Math.min(peaks.length,Math.ceil((left+width)/step))
        for(let i=Math.floor(left/step);i<end;i++){
            const height=Math.round(Math.sqrt(peaks[i]??0)*(mid-2))
            const x=Math.floor(i*step)
            if(height)ctx.fillRect(x-left,mid-height,Math.max(1,Math.floor((i+1)*step)-x),2*height)
        }
    }
    return {set,draw,get active(){return !!take}}
}
