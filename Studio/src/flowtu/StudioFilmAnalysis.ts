import {studioFetch, studioRoutes, readStudioJson, StudioApiError} from './studio-api.ts'
import {wait} from './StudioVideoCues'
import type {PictureSource} from './StudioFilmstrip'
import {studioLanguage} from './studio-language'

export type FilmSource=PictureSource & {fps?:string,variable?:boolean,file?:File}
export type FilmAnalysis={
    arc:string,soundscape:string,events?:{name:string,prompt:string,start:number,end:number}[],
    speech:{status:'none'|'unavailable'|'uncertain'|'speech',lines:{start:number,end:number,text:string}[]},
    cues:{start:number,end:number,scene:string,emotion:string,music:string,sfx:string}[]
}
type Span={start:number,end:number}
type Sound={sound:'audio'|'none'|'unavailable',wav?:string}
const hz=16000
function wave(pcm:Float32Array){
    const data=new Uint8Array(44+pcm.length*2),view=new DataView(data.buffer)
    const label=(at:number,s:string)=>data.set(new TextEncoder().encode(s),at)
    const u32=(at:number,n:number)=>view.setUint32(at,n,true)
    const u16=(at:number,n:number)=>view.setUint16(at,n,true)
    label(0,'RIFF');u32(4,data.length-8);label(8,'WAVEfmt ');u32(16,16)
    u16(20,1);u16(22,1);u32(24,hz);u32(28,2*hz);u16(32,2);u16(34,16)
    label(36,'data');u32(40,pcm.length*2)
    for(let i=0;i<pcm.length;i++)view.setInt16(44+i*2,Math.round(32767*Math.min(1,Math.max(-1,pcm[i]))),true)
    let raw=''
    for(let i=0;i<data.length;i+=16384)raw+=String.fromCharCode(...data.subarray(i,i+16384))
    return btoa(raw)
}
// Decode only the requested timeline window. No permission to read the microphone,
// no live mixer capture, and no upload of the original file or its metadata.
async function soundtrack(file:File|undefined,start:number,duration:number,signal:AbortSignal):Promise<Sound>{
    if(!file)return {sound:'unavailable'}
    try{
        const {Input,BlobSource,ALL_FORMATS,AudioBufferSink}=await import('mediabunny')
        const input=new Input({source:new BlobSource(file),formats:ALL_FORMATS})
        try{
            const track=await input.getPrimaryAudioTrack()
            if(!track)return {sound:'none'}
            if(!await track.canDecode())return {sound:'unavailable'}
            const samples=new Float32Array(Math.round(duration*hz))
            let peak=0
            const sink=new AudioBufferSink(track)
            for await(const {buffer,timestamp} of sink.buffers(start,start+duration)){
                signal.throwIfAborted()
                const channels=Array.from({length:Math.min(buffer.numberOfChannels,3)},(_,i)=>buffer.getChannelData(i))
                const first=(timestamp-start)*hz,ratio=buffer.sampleRate/hz
                const stop=Math.min(samples.length,Math.ceil(first+buffer.length/ratio))
                for(let j=Math.max(0,Math.ceil(first));j<stop;j++){
                    const a=Math.max(0,Math.ceil((j-first)*ratio)),b=Math.min(buffer.length,Math.max(a+1,Math.ceil((j+1-first)*ratio)))
                    if(a>=b)continue
                    let sum=0
                    for(const channel of channels)for(let i=a;i<b;i++)sum+=channel[i]
                    samples[j]=sum/((b-a)*channels.length)
                    peak=Math.max(peak,Math.abs(samples[j]))
                }
            }
            if(peak<.001)return {sound:'none'}
            return {sound:'audio',wav:wave(samples)}
        }finally{input.dispose()}
    }catch{signal.throwIfAborted();return {sound:'unavailable'}}
}

