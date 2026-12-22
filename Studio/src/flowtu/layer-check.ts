// Check the actual cut, not a louder section elsewhere in the parent mix.
// Only attenuate the new fader and preview. Keep the original signed file intact.
export function layerLevel(audio:Pick<AudioBuffer,'sampleRate'|'length'|'numberOfChannels'|'getChannelData'>,
    offset:number,length:number,mixed:boolean){
    const from=Math.max(0,Math.round(offset*audio.sampleRate))
    const to=Math.min(audio.length,Math.round((offset+length)*audio.sampleRate))
    let peak=0
    for(let c=0;c<audio.numberOfChannels;c++){
        const samples=audio.getChannelData(c)
        for(let i=from;i<to;i++){
            const amplitude=Math.abs(samples[i])
            if(!Number.isFinite(amplitude))return {quiet:true,trimDb:0}
            if(amplitude>peak)peak=amplitude
        }
    }
    const ceilingDb=mixed?-1:-6
    return {quiet:peak<.0001,trimDb:Math.min(0,Math.floor((ceilingDb-20*Math.log10(peak||.0001))*10)/10)}
}
