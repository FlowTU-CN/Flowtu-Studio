const utf8=new TextDecoder('utf-8',{fatal:true})
function check(valid:unknown):asserts valid {
    if(!valid)throw Error('模板数据无效或超出限制。')
}
const crcTable=Uint32Array.from({length:256},(_,n)=>{
    for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)
    return n
})
export function checkWave(data:Uint8Array,seconds?:number){
    check(data.length>44)
    const view=new DataView(data.buffer,data.byteOffset,data.byteLength)
    const u16=(i:number)=>view.getUint16(i,true),u32=(i:number)=>view.getUint32(i,true)
    const fmt=u16(20),bits=u16(34),channels=u16(22),frame=channels*bits/8
    const rate=u32(24)
    check(seconds===undefined?fmt===3&&rate>=8000&&rate<=192000:rate===48000)
    check(u32(0)===0x46464952&&u32(4)===data.length-8&&u32(8)===0x45564157&&u32(12)===0x20746d66&&u32(16)===16)
    check((fmt===3&&bits===32||fmt===1&&(bits===16||bits===24))&&(channels===1||channels===2)&&
        u32(28)===rate*frame&&u16(32)===frame&&u32(36)===0x61746164&&u32(40)===data.length-44)
    const frames=(data.length-44)/frame
    check(Number.isInteger(frames)&&frames>0&&(seconds===undefined||frames<=rate*61&&Math.abs(frames/rate-seconds)<.1))
    if(fmt===3)for(let i=44;i<data.length;i+=4)check(Number.isFinite(view.getFloat32(i,true)))
    return {frames,rate}
}

// The publisher emits classic JSZip STORE with no descriptor, archive comment
// or directory entries. Read only contiguous spans. Never run an inflater.
export function readTemplateZip(bytes:Uint8Array,maxZip:number,maxCount:number){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    const u16=(i:number)=>view.getUint16(i,true),u32=(i:number)=>view.getUint32(i,true)
    const end=bytes.length-22
    check(end>=0&&bytes.length<=maxZip&&u32(end)===0x06054b50&&u32(end+4)===0&&u16(end+20)===0)
    const count=u16(end+10),directory=u32(end+16)
    check(count>0&&count<=maxCount&&count===u16(end+8)&&directory+u32(end+12)===end)
    const files=new Map<string,Uint8Array>()
    let local=0,central=directory
    for(let index=1;index<=count;index++){
        check(central+46<=end&&u32(central)===0x02014b50&&local+30<=directory&&u32(local)===0x04034b50)
        const flags=u16(central+8),size=u32(central+24),nameLength=u16(central+28),crc=u32(central+16)
        check((flags&~0x800)===0&&u16(local+6)===flags&&u16(central+10)===0&&u16(local+8)===0&&
            u32(central+42)===local&&u32(local+14)===crc&&size===u32(central+20)&&size===u32(local+18)&&size===u32(local+22))
        const start=local+30+nameLength+u16(local+28)
        check(nameLength<=512&&nameLength===u16(local+26)&&size>44&&start+size<=directory)
        const name=utf8.decode(bytes.subarray(local+30,local+30+nameLength))
        check(name===utf8.decode(bytes.subarray(central+46,central+46+nameLength)))
        check(!files.has(name)&&u16(central+32)===0&&u16(central+34)===0)
        const data=bytes.subarray(start,start+size)
        let sum=-1
        for(let i=0;i<data.length;i++)sum=crcTable[(sum^data[i])&255]^(sum>>>8)
        check((~sum>>>0)===crc)
        files.set(name,data)
        local=start+size
        central+=46+nameLength+u16(central+30)+u16(central+32)
    }
    check(local===directory&&central===end)
    return files
}