async function storyFrames(url:string,start:number,duration:number,signal:AbortSignal){
    const video=document.createElement('video')
    video.muted=true;video.playsInline=true;video.preload='auto'
    const canvas=document.createElement('canvas'),tiny=document.createElement('canvas')
    const ctx=canvas.getContext('2d'),probe=tiny.getContext('2d',{willReadFrequently:true})
    if(!ctx||!probe||!url.startsWith('blob:'))throw Error('Cannot read video')
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(60000)])
    try{
        await wait(video,'loadeddata',deadline,()=>{video.src=url})
        const scale=Math.min(512/Math.max(video.videoWidth,video.videoHeight),1)
        canvas.width=Math.max(1,Math.round(scale*video.videoWidth));canvas.height=Math.max(1,Math.round(scale*video.videoHeight))
        tiny.width=24;tiny.height=14
        // Even sampling keeps quiet shots. Supplement it with the strongest cut candidates.
        const count=Math.min(150,Math.max(1,Math.ceil(duration*2.5)))
        const stride=Math.ceil(count/22)
        const frames:{at:number,jpeg:string,change:number,keep:boolean}[]=[]
        let last:Uint8ClampedArray|undefined
        for(let i=0;i<count;i++){
            deadline.throwIfAborted()
            const at=duration*i/count
            if(video.currentTime!==start+at)await wait(video,'seeked',deadline,()=>{video.currentTime=start+at})
            probe.drawImage(video,0,0,24,14)
            const pixels=probe.getImageData(0,0,24,14).data
            let diff=0
            if(last)for(let j=0;j<pixels.length;j++)diff+=Math.abs(pixels[j]-last[j])
            last=pixels
            const change=diff/(3*24*14*255),keep=i%stride===0||i===count-1
            if(!keep&&change<.095)continue
            ctx.drawImage(video,0,0,canvas.width,canvas.height)
            frames.push({at,jpeg:canvas.toDataURL('image/jpeg',.67),keep,change})
        }
        return frames.sort((a,b)=>Number(b.keep)-Number(a.keep)||b.change-a.change)
            .slice(0,32).sort((a,b)=>a.at-b.at).map(({at,jpeg})=>({at,jpeg}))
    }finally{video.removeAttribute('src');video.load()}
}

export async function analyzeFilm(source:FilmSource,area:Span,fps:number,signal:AbortSignal,progress:(part:number,total:number)=>void,soundEvents=false){
    const span=area.end-area.start,total=Math.ceil(span/90)
    if(total>100||span<.0999)throw Error('Select a shorter video range')
    const language=studioLanguage()
    const parts:FilmAnalysis[]=[]
    for(let i=0;i<total;i++){
        signal.throwIfAborted()
        progress(i+1,total)
        const from=i*span/total,duration=span/total,start=Math.max(0,area.start-source.offset+from)
        const frames=await storyFrames(source.url,start,duration,signal)
        const sound=await soundtrack(source.file,start,duration,signal)
        signal.throwIfAborted()
        const prior=parts.at(-1)
        const response=await studioFetch(studioRoutes['agent/video-brief'],{
            method:'POST',signal,headers:{'Content-Type':'application/json','x-flowtu-action':'video-brief'},
            body:JSON.stringify({frames,...sound,...(soundEvents?{soundEvents:true}:{}),language,duration,fps,sourceFps:source.fps?Number(source.fps):undefined,
                variable:!!source.variable,part:i+1,total,previous:prior?[prior.arc,prior.cues.at(-1)?.music].join(' ').slice(0,900):''})
        })
        const value=await readStudioJson(response)
        if(!response.ok)throw new StudioApiError(value.error==='key'?'Check your GPT key':
            typeof value.error==='string'&&value.error?value.error:
            response.status===409?'Video analysis in progress':response.status===429?'Model rate limit reached':'Video analysis failed')
        if(!Array.isArray(value.cues)||!Array.isArray(value.speech?.lines))throw Error('Video analysis failed')
        const result:FilmAnalysis=value
        for(const cue of [...result.cues,...result.speech.lines,...(result.events??[])]){cue.start+=from;cue.end+=from}
        parts.push(result)
    }
    return parts
}
