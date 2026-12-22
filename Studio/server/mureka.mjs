import {prepare,sourceInput,recipient,murekaKey,oversized,readLimited,transient} from './mureka-common.mjs'
export {readMurekaKey} from './mureka-common.mjs'
export {createMurekaMusic} from './mureka-music.mjs'
import {Writable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {setTimeout as wait} from 'node:timers/promises'
import JSZip from 'jszip'
import {fail} from './lyria-session.mjs'

// https://platform.mureka.cn/docs/api/operations/post-v1-song-stem.html
// V2 returns only detected parts. A single submission covers the whole selection.
const model='audio-separation-2'
const names={
    Vocals:['vocals','vocal'],Drums:['drums','drum'],Bass:['bass'],Guitar:['guitar'],
    Piano:['piano'],Keys:['keys','keyboard','keyboards'],Strings:['strings','string'],Synth:['synth','synthesizer'],
    Flute:['flute'],Brass:['brass','brassandwoodwinds','brasswoodwinds','brassandwoodwind'],
    FX:['fx','effects'],Other:['other','others']
}
const instruments=Object.keys(names)
const labels=new Map(Object.entries(names).flatMap(([label,files])=>files.map(name=>[name,label])))
const badArchive=()=>fail(502,'Mureka 返回的分轨包不完整或格式有误，未导入。请先核对用量。')

// One local adapter per server. Never persist the key, source, ZIP or signed URL.
// Ten minutes from submission success, not ten minutes from the last lookup.
// Retain at most 16 private download tickets and 192 MiB of validated archives.
// Eviction of ZIP bytes leaves the ticket usable without a second paid POST.
function recentJobs(){
    const jobs=new Map(),ttl=600000,budget=192*1024**2
    let total=0
    function discard(job){
        total-=job.bytes?.length??0
        job.bytes=undefined
    }
    function remove(id){
        const job=jobs.get(id)
        if(!job)return
        clearTimeout(job.timer)
        discard(job)
        jobs.delete(id)
    }
    return {
        get(id){
            const job=jobs.get(id)
            if(!job)return
            if(job.expires<=Date.now()){remove(id);return}
            jobs.delete(id)
            jobs.set(id,job)
            return job
        },
        add(id,url,duration){
            if(jobs.size>=16)remove(jobs.keys().next().value)
            const job={url,duration,expires:Date.now()+ttl,timer:setTimeout(remove,ttl,id).unref()}
            jobs.set(id,job)
            return job
        },
        verify(id,job,bytes){
            if(jobs.get(id)!==job||job.bytes||bytes.length>budget)return
            for(const older of jobs.values()){
                if(total+bytes.length<=budget)break
                discard(older)
            }
            job.bytes=bytes
            total+=bytes.length
        }
    }
}

function ticketURL(location){
    if(typeof location!=='string'||location.length>8192)throw badArchive()
    let url
    try{url=new URL(location)}catch{throw badArchive()}
    if(url.protocol!=='https:'||url.port||url.username||url.password||
        !(url.hostname==='cdn.mureka.cn'||url.hostname.endsWith('.cdn.mureka.cn')))throw badArchive()
    return url
}
function networkFailure(error,phase){
    const code=error?.cause?.code??error?.code??error?.name??error
    const timeout=code===408||code===504||/TIMEOUT|TIMEDOUT/i.test(String(code))
    const note=phase==='下载'?'可用相同音源重试下载。':'请求可能已计费，请先核对用量。'
    return fail(timeout?504:502,'Mureka 分轨'+phase+(timeout?'超时。':'连接失败。')+note)
}
async function download(post,{url,duration},signal,progress){
    // The CDN gets no account key. Only a transient GET failure can be retried.
    const max=Math.ceil((duration+2)*192000*instruments.length+1048576)
    for(let attempt=0;;attempt++){
        signal?.throwIfAborted()
        progress?.({phase:'download',attempt})
        let backoff=300
        try{
            const res=await post(url,{signal,redirect:'error'})
            if(!res.ok){
                await res.body?.cancel().catch(()=>{})
                const after=res.headers.get('retry-after')
                if(after!=null)backoff=/^\d+$/.test(after)?Number(after)*1000:Infinity
                throw res.status
            }
            return await readLimited(res,max,(bytes,total)=>progress?.({phase:'download',attempt,bytes,total}))
        }catch(error){
            signal?.throwIfAborted()
            if(error===oversized)throw fail(502,'Mureka 分轨包超过时长对应的大小限制，未导入。')
            const code=error?.cause?.code??error?.code??error?.name??error
            if(attempt===0&&transient.has(code)&&backoff<=2000){
                await wait(backoff,undefined,{signal})
                continue
            }
            if(typeof code==='number'&&!transient.has(code))throw fail(502,'Mureka 分轨包无法下载，请先核对任务状态与用量。')
            throw networkFailure(error,'下载')
        }
    }
}
async function submit(post,key,url,signal){
    // Never retry a paid submission or relay upstream error text to the client.
    let res,bytes
    try{
        res=await post('https://'+recipient+'/v1/song/stem',{
            method:'POST',redirect:'error',signal,
            headers:{'Content-Type':'application/json',authorization:'Bearer '+key},
            body:JSON.stringify({model,url})
        })
        bytes=await readLimited(res,65536)
    }catch(error){
        signal?.throwIfAborted()
        if(error===oversized)throw fail(502,'Mureka 分轨响应过大，未解析。请先核对用量。')
        throw networkFailure(error,'提交')
    }
    if([401,403].includes(res.status))throw fail(res.status,'Mureka 鉴权失败，请检查本机密钥与分轨权限。')
    if([429,402].includes(res.status))throw fail(res.status,'Mureka 额度不足或并发受限，请检查余额和进行中的任务。')
    if(res.status===451)throw fail(422,'Mureka 拒绝处理此音频，请检查版权与内容限制。')
    if([408,504].includes(res.status))throw networkFailure(res.status,'提交')
    let data
    try{data=JSON.parse(bytes.toString('utf8'))}catch{throw fail(502,'Mureka 分轨响应解析失败，请先核对用量。')}
    if(!res.ok||!data?.zip_url){
        if(/copyright|protected|prohibited|safety|版权|侵权|违规/i.test(JSON.stringify(data)))
            throw fail(422,'Mureka 拒绝处理此音频，请检查版权与内容限制。')
        throw fail(502,'Mureka 未返回分轨包，请检查音频与服务用量。')
    }
    return ticketURL(data.zip_url)
}
async function extract(bytes,targets,seconds,signal){
    // Never extract paths to disk. Expose only selected, known WAVs as named fields.
    const zip=await JSZip.loadAsync(bytes)
    const byName=new Map()
    for(const entry of Object.values(zip.files)){
        if(entry.dir||!entry.name.toLowerCase().endsWith('.wav'))continue
        const name=entry.name.split('/').at(-1).slice(0,-4).toLowerCase().replace(/[\s_&-]/g,'')
        const label=labels.get(name)
        if(!label)continue
        if(byName.has(label))throw badArchive()
        byName.set(label,entry)
    }
    if(!byName.size)throw badArchive()
    const {Input,BufferSource,WAVE}=await import('mediabunny')
    const stems=new FormData()
    const available=[...byName.keys()]
    const selected=targets.filter(label=>byName.has(label))
    let duration
    // Even for a selection miss, verify a real WAV before retaining the archive.
    for(const label of selected.length?selected:[available[0]]){
        const file=byName.get(label)
        signal?.throwIfAborted()
        const chunks=[]
        let size=0
        await pipeline(file.nodeStream('nodebuffer'),new Writable({write(chunk,_encoding,done){
            size+=chunk.length
            if(size>(seconds+2)*192000+65536)return done(badArchive())
            chunks.push(chunk)
            done()
        }}),{signal})
        const audio=Buffer.concat(chunks,size)
        const input=new Input({source:new BufferSource(audio),formats:[WAVE]})
        try{
            const length=await input.computeDuration()
            if(!Number.isFinite(length))throw badArchive()
            if(Math.abs(length-seconds)>.2||duration!=null&&Math.abs(length-duration)>.001)
                throw fail(502,'Mureka 返回的 '+label+' 时长未对齐，为避免错位，未导入这批音轨。请先核对用量。')
            duration=length
        }finally{input.dispose()}
        if(selected.length)stems.append(label,new Blob([audio],{type:'audio/wav'}),label+'.wav')
    }
    return {stems,available}
}
export function createMurekaSeparator(readKey,post=fetch){
    const recent=recentJobs(),busy=new Set()
    return {
        name:'Mureka',model,recipient,capabilities:['separate'],instrumentalOnly:false,instruments,
        configured:ctx=>!!murekaKey(readKey,ctx),
        async generate(body,signal,progress,ctx){
            signal?.throwIfAborted()
            if(body.kind!=='separate'||body.parent||body.history&&body.history!=='off'||body.previous_interaction_id||body.thoughtSignature)
                throw fail(400,'Mureka 仅接受音频文件。Lyria 签名版本请使用原服务续编。')
            const targets=body.instruments
            if(!Array.isArray(targets)||!targets.length||targets.length>instruments.length||body.instrument!=null||
                targets.some(label=>!instruments.includes(label))||new Set(targets).size!==targets.length)
                throw fail(400,'请从 Mureka 支持的声部中选择需要的音轨。')
            const key=murekaKey(readKey,ctx)
            if(!key)throw fail(503,'本机尚未配置 Mureka 分轨密钥。')
            const input=sourceInput(body.reference,key),id=input.id
            if(busy.has(id))throw fail(409,'同一音源正在进行 Mureka 分轨，请等待本次任务结束。')
            busy.add(id)
            try{
                let job=recent.get(id)
                const cached=!!job
                if(!job){
                    progress?.({phase:'prepare'})
                    const {bytes,ext,duration}=await prepare(input,signal)
                    const url='data:audio/'+ext+';base64,'+bytes.toString('base64')
                    signal?.throwIfAborted()
                    progress?.({phase:'separate'})
                    const ticket=await submit(post,key,url,signal)
                    job=recent.add(id,ticket,duration)
                }
                const archive=job.bytes??await download(post,job,signal,progress)
                progress?.({phase:'unpack',cached})
                let result
                try{result=await extract(archive,targets,job.duration,signal)}
                catch(error){
                    signal?.throwIfAborted()
                    if(error?.status===502)throw error
                    throw badArchive()
                }
                recent.verify(id,job,archive)
                const {available,stems}=result
                if(!targets.some(label=>stems.has(label))){
                    const message='Mureka 未检出所选声部，已检出 '+available.join('、')+'。请保持音源不变，改选已检出的声部。结果在本机最多保留 10 分钟。'
                    throw Object.assign(fail(422,message),{cached,available})
                }
                return {stems,cached,available}
            }finally{busy.delete(id)}
        }
    }
}
