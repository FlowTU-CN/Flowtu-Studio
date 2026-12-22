import {randomBytes} from 'node:crypto'
import {constants,createWriteStream} from 'node:fs'
import {lstat,mkdir,open,readdir,rename,rm,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {crc32} from 'node:zlib'
import {runningGateway} from './studio-room-bridge.mjs'

const base='/api/flowtu/templates',idPattern=/^[0-9a-f]{32}$/
const MB=1024*1024,demoLimit=24*MB,remixLimit=240*MB,projectLimit=512*MB
const assets={demo:'demo.wav',remix:'remix.zip',project:'project.flowtu'}
const maxFile={'meta.json':16384,'demo.wav':demoLimit,'remix.zip':remixLimit,'project.flowtu':projectLimit}
const utf8=new TextDecoder('utf-8',{fatal:true})
const missing='找不到该模板。'
class Fault extends Error{constructor(status,message){super(message);this.status=status}}
function check(ok,status=400,message='模板资料无效。'){if(!ok)throw new Fault(status,message)}
function json(res,status,value){
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
    res.end(JSON.stringify(value))
}

// A reverse proxy, LAN visitor or remote browser must never become the local author.
function localAuthor(req){
    const {host,origin,'sec-fetch-site':site}=req.headers
    if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
        !/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)||
        Number(host.split(':').at(-1))!==req.socket.localPort||
        Object.keys(req.headers).some(k=>/^(forwarded|via|x-forwarded-|x-real-ip|cf-)/.test(k))||
        site&&site!=='same-origin')return false
    return origin===(req.socket.encrypted?'https://':'http://')+host||(!origin&&req.method==='GET')
}
function metadata(data){
    check(data&&typeof data==='object')
    const {title,description,key,bpm,seconds,access,listed,onset,meter}=data
    for(const [text,max] of [[title,100],[description,2000],[key,32]])
        check(typeof text==='string'&&text.length<=max&&!/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(text))
    check(title.trim()&&Number.isFinite(bpm)&&bpm>=30&&bpm<=1000&&Number.isFinite(seconds)&&seconds>0&&seconds<=61&&
        typeof access==='string'&&Object.hasOwn(assets,access)&&typeof listed==='boolean')
    if(onset!==undefined)check(Number.isFinite(onset)&&onset>=0&&onset<=seconds)
    if(meter!==undefined)check(Array.isArray(meter)&&meter.length===2&&Number.isInteger(meter[0])&&
        meter[0]>=1&&meter[0]<=32&&[1,2,4,8,16,32].includes(meter[1]))
    return {title:title.trim(),description:description.trim(),key:key.trim(),bpm,seconds,access,listed,onset,meter}
}

// Accept only the Studio WAV layout (PCM or float, no extra metadata chunks).
function wave(b,seconds){
    const fmt=b.readUInt16LE(20),channels=b.readUInt16LE(22),rate=b.readUInt32LE(24)
    const bits=b.readUInt16LE(34),frame=channels*bits/8
    check(b.length>44&&b.toString('latin1',0,4)==='RIFF'&&b.readUInt32LE(4)===b.length-8&&
        b.toString('latin1',8,16)==='WAVEfmt '&&b.readUInt32LE(16)===16&&
        (fmt===1&&[16,24].includes(bits)||fmt===3&&bits===32)&&[1,2].includes(channels)&&
        (seconds===undefined?fmt===3&&rate>=8000&&rate<=192000:rate===48000)&&
        b.readUInt32LE(28)===rate*frame&&b.readUInt16LE(32)===frame&&
        b.toString('latin1',36,40)==='data'&&b.readUInt32LE(40)===b.length-44&&(b.length-44)%frame===0,
        400,'需要 Studio 导出的 WAV 音频。')
    const duration=(b.length-44)/(frame*rate)
    if(seconds!==undefined)check(duration<=61&&Math.abs(duration-seconds)<1/rate,400,'试听与分轨的时长不一致。')
    if(fmt===3)for(let i=44;i<b.length;i+=4)check(Number.isFinite(b.readFloatLE(i)))
}

