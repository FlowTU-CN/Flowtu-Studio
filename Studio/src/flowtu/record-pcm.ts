import {AudioData,WavFile} from '@opendaw/lib-dsp'

const modules=new WeakMap<AudioContext,Promise<void>>()
type Block={frame:number,used:number,buffer:Float32Array[]}

// Use the audio render clock for bounded takes. Codecs such as Opus can
// otherwise drop a packet at Out. Unsupported hosts retain MediaRecorder.
export async function punchCapture(ctx:AudioContext,stream:MediaStream,channels:number){
    if(!ctx.audioWorklet||typeof AudioWorkletNode==='undefined')return
    let loading=modules.get(ctx)
    if(!loading){
        loading=ctx.audioWorklet.addModule((import.meta.env?.BASE_URL ?? '/') + 'flowtu-record-v1.js')
        modules.set(ctx,loading)
    }
    try{await loading}catch{modules.delete(ctx);return}
    const source=ctx.createMediaStreamSource(stream)
    const node=new AudioWorkletNode(ctx,'flowtu-record-v1',{
        channelCount:channels,channelCountMode:'explicit',numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],
        processorOptions:{channels}
    })
    const blocks:Block[]=[]
    let finish:()=>void
    const done=new Promise<void>(resolve=>{finish=resolve})
    node.port.onmessage=({data})=>{
        if(data.done)finish()
        else blocks.push(data)
    }
    node.onprocessorerror=()=>finish()
    const release=()=>{
        source.disconnect()
        node.disconnect()
        node.port.close()
        blocks.length=0
    }
    return {
        start(when:number,seconds:number){
            const from=Math.round(when*ctx.sampleRate)
            node.port.postMessage({from,until:from+Math.round(seconds*ctx.sampleRate)})
            source.connect(node)
            node.connect(ctx.destination) // output is always silence
            return done
        },
        async stop(name:string){
            node.port.postMessage({stop:true})
            let timeout=0
            try{
                await Promise.race([done,new Promise<void>(resolve=>{timeout=window.setTimeout(resolve,500)})])
                const last=blocks.at(-1)
                if(!last)throw Error('未录入声音，请检查麦克风。')
                const audio=AudioData.create(ctx.sampleRate,last.frame+last.used,channels)
                for(const {frame,used,buffer} of blocks){
                    for(let i=0;i<channels;i++)audio.frames[i].set(buffer[i].subarray(0,used),frame)
                }
                return new File([WavFile.encodeFloats(audio)],name+'.wav',{type:'audio/wav'})
            }finally{clearTimeout(timeout);release()}
        },
        release
    }
}
