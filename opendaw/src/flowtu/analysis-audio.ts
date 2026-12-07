import {WavFile} from '@opendaw/lib-dsp'
import {studioAudioHeaders} from './studio-audio'

export async function encodeAnalysisWav(channels:readonly Float32Array[],rate:number,signal:AbortSignal):Promise<ArrayBuffer> {
    signal.throwIfAborted()
    if(!channels.length||channels.length>2||!channels[0].length||!Number.isFinite(rate)||rate<8000||rate>192000||
        channels.some(c=>c.length!==channels[0].length||c.some(v=>!Number.isFinite(v))))throw new Error('Invalid analysis audio.')
    let pcm=channels
    if(rate!==44100){
        const length=Math.max(1,Math.round(channels[0].length*44100/rate))
        const ctx=new OfflineAudioContext(channels.length,length,44100)
        const source=ctx.createBufferSource(),buffer=ctx.createBuffer(channels.length,channels[0].length,rate)
        channels.forEach((data,c)=>buffer.getChannelData(c).set(data))
        source.buffer=buffer;source.connect(ctx.destination);source.start()
        const resampled=await ctx.startRendering()
        signal.throwIfAborted()
        pcm=channels.map((_,c)=>resampled.getChannelData(c))
    }
    return WavFile.encodeInts16({sampleRate:44100,length:pcm[0].length,numberOfChannels:pcm.length,getChannelData:c=>pcm[c]})
}
export type AnalysisStem={name:string;audioBytes:number;downloadUrl:string}
const stemNames=['drums','bass','other','vocals'] as const
export async function downloadAnalysisStems(result:{stems:AnalysisStem[]},signal:AbortSignal):Promise<{name:string;audio:ArrayBuffer}[]> {
    if(!Array.isArray(result?.stems)||result.stems.length!==4||
        new Set(result.stems.map(s=>s.name)).size!==4||result.stems.some(s=>!stemNames.includes(s.name as typeof stemNames[number])))
        throw new Error('The analysis did not return all four stems.')
    const downloaded=[]
    let expectedFrames:number|undefined,expectedChannels:number|undefined
    for(const name of stemNames){
        signal.throwIfAborted()
        const stem=result.stems.find(s=>s.name===name)!
        if(typeof stem.downloadUrl!=='string'||!stem.downloadUrl.trim())throw new Error('Invalid stem download.')
        const url=new URL(stem.downloadUrl,location.href)
        if(!['https:','http:'].includes(url.protocol)||url.username||url.password||!Number.isSafeInteger(stem.audioBytes)||stem.audioBytes<44||stem.audioBytes>512*1024*1024)
            throw new Error('Invalid stem download.')
        const response=await fetch(url,{headers:studioAudioHeaders(url.href),credentials:url.origin===location.origin?'same-origin':'omit',signal})
        if(!response.ok||!response.headers.get('content-type')?.startsWith('audio/'))throw new Error('Stem download failed.')
        const audio=await response.arrayBuffer()
        if(audio.byteLength!==stem.audioBytes)throw new Error('The stem download was incomplete.')
        const {frames,channels}=stemWaveInfo(audio)
        if(expectedFrames!==undefined&&(frames!==expectedFrames||channels!==expectedChannels))throw new Error('The stems are not aligned.')
        expectedFrames=frames;expectedChannels=channels
        downloaded.push({name,audio})
    }
    return downloaded
}
export function stemWaveInfo(buffer:ArrayBuffer):{frames:number;channels:number} {
    const view=new DataView(buffer),text=(offset:number)=>String.fromCharCode(...new Uint8Array(buffer,offset,4))
    if(buffer.byteLength<44||text(0)!=='RIFF'||text(8)!=='WAVE'||view.getUint32(4,true)+8!==buffer.byteLength)throw new Error('Invalid stem WAV.')
    let channels=0,dataBytes=0
    for(let offset=12;offset+8<=buffer.byteLength;){
        const tag=text(offset),size=view.getUint32(offset+4,true)
        if(offset+8+size>buffer.byteLength)throw new Error('Truncated stem WAV.')
        if(tag==='fmt '){
            if(size<16||view.getUint16(offset+8,true)!==1||view.getUint32(offset+12,true)!==44100||view.getUint16(offset+22,true)!==16)
                throw new Error('Expected 44.1 kHz PCM16 stems.')
            channels=view.getUint16(offset+10,true)
        }
        if(tag==='data')dataBytes=size
        offset+=8+size+(size%2)
    }
    if(![1,2].includes(channels)||dataBytes<=0||dataBytes%(channels*2))throw new Error('Invalid stem audio data.')
    return {channels,frames:dataBytes/channels/2}
}
