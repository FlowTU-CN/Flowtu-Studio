import {WavFile} from '@opendaw/lib-dsp'

export const referenceRate=44_100

// renderSection returns fresh, independently owned channel views. Reuse the
// first render as the accumulator. Never pass cached project samples here.
export async function referenceWav(tracks:number,signal:AbortSignal,
    render:(index:number)=>Promise<readonly Float32Array[]>){
    signal.throwIfAborted()
    const first=await render(0)
    signal.throwIfAborted()
    const left=first[0],right=first[1]??left
    const length=left.length
    // Preserve anti-phase signals. Only a mono stem in a multitrack mix needs
    // a separate right accumulator before other stereo tracks are added.
    const mix=[left,tracks>1&&left===right?right.slice():right]
    if(tracks>1){
        for(let i=0;i<tracks;i++){
            const channels=i===0?mix:await render(i)
            signal.throwIfAborted()
            for(let c=0;c<2;c++){
                const input=channels[c]??channels[0],out=mix[c]
                if(input.length!==length)throw Error('音频渲染长度不一致。')
                for(let offset=0;offset<length;offset+=1_048_576){
                    const end=Math.min(length,offset+1_048_576)
                    if(i===0){
                        for(let k=offset;k<end;k++)out[k]/=tracks
                    }else{
                        for(let k=offset;k<end;k++)out[k]+=input[k]/tracks
                    }
                    if(end<length){
                        await new Promise<void>(resolve=>setTimeout(resolve,0))
                        signal.throwIfAborted()
                    }
                }
            }
        }
    }
    return WavFile.encodeInts16({sampleRate:referenceRate,length,numberOfChannels:2,getChannelData:i=>mix[i]})
}