// Read only Studio's JSZip STORE archives. Rebuild the validated entries to
// omit ZIP comments, hidden entries, embedded paths and external attributes.
async function archive(bytes,info){
    const {default:JSZip}=await import('jszip')
    const project=info.access==='project',max=project?513:64
    const end=bytes.lastIndexOf('PK\x05\x06','latin1')
    check(end>=0&&end+22+bytes.readUInt16LE(end+20)===bytes.length&&bytes.readUInt16LE(end+10)<=max)
    const source=await JSZip.loadAsync(bytes),zip=new JSZip(),files=new Map()
    let total=0
    for(const part of Object.values(source.files)){
        const data=part._data
        check(!part.dir&&part.name.length<=129&&part.unsafeOriginalName===part.name&&data.compression.magic==='\0\0'&&
            data.compressedSize===data.uncompressedSize,400,'请使用 Studio 导出的无压缩文件。')
        // STORE exposes exactly the original span. Read without inflating or copying.
        const raw=data.compressedContent
        const content=Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength)
        total+=content.length
        check(total<=bytes.length&&files.size<max)
        check(crc32(content)===(data.crc32>>>0),400,'文件校验失败。')
        files.set(part.name,content)
    }
    check(files.size>0&&files.size===bytes.readUInt16LE(end+10))
    if(project){
        const {validateTemplateManifest,checkFont}=await import('../src/flowtu/template-schema.mjs')
        const manifest=files.get('template.json')
        check(manifest&&manifest.length<=32*MB)
        const parsed=JSON.parse(utf8.decode(manifest))
        const resources=validateTemplateManifest(parsed)
        // Persist only validated values, including when JSON keys were repeated.
        const clean=Buffer.from(JSON.stringify(parsed))
        check(clean.length<=32*MB)
        files.set('template.json',clean)
        check(files.size===resources.length+1&&new Set(resources).size===resources.length)
        for(const name of resources){
            const file=files.get(name)
            check(file)
            if(name.endsWith('.wav'))wave(file)
            else checkFont(file)
        }
    }else{
        let index=0
        for(const [name,file] of files){
            const match=/^(\d\d) - ([^/\\:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]{1,120})\.wav$/.exec(name)
            check(match&&Number(match[1])===++index&&match[2].trim())
            wave(file,info.seconds)
        }
    }
    for(const [name,file] of files)zip.file(name,file,{createFolders:false})
    return zip
}

