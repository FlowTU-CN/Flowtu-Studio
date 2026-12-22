// 48 kHz stereo stays local. Build a bounded 24 kHz mono listening copy for GPT.
// Every segment is labelled in the request. Gaps between segments are not music.
export function wavBytes(channels,rate=48000){
    const n=channels[0].length,c=channels.length
    if(!n||c<1||c>2||channels.some(v=>v.length!==n))throw Error('音轨长度不一致。')
    const b=new Uint8Array(n*c*2+44),v=new DataView(b.buffer)
    const str=(at,s)=>b.set(new TextEncoder().encode(s),at)
    str(0,'RIFF');v.setUint32(4,b.length-8,true);str(8,'WAVEfmt ');v.setUint32(16,16,true)
    v.setUint16(20,1,true);v.setUint16(22,c,true);v.setUint32(24,rate,true)
    v.setUint32(28,rate*c*2,true);v.setUint16(32,c*2,true);v.setUint16(34,16,true)
    str(36,'data');v.setUint32(40,b.length-44,true)
    for(let i=0,at=44;i<n;i++)for(const channel of channels){
        if(!Number.isFinite(channel[i]))throw Error('音频采样无效。')
        v.setInt16(at,Math.round(Math.min(1,Math.max(-1,channel[i]))*32767),true);at+=2
    }
    return b
}
export function combine(channels,frames=channels[0][0].length){
    const out=[new Float32Array(frames),new Float32Array(frames)]
    for(const source of channels)for(let c=0;c<2;c++){
        const dst=out[c],src=source[c]??source[0]
        for(let j=0;j<Math.min(src.length,frames);j++)dst[j]+=src[j]
    }
    return out
}
function windowAudio(audio,seconds){
    const n=audio[0].length,m=Math.floor(seconds*48000)
    if(n<=m)return audio
    const chunk=Math.floor(m/3)
    return audio.map(x=>{
        const out=new Float32Array(3*chunk)
        for(const [i,pos] of [0,Math.floor((n-chunk)/2),n-chunk].entries())out.set(x.subarray(pos,pos+chunk),i*chunk)
        return out
    })
}
export function listeningCopy(pieces){
    let at=0
    const labels=[],blocks=[]
    for(const [name,audio,max] of pieces){
        if(!audio?.[0]?.length)continue
        const [l,r=l]=windowAudio(audio,max)
        const a=new Float32Array(Math.floor(l.length/2))
        for(let i=0;i<a.length;i++)a[i]=(l[2*i]+r[2*i]+l[2*i+1]+r[2*i+1])*.25
        labels.push((at/24000).toFixed(2)+'s '+name+(l.length<audio[0].length?' (start/mid/end excerpts)':''))
        blocks.push({a,at});at+=a.length+9600
    }
    if(!blocks.length||at>1900000)throw Error('无法制作回听片段。')
    const samples=new Float32Array(at-9600)
    let peak=1
    for(const {a,at} of blocks){for(const s of a)peak=Math.max(peak,Math.abs(s));samples.set(a,at)}
    if(peak>1)for(let i=0;i<samples.length;i++)samples[i]/=peak
    const bytes=wavBytes([samples],24000)
    let encoded=''
    for(let i=0;i<bytes.length;i+=24576)encoded+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)))
    return {audio:encoded,layout:'Listen in this order. 0.4s silence separates sections: '+labels.join(' / ')}
}
export function replaceRange(whole,patch,startFrame){
    return whole.map((v,i)=>{const x=v.slice();x.set(patch[i],startFrame);return x})
}
