import {analysisEndpoint, platformFetch} from './studio-transport.mjs'
import {WavFile} from '@opendaw/lib-dsp'
import {keyName} from './StudioConductor'
import {analyzeAudio} from './StudioHarmony'
import {interpretHarmony} from './StudioHarmonyMusic'

// Key detection is optional after a paid generation. Give each stage its own
// budget so a stalled local analyser still leaves time for the browser worker.
async function detectWithin(parent:AbortSignal,ms:number,detect:(signal:AbortSignal)=>Promise<string>){
    parent.throwIfAborted()
    const budget=new AbortController()
    const signal=AbortSignal.any([parent,budget.signal])
    const timer=setTimeout(()=>budget.abort(),ms)
    let stop:()=>void
    const expired=new Promise<string>(resolve=>{
        stop=()=>resolve('')
        signal.addEventListener('abort',stop,{once:true})
    })
    try{
        // startRendering has no cancellation API. Race it as well as the
        // requests, and keep observing late rejections after the race settles.
        const key=await Promise.race([detect(signal),expired])
        parent.throwIfAborted()
        return signal.aborted?'':key
    }catch{
        parent.throwIfAborted()
        return ''
    }finally{
        clearTimeout(timer)
        signal.removeEventListener('abort',stop!)
    }
}

// Analyse the returned full song, even if the DAW is about to adopt only a short selection.
// The key requested in a prompt is a hint to Lyria and may differ from the recording.
export async function generatedSongKey(buffer:AudioBuffer,bpm:number,signal:AbortSignal):Promise<string> {
    signal.throwIfAborted()
    if(buffer.duration<2)return ''
    const local=['127.0.0.1','localhost','[::1]'].includes(location.hostname)||
        (location.origin==='https://test0629.flowtu.cn'||import.meta.env.VITE_STUDIO_PRIVATE_ANALYSIS==='1'&&location.protocol==='https:')
    if(local&&buffer.duration<=480){
        const localKey=await detectWithin(signal,8000,async child=>{
            const status=await platformFetch(analysisEndpoint+'status',{signal:child,cache:'no-store'})
            if(!status.ok||!(await status.json())['chord-analysis'])return ''
            child.throwIfAborted()
            const offline=new OfflineAudioContext(Math.min(2,buffer.numberOfChannels),Math.ceil(buffer.duration*44100),44100)
            const src=offline.createBufferSource()
            src.buffer=buffer;src.connect(offline.destination);src.start()
            const rendered=await offline.startRendering()
            child.throwIfAborted()
            const wav=WavFile.encodeInts16(rendered)
            const result=await platformFetch(analysisEndpoint+'chord-analysis',{method:'POST',body:wav,headers:{'Content-Type':'audio/wav'},signal:child})
            if(!result.ok)return ''
            const t=(await result.json()).tonality
            return Number(t?.confidence)>=.4?keyName(t?.root+(t?.mode==='minor'?'m':'')):''
        })
        if(localKey)return localKey
    }
    // Anonymous links use only the browser worker. Never upload guest audio to a private host.
    return detectWithin(signal,4000,async child=>{
        const duration=Math.min(buffer.duration,180)
        const frames=Array.from({length:Math.min(buffer.numberOfChannels,2)},(_,i)=>buffer.getChannelData(i))
        const audio=await analyzeAudio({projectBpm:bpm,duration,tracks:[{lead:false,drums:false,
            slices:[{sampleRate:buffer.sampleRate,frames,from:0,at:0,duration}]}]},child)
        child.throwIfAborted()
        const until=duration*bpm/60,grid=Array.from({length:Math.ceil(until/2)},(_,i)=>i*2)
        const result=interpretHarmony({audio,notes:[],markers:[],key:'',grid,fromSeconds:s=>s*bpm/60,from:0,until})
        return result.keyConfidence>=.4?keyName(result.key):''
    })
}