// Browser FormData and JSON requests include Content-Length. Read a bounded
// buffer once, retaining zero-copy file spans for projects up to 512 MiB.
async function body(req,limit){
    const length=Number(req.headers['content-length'])
    check(Number.isSafeInteger(length)&&length>0,411,'需要明确的上传长度。')
    check(length<=limit,413,'模板超过大小限制。')
    const bytes=Buffer.allocUnsafe(length)
    let offset=0
    for await(const chunk of req){
        check(offset+chunk.length<=length,413,'模板超过大小限制。')
        offset+=chunk.copy(bytes,offset)
    }
    check(offset===length)
    return bytes
}
function multipart(bytes,type){
    const m=/^multipart\/form-data;\s*boundary=(?:"([a-zA-Z0-9'()+_,.\/:=?-]{1,70})"|([a-zA-Z0-9'()+_,.\/:=?-]{1,70}))$/i.exec(type)
    check(m,415,'请使用表单上传模板。')
    const marker=Buffer.from('\r\n--'+(m[1]||m[2]))
    const fields=new Map()
    let pos=marker.length-2
    check(bytes.subarray(0,pos).equals(marker.subarray(2)))
    while(bytes.toString('latin1',pos,pos+2)==='\r\n'){
        const split=bytes.indexOf('\r\n\r\n',pos+2)
        check(split>=0&&split-pos<=2048&&fields.size<3)
        const headers=bytes.toString('latin1',pos+2,split)
        const part=/^content-disposition:\s*form-data;\s*name="(meta|demo|remix|project)"(?:;\s*filename="[^"\r\n]*")?(?:\r\ncontent-type:[^\r\n]*)?$/i.exec(headers)
        check(part&&!fields.has(part[1]))
        const end=bytes.indexOf(marker,split+4)
        check(end!==-1)
        fields.set(part[1],bytes.subarray(split+4,end))
        pos=end+marker.length
    }
    check(bytes.length-pos<=4&&/^--(?:\r\n)?$/.test(bytes.toString('latin1',pos)))
    return fields
}
async function upload(req){
    const type=req.headers['content-type']
    check(/^multipart\/form-data;/i.test(type),415,'请使用表单上传模板。')
    try{
        const form=multipart(await body(req,demoLimit+projectLimit+65536),type)
        const meta=form.get('meta'),demo=form.get('demo')
        check(meta&&meta.length<=maxFile['meta.json']&&demo)
        const info=metadata(JSON.parse(utf8.decode(meta)))
        check(demo.length<=demoLimit,413,'试听音频超过 24 MB。')
        wave(demo,info.seconds)
        const files={'demo.wav':demo}
        if(info.access==='demo'){
            check(form.size===2)
            return {info,files,size:demo.length}
        }
        const file=form.get(info.access),name=assets[info.access]
        check(form.size===3&&file)
        check(file.length<=maxFile[name],413,info.access==='project'?'工程超过 512 MB。':'分轨包超过 240 MB。')
        files[name]=await archive(file,info)
        return {info,files,size:demo.length+file.length}
    }catch(e){
        if(e instanceof Fault)throw e
        throw new Fault(400,'无法读取模板、试听音频或工程包。')
    }
}
async function update(req,root,id){
    check(req.headers['content-type']?.split(';')[0]==='application/json',415,'请使用 JSON 更新权限。')
    const bytes=await body(req,1024)
    let data
    try{data=JSON.parse(utf8.decode(bytes))}catch{throw new Fault(400,'权限设置无效。')}
    check(data&&typeof data==='object'&&Object.keys(data).length&&Object.keys(data).every(k=>k==='listed'||k==='access'))
    const item=await entry(root,id,true)
    const {access=item.access,listed=item.listed}=data
    check(typeof listed==='boolean'&&(access==='demo'||access===item.originalAccess),400,'无法授予未发布的模板权限。')
    const folder=join(root,id)
    if(access!=='demo'){
        const {file}=await readFile(folder,assets[access])
        await file.close()
    }
    const revised={...item,access,listed}
    const temp=join(folder,'.meta-'+randomBytes(8).toString('hex'))
    try{
        await writeFile(temp,JSON.stringify(revised),{mode:0o600,flag:'wx'})
        await rename(temp,join(folder,'meta.json'))
    }finally{await rm(temp,{force:true})}
    return revised
}

async function readFile(folder,name){
    check((await lstat(folder)).isDirectory(),404,missing)
    const file=await open(join(folder,name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    try{
        const stat=await file.stat()
        check(stat.isFile()&&stat.nlink===1&&stat.size<=maxFile[name],404,missing)
        return {file,size:stat.size}
    }catch(e){await file.close();throw e}
}
async function entry(root,id,owner=false){
    const {file}=await readFile(join(root,id),'meta.json')
    try{
        const data=JSON.parse(await file.readFile('utf8'))
        check(data.id===id&&Number.isSafeInteger(data.createdAt),404,missing)
        const item={id,createdAt:data.createdAt,...metadata(data)}
        const originalAccess=data.originalAccess??item.access
        check(typeof originalAccess==='string'&&Object.hasOwn(assets,originalAccess)&&
            (item.access==='demo'||originalAccess===item.access),404,missing)
        return owner?{...item,originalAccess}:item
    }finally{await file.close()}
}
async function ids(root){
    const folders=await readdir(root,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e})
    return folders.filter(d=>d.isDirectory()&&idPattern.test(d.name)).map(d=>d.name)
}
async function media(req,res,folder,name){
    const {file,size}=await readFile(folder,name)
    try{
        let start=0,end=size-1
        if(req.headers.range){
            const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
            if(m&&(m[1]||m[2])){
                start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]))
                if(m[1]&&m[2])end=Math.min(end,Number(m[2]))
            }else start=size
            if(start>end){res.setHeader('Content-Range','bytes */'+size);throw new Fault(416,'无效的音频范围。')}
            res.statusCode=206
            res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size)
        }
        res.setHeader('Accept-Ranges','bytes')
        res.setHeader('Content-Length',end-start+1)
        res.setHeader('Content-Type',name==='demo.wav'?'audio/wav':name==='remix.zip'?'application/zip':'application/octet-stream')
        if(name==='remix.zip')res.setHeader('Content-Disposition','attachment; filename="flowtu-remix.zip"')
        if(name==='project.flowtu')res.setHeader('Content-Disposition','attachment; filename="project.flowtu"')
        if(req.method==='HEAD')return res.end()
        await pipeline(file.createReadStream({start,end,autoClose:false}),res)
    }finally{await file.close()}
}

