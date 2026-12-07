export const analysisSampleRate=44100

/** The shared upload format is PCM16 at 44.1 kHz; inspect it without decoding audio. */
export async function analysisWavDuration(wav:Blob|ArrayBuffer):Promise<number> {
    const bytes=wav instanceof Blob?wav.size:wav.byteLength
    const head=wav instanceof Blob?await wav.slice(0,65536).arrayBuffer():wav.slice(0,65536)
    const view=new DataView(head),text=(p:number)=>String.fromCharCode(...new Uint8Array(head,p,4))
    const invalid=()=>new Error('Expected 44.1 kHz PCM16 WAV audio.')
    if(head.byteLength<44||text(0)!=='RIFF'||text(8)!=='WAVE'||view.getUint32(4,true)+8!==bytes)throw invalid()
    let channels=0
    for(let p=12;p+8<=head.byteLength;){
        const tag=text(p),size=view.getUint32(p+4,true)
        if(p+8+size>bytes)throw invalid()
        if(tag==='fmt '){
            if(size<16||p+24>head.byteLength||view.getUint16(p+8,true)!==1||
                view.getUint32(p+12,true)!==analysisSampleRate||view.getUint16(p+22,true)!==16)throw invalid()
            channels=view.getUint16(p+10,true)
            if(![1,2].includes(channels)||view.getUint16(p+20,true)!==channels*2||view.getUint32(p+16,true)!==analysisSampleRate*channels*2)throw invalid()
        }
        if(tag==='data'){
            if(!channels||!size||size%(channels*2))throw invalid()
            return size/channels/2/analysisSampleRate
        }
        p+=8+size+(size%2)
    }
    throw invalid()
}
