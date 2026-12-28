import type {SongInfo} from './SongInfo'

function clean(value:unknown,limit:number){
    if(typeof value!=='string')return
    return value.replace(/\0/g,'').replace(/\r\n?/g,'\n').trim().slice(0,limit)
}

// Persist only named text fields. Provider responses, signing material and
// arbitrary properties of imported files do not belong in the project.
const limits={prompt:24000,creationDescription:1000,lyrics:64000,style:8000,plan:24000,modelLyrics:24000,analysisLyrics:64000,analysisStyle:8000}
export function normalizeSongInfo(value:unknown):SongInfo|undefined{
    if(!value||typeof value!=='object'||Array.isArray(value))return
    const fields=value as SongInfo
    const result:SongInfo={}
    for(const key of Object.keys(limits) as (keyof typeof limits)[]){
        const text=clean(fields[key],limits[key])
        if(text)result[key]=text
    }
    if(!Object.keys(result).length)return
    const {origin}=fields
    if(origin==='studio'||origin==='tags'||origin==='analysis')result.origin=origin
    return result
}

// RIFF INFO is byte-oriented. FFmpeg and many DAWs write UTF-8 into those
// fields, while the demuxer returns one character per byte. Preserve legacy
// Latin-1 text if strict UTF-8 decoding would fail.
function riffText(value:unknown){
    if(typeof value!=='string'||value.length>256000||!/[\x80-\xff]/.test(value)||/[^\x00-\xff]/.test(value))return value
    try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(value,c=>c.charCodeAt(0)))}
    catch{return value}
}

function addField(info:SongInfo,key:string,value:unknown){
    if(Array.isArray(value))value=value.find(v=>typeof v==='string'&&v.trim())
    if(typeof value!=='string'||!value.trim())return
    switch(key.toLowerCase().replace(/[\s_.-]+/g,'')){
        case 'prompt':case 'aiprompt':case 'musicprompt':case 'generationprompt':
        case 'originalprompt':case 'flowtuprompt':case 'suno:prompt':
        case '提示词':case '原始提示词':case '生成提示词':case '音乐提示词':
            info.prompt??=value
            break
        case 'lyrics':case 'uslt':case 'unsyncedlyrics':case 'unsynchronisedlyrics':
        case 'unsynchronizedlyrics':case '©lyr':case 'ilyr':case '歌词':
            info.lyrics??=value
            break
        case 'style':case 'musicstyle':case '风格':case '曲风':
            info.style??=value
    }
}

// Ordinary ID3 comments, descriptions and titles are not generation prompts.
// Accept only a named field in a JSON object or a line with an explicit label.
function labeledText(info:SongInfo,text:unknown){
    if(typeof text!=='string'||text.length>128000)return
    if(text.trimStart().startsWith('{')){
        try{
            const fields=JSON.parse(text)
            if(fields&&typeof fields==='object'&&!Array.isArray(fields))
                for(const [key,value] of Object.entries(fields))addField(info,key,value)
        }catch{/* A malformed comment is optional. */}
        return
    }
    for(const line of text.split(/[\r\n]+/)){
        const field=/^\s*([^:：=]{1,40})[:：=]\s*(.+)$/.exec(line)
        if(field)addField(info,field[1],field[2])
    }
}

// MediaBunny exposes these ID3 payloads as raw bytes. In COMM the field
// name precedes the comment. In SYLT each lyric ends with a 32-bit timestamp.
function id3Text(info:SongInfo,frame:unknown,synced:boolean){
    if(!(frame instanceof Uint8Array)||frame.length>512000||frame.length<5||frame[0]>3)return
    if(synced&&frame[5]!==1)return // SYLT also carries non-lyric cues.
    const encoding=frame[0],width=encoding===1||encoding===2?2:1
    let pos=synced?6:4
    let charset=['latin1','utf-16le','utf-16be','utf-8'][encoding]
    function read(bytes:Uint8Array){
        const from=pos
        if(encoding===1){
            if(bytes[pos]===0xfe&&bytes[pos+1]===0xff)charset='utf-16be'
            if(bytes[pos]===0xff&&bytes[pos+1]===0xfe)charset='utf-16le'
        }
        while(pos+width<=bytes.length&&(bytes[pos]||(width===2&&bytes[pos+1])))pos+=width
        const value=new TextDecoder(charset).decode(bytes.subarray(from,pos))
        pos+=width
        return value
    }
    const name=read(frame)
    if(!synced){
        addField(info,name,read(frame))
        return
    }
    const lines:string[]=[]
    while(pos<frame.length&&lines.length<32000){
        const text=read(frame)
        if(pos+4>frame.length)return
        lines.push(text)
        pos+=4
    }
    addField(info,'lyrics',lines.join(''))
}