// Serialize assembly before buffering large multipart requests. The staging
// directory also acts as an exclusive quota lock across local Vite processes.
let tail=Promise.resolve(),queued=0
async function serialize(action){
    check(queued<4,429,'正在发布其他模板，请稍后再试。')
    queued++
    const task=tail.then(action)
    tail=task.catch(()=>{})
    try{return await task}finally{queued--}
}
async function publish(req,root,limit){
    const {info,files,size}=await upload(req)
    const id=randomBytes(16).toString('hex'),item={id,createdAt:Date.now(),...info}
    files['meta.json']=Buffer.from(JSON.stringify({...item,originalAccess:item.access}))
    const stage=join(root,'.publishing')
    await mkdir(root,{recursive:true,mode:0o700})
    await mkdir(stage,{mode:0o700}).catch(e=>{
        if(e.code==='EEXIST')throw new Fault(409,'正在发布其他模板，请稍后再试。')
        throw e
    })
    try{
        const all=await ids(root)
        let usage=0
        for(const key of all)for(const file of Object.keys(maxFile)){
            const stat=await lstat(join(root,key,file)).catch(e=>{if(e.code!=='ENOENT')throw e})
            usage+=stat?.size??0
        }
        const full='模板空间已满，请先撤下旧模板。'
        check(usage+size+files['meta.json'].length<=limit&&all.length<500,507,full)
        for(const [name,content] of Object.entries(files)){
            const path=join(stage,name)
            if(name==='remix.zip'||name==='project.flowtu'){
                // Stream the validated archive without allocating another project-sized buffer.
                await pipeline(content.generateNodeStream({compression:'STORE',streamFiles:false}),createWriteStream(path,{mode:0o600,flags:'wx'}))
            }else await writeFile(path,content,{mode:0o600,flag:'wx'})
            const bytes=(await lstat(path)).size
            check(bytes<=maxFile[name],413,'模板超过大小限制。')
            usage+=bytes
        }
        check(usage<=limit,507,full)
        await rename(stage,join(root,id))
        return item
    }catch(e){await rm(stage,{recursive:true,force:true});throw e}
}

export function createCommunityTemplates({directory=process.env.FLOWTU_TEMPLATE_DIR||join(homedir(),'.config/flowtu-workbench/community-templates'),
    author=false,maxBytes=1024*MB}={}){
    const root=resolve(directory)
    return async function templates(req,res,next){
        const [path,query]=req.url.split('?')
        if(path!==base&&!path.startsWith(base+'/'))return next()
        res.setHeader('Cache-Control','private, no-store')
        res.setHeader('X-Content-Type-Options','nosniff')
        res.setHeader('Cross-Origin-Resource-Policy','same-origin')
        res.setHeader('Referrer-Policy','no-referrer')
        try{
            const canPublish=author&&localAuthor(req)
            const read=req.method==='GET'||req.method==='HEAD'
            const [,id,file,extra]=path.slice(base.length).split('/')
            check(path===base||idPattern.test(id)&&extra===undefined&&(file===undefined||Object.values(assets).includes(file)),404,missing)
            if(!read){
                check(canPublish&&req.headers['x-flowtu-template']==='1',403,'仅允许本机作者发布或撤下模板。')
                if(req.method==='POST'&&!id)return json(res,201,await serialize(()=>publish(req,root,maxBytes)))
                if(req.method==='PATCH'&&id&&!file)return json(res,200,await serialize(()=>update(req,root,id)))
                check(req.method==='DELETE'&&id&&!file,405,'不支持该操作。')
                const folder=join(root,id),trash=join(root,'.removed-'+id)
                await entry(root,id)
                await rename(folder,trash)
                await rm(trash,{recursive:true,force:true})
                return json(res,200,{ok:true})
            }
            if(!id){
                const mine=new URLSearchParams(query).get('mine')==='1'
                check(!mine||canPublish,403,'仅允许本机作者查看未列出的模板。')
                const items=[]
                for(const key of await ids(root)){
                    const item=await entry(root,key,mine).catch(()=>null)
                    if(item&&(mine||item.listed))items.push(item)
                }
                const publicOrigin=mine&&req.socket.localPort===4189&&!process.env.FLOWTU_TEMPLATE_DIR
                    ? await runningGateway():undefined
                return json(res,200,{canPublish,publicOrigin,items:items.sort((a,b)=>b.createdAt-a.createdAt)})
            }
            const item=await entry(root,id)
            if(!file)return json(res,200,item)
            check(file==='demo.wav'||file===assets[item.access],404,missing)
            return await media(req,res,join(root,id),file)
        }catch(e){
            if(res.headersSent||res.destroyed){res.destroy();return}
            if(e instanceof Fault)return json(res,e.status,{error:e.message})
            if(['ENOENT','ELOOP','ENOTDIR'].includes(e.code))return json(res,404,{error:missing})
            return json(res,500,{error:'模板服务暂不可用。'})
        }
    }
}
export function communityTemplatesPlugin(){
    function install(server){server.middlewares.use(createCommunityTemplates({author:true}))}
    return {name:'flowtu-community-templates',configureServer:install,configurePreviewServer:install}
}
