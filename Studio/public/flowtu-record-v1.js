// Clock-gated microphone capture. Never forward microphone samples to the
// output or collect frames before punch-in / at or beyond punch-out.
class PunchCapture extends AudioWorkletProcessor {
    constructor({processorOptions:{channels}}){
        super()
        this.channels=channels
        this.from=Infinity
        this.until=Infinity
        this.reset()
        this.port.onmessage=({data})=>{
            if(data.stop){this.until=currentFrame;return}
            this.from=data.from
            this.until=data.until
        }
    }
    reset(){
        this.buffer=Array.from({length:this.channels},()=>new Float32Array(8192))
        this.used=0
    }
    flush(){
        if(!this.used)return
        this.port.postMessage({frame:this.frame,used:this.used,buffer:this.buffer},this.buffer.map(b=>b.buffer))
        this.reset()
    }
    process(inputs,outputs){
        const input=inputs[0]
        const next=currentFrame+outputs[0][0].length
        let start=Math.max(this.from,currentFrame)
        const end=Math.min(next,this.until)
        while(start<end){
            if(!this.used)this.frame=start-this.from
            const n=Math.min(end-start,this.buffer[0].length-this.used)
            for(let c=0;c<this.channels;c++){
                const src=input[c]||input[0]
                if(src)this.buffer[c].set(src.subarray(start-currentFrame,start-currentFrame+n),this.used)
            }
            this.used+=n
            start+=n
            if(this.used===this.buffer[0].length)this.flush()
        }
        if(next<this.until)return true
        this.flush()
        this.port.postMessage({done:true})
        return false
    }
}
registerProcessor('flowtu-record-v1',PunchCapture)