// The generic MP4 reader omits iTunes freeform keys: its first child is
// 'mean' instead of 'data'. Walk just this metadata path and skip the audio.
async function freeform(info:SongInfo,file:Blob){
    const children:Record<string,string[]>={file:['moov'],moov:['udta','meta'],udta:['meta'],meta:['ilst'],ilst:[]}
    let remaining=512
    async function* boxes(parent:Blob,start=0){
        for(let pos=start;pos+8<=parent.size;){
            if(--remaining<0)return
            const header=new DataView(await parent.slice(pos,pos+16).arrayBuffer())
            const type=String.fromCharCode(...new Uint8Array(header.buffer,4,4))
            let size=header.getUint32(0)||parent.size-pos,width=8
            if(size===1){
                if(header.byteLength<16)return
                size=Number(header.getBigUint64(8))
                width=16
            }
            if(size<width||size>parent.size-pos)return
            yield {type,content:parent.slice(pos+width,pos+size)}
            pos+=size
        }
    }
    async function visit(parent:Blob,level:string):Promise<void>{
        for await(const {type,content} of boxes(parent,level==='meta'?4:0)){
            if(children[level].includes(type)){
                await visit(content,type)
            }else if(level==='ilst'&&type==='----'&&content.size<=256000){
                let name='',value=''
                for await(const part of boxes(content)){
                    if(part.type==='name')name=await part.content.slice(4).text()
                    if(part.type==='data'&&part.content.size>=8){
                        const format=new DataView(await part.content.slice(0,4).arrayBuffer()).getUint32(0)
                        if(format===1||format===2)value=new TextDecoder(format===1?'utf-8':'utf-16be')
                            .decode(await part.content.slice(8).arrayBuffer())
                    }
                }
                addField(info,name,value)
            }
        }
    }
    await visit(file,'file')
}

/** Inspect the original container before Studio converts the audio to PCM.
 * The demuxer reads tag blocks via Blob slices without decoding another copy. */
export async function readSongTags(file:Blob):Promise<SongInfo|undefined>{
    try{
        const head=String.fromCharCode(...new Uint8Array(await file.slice(0,12).arrayBuffer()))
        if(!/^(ID3|RIFF|RF64|fLaC|OggS|....ftyp)/s.test(head))return
        const {Input,BlobSource,ALL_FORMATS}=await import('mediabunny')
        const input=new Input({source:new BlobSource(file),formats:ALL_FORMATS})
        try{
            const tags=await input.getMetadataTags()
            const info:SongInfo={origin:'tags'}
            const riff=head.startsWith('RIFF')||head.startsWith('RF64')
            addField(info,'lyrics',tags.lyrics)
            const user=tags.raw?.TXXX
            const custom=user&&typeof user==='object'&&!(user instanceof Uint8Array)&&!Array.isArray(user)?user:{}
            for(const [key,value] of Object.entries(custom))addField(info,key,value)
            for(const [key,value] of Object.entries(tags.raw??{}))
                addField(info,key,riff&&key==='ILYR'?riffText(value):value)
            if(head.slice(4,8)==='ftyp'&&tags.raw?.['----']===null)
                try{await freeform(info,file)}catch{/* Keep the standard fields. */}
            if(!info.lyrics)id3Text(info,tags.raw?.SYLT??tags.raw?.SLT,true)
            id3Text(info,tags.raw?.COMM??tags.raw?.COM,false)
            if(riff){
                labeledText(info,riffText(tags.raw?.ICMT))
                labeledText(info,riffText(tags.raw?.TIT3))
                addField(info,'style',riffText(tags.raw?.IGNR))
            }
            labeledText(info,tags.comment)
            labeledText(info,tags.description)
            for(const [key,value] of Object.entries(custom))
                if(/^(comment|description)$/i.test(key))labeledText(info,value)
            addField(info,'style',tags.genre)
            return normalizeSongInfo(info)
        }finally{input.dispose()}
    }catch{
        // Missing, corrupt or unsupported tags must not prevent audio import.
        return undefined
    }
}
