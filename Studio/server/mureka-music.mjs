// Mureka mainland API. Construct every payload from a fixed schema. The request
// never supplies an upstream URL, an existing file/task ID, or a provider key.
import {setTimeout as wait} from 'node:timers/promises'
import {fail} from './lyria-session.mjs'
import {murekaKey,prepare,sourceInput,recipient,readLimited,oversized,transient} from './mureka-common.mjs'

const model='mureka-9.5'
const capabilities=['song-gen','instrumental','inspire','melody','extend','stem','arrange','replace']
const tracks=['Vocals','Instrumental','Drums','Bass','Guitar','Keyboard','Percussion','Strings','Synth','FX','Brass','Woodwinds']
const pending=['preparing','queued','running','streaming','reviewing']
const refused=()=>fail(422,'Mureka 未通过内容或版权审核。请检查素材授权和平台规则。未自动重试。')
const unusable=()=>fail(502,'Mureka 未返回可用的任务结果。请先核对任务状态和用量。')
const validID=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,256}$/.test(id)
const rejected=data=>/copyright|protected|prohibited|safety|copyrighted|unsafe|moderation|违规|安审|审核|版权|侵权/i.test(JSON.stringify(data))
function inputText(text,limit,label){
    if(text==null)return ''
    if(typeof text!=='string'||text.trim().length>limit*2||[...text.trim()].length>limit)throw fail(400,label+'最多 '+limit+' 个字符。')
    return text.trim()
}
function position(seconds,fallback,duration){
    const v=seconds??fallback
    if(!Number.isFinite(v)||v<0||v>duration+.08)throw fail(400,'选区超出 Mureka 参考音频范围。')
    return Math.round(Math.min(v,duration)*1000)
}
// Validate the complete plan before even uploading an audio file.
function plan(body,duration){
    const {kind,instrument}=body
    const instrumental=kind==='instrumental'||body.instrumental===true
    const lyrics=inputText(body.lyrics,['extend','replace'].includes(kind)?3000:5000,'歌词')
    const prompt=inputText(body.prompt,kind==='song-gen'&&!instrumental&&!lyrics?2000:1024,'提示词')
    const original=kind==='song-gen'||kind==='instrumental'
    if(original&&duration!=null)throw fail(400,'请使用哼唱成歌或参考创作来处理已有音频。')
    if(!original&&kind!=='stem'&&duration==null)throw fail(400,'请选择音频片段或上传参考文件。')
    if(instrumental&&lyrics)throw fail(400,'纯音乐不接受歌词。')
    const standard={model,n:1}
    const needPrompt=()=>{
        if(!prompt)throw fail(400,'请填写 Mureka 创作提示词。')
        return prompt
    }
    if(original){
        if(body.targetSeconds!=null){
            if(!Number.isInteger(body.targetSeconds)||body.targetSeconds<120||body.targetSeconds>300)
                throw fail(400,'Mureka 整曲目标时长需为 120 至 300 秒的整数。')
            standard.duration=body.targetSeconds
        }
        if(instrumental)return {path:'instrumental/generate',params:{...standard,prompt:needPrompt()}}
        return lyrics?{path:'song/generate',params:{...standard,lyrics,...prompt?{prompt}:{}}}
            :{path:'song/easy-generate',params:{...standard,prompt:needPrompt()}}
    }
    if(kind==='melody'){
        if(duration<4.999||duration>60.08)throw fail(400,'哼唱成歌需要 5 至 60 秒旋律，请调整选区。')
        // melody_id excludes prompt, reference_id, duration and vocal_id.
        return {path:'song/generate',purpose:'melody',field:'melody_id',params:{...standard,lyrics},
            lyricPrompt:lyrics?undefined:prompt||'为这段原创哼唱写一首完整的中文歌曲，包含主歌和副歌。'}
    }
    if(kind==='inspire'){
        if(duration<29.999)throw fail(400,'Mureka 风格参考需要 30 秒音频。')
        if(instrumental)return {path:'instrumental/generate',purpose:'instrumental',field:'instrumental_id',params:standard}
        if(lyrics)return {path:'song/generate',purpose:'reference',field:'reference_id',params:{...standard,lyrics}}
        return {path:'song/easy-generate',purpose:'reference',field:'reference_id',params:{...standard,...prompt?{prompt}:{}}}
    }
    if(kind==='arrange'){
        if(duration<9.999)throw fail(400,'Mureka Remix 至少需要 10 秒音频。')
        return {path:'song/remix',purpose:'remix',params:{...standard,prompt:needPrompt(),...lyrics?{lyrics}:{}}}
    }
    if(kind==='extend'){
        const at=position(body.end,duration,duration)
        if(!at)throw fail(400,'请选择有效的续写起点。')
        return {path:'song/extend',purpose:'audio',params:{model:'mureka-8',extend_at:at,extend_type:'tail',lyrics},
            lyricPrompt:lyrics?undefined:prompt||'为歌曲续写一段中文歌词，包含主歌和副歌。'}
    }
    if(kind==='replace'){
        const start=position(body.start,0,duration),end=position(body.end,duration,duration)
        if(end-start<3000)throw fail(400,'Mureka 局部歌词编辑至少需要 3 秒选区。')
        if(!lyrics)throw fail(400,'请填写所选区间的新歌词。')
        return {path:'song/region-edit',purpose:'audio',params:{lyrics,edit_start:start,edit_end:end}}
    }
    if(kind==='stem'){
        const part=instrument==='Keys'||instrument==='Piano'?'Keyboard':instrument
        if(!tracks.includes(part))throw fail(400,'请选择 Mureka 支持的单轨类型。')
        const params={generate_type:part,prompt:needPrompt()}
        if(part==='Vocals'&&lyrics)params.lyrics=lyrics
        if(duration!=null&&(body.start!=null||body.end!=null)){
            params.generate_start=position(body.start,0,duration)
            params.generate_end=position(body.end,duration,duration)
            if(params.generate_end<=params.generate_start)throw fail(400,'请指定有效的单轨生成选区。')
        }
        return {path:'track/generate',purpose:duration!=null?'audio':undefined,params}
    }
    throw fail(400,'未知的 Mureka 音乐操作。')
}

// Paid POSTs are never replayed. Only transient GET failures are retried.
async function receive(post,url,init,max){
    for(let attempt=0;;attempt++){
        init.signal.throwIfAborted()
        try{
            const res=await post(url,{...init,redirect:'error'})
            if(init.method==='GET'&&transient.has(res.status)&&res.status!==429&&attempt<2){
                await res.body?.cancel().catch(()=>{})
                throw res.status
            }
            const bytes=await readLimited(res,res.ok?max:65536)
            return {res,bytes}
        }catch(error){
            init.signal.throwIfAborted()
            if(error===oversized)throw fail(502,'Mureka 响应过大，未读取。请先核对用量。')
            const code=error?.cause?.code??error?.code??error?.name??error
            if(init.method!=='GET'||!transient.has(code)||attempt>=2)
                throw fail(502,'Mureka 网络连接失败。任务可能已计费，请先核对用量。')
            await wait(500*(attempt+1),undefined,{signal:init.signal})
        }
    }
}
async function api(post,key,path,signal,data){
    const headers={authorization:'Bearer '+key}
    const init={signal,headers,method:data?'POST':'GET'}
    if(data instanceof FormData)init.body=data
    else if(data){headers['Content-Type']='application/json';init.body=JSON.stringify(data)}
    const {res,bytes}=await receive(post,'https://'+recipient+'/v1/'+path,init,2*1024**2)
    if(res.status===401||res.status===403)throw fail(res.status,'Mureka 鉴权或地区访问失败，请检查密钥和权限。')
    if(res.status===429||res.status===402)throw fail(res.status,'Mureka 额度不足或并发受限，请检查余额和进行中的任务。')
    if(res.status===451)throw refused()
    let obj
    try{obj=JSON.parse(bytes.toString('utf8'))}catch{throw unusable()}
    if(!res.ok){
        if(rejected(obj))throw refused()
        if(res.status===400||res.status===422)throw fail(400,'Mureka 不接受这组参数，请检查选区、歌词与创作模式。')
        throw unusable()
    }
    if(!obj||typeof obj!=='object'||Array.isArray(obj))throw unusable()
    return obj
}
async function output(post,choice,hifi,signal){
    const link=(hifi&&choice?.wav_url)||choice?.url||choice?.wav_url
    if(typeof link!=='string'||link.length>8192)throw unusable()
    let url
    try{url=new URL(link)}catch{throw unusable()}
    if(url.protocol!=='https:'||url.port||url.username||url.password||
        !(url.hostname==='cdn.mureka.cn'||url.hostname.endsWith('.cdn.mureka.cn')))throw unusable()
    // The signed CDN URL is server-only. No API credentials on this request.
    const {res,bytes}=await receive(post,url,{method:'GET',signal},128*1024**2)
    if(!res.ok||!bytes.length)throw unusable()
    const {Input,BufferSource,MP3,WAVE}=await import('mediabunny')
    const input=new Input({source:new BufferSource(bytes),formats:[MP3,WAVE]})
    try{
        const duration=await input.computeDuration()
        if(!await input.getPrimaryAudioTrack()||!Number.isFinite(duration)||duration<=0)throw unusable()
        return {mime:await input.getFormat()===WAVE?'audio/wav':'audio/mpeg',bytes}
    }catch{throw unusable()}finally{input.dispose()}
}

export function createMurekaMusic(readKey,post=fetch,pollMs=3000){
    return {
        name:'Mureka',model,recipient,capabilities,
        configured:ctx=>!!murekaKey(readKey,ctx),
        async generate(body,signal,progress,ctx){
            signal.throwIfAborted()
            if(body.provider!=='Mureka'||!capabilities.includes(body.kind)||body.parent||body.history&&body.history!=='off'||
                body.previous_interaction_id||body.thoughtSignature)
                throw fail(400,'请通过 Mureka 音乐工作台提交，不支持 Lyria 续编版本。')
            const key=murekaKey(readKey,ctx)
            if(!key)throw fail(503,'请先在模型与账号中配置 Mureka。')
            const audio=body.reference?await prepare(sourceInput(body.reference,key),signal):null
            const {path,purpose,field='upload_audio_id',params,lyricPrompt}=plan(body,audio?.duration)
            if(purpose){
                progress?.({phase:'upload'})
                const data=new FormData()
                data.append('purpose',purpose)
                data.append('file',new Blob([audio.bytes],{type:audio.ext==='mp3'?'audio/mpeg':'audio/mp4'}),'selection.'+audio.ext)
                const file=await api(post,key,'files/upload',signal,data)
                if(!validID(file.id))throw unusable()
                params[field]=file.id
            }
            if(lyricPrompt){
                progress?.({phase:'lyrics'})
                const written=await api(post,key,'lyrics/generate',signal,{prompt:lyricPrompt})
                params.lyrics=inputText(written.lyrics,body.kind==='extend'?3000:5000,'生成的歌词')
                if(!params.lyrics)throw fail(502,'Mureka 未生成歌词，未提交音乐任务。')
            }
            progress?.({phase:'submit'})
            let task=await api(post,key,path,signal,params)
            const id=task.id
            const query=path.startsWith('instrumental/')?'instrumental':'song'
            for(let i=0;pending.includes(task.status);i++){
                if(!validID(id))throw unusable()
                if(i>=300)throw fail(504,'Mureka 任务仍在处理。请先核对用量，避免重复提交。')
                progress?.({phase:task.status})
                await wait(pollMs,undefined,{signal})
                task=await api(post,key,query+'/query/'+id,signal)
                if(task.id!=null&&task.id!==id)throw unusable()
            }
            if(task.status!=='succeeded'){
                if(rejected(task.failed_reason))throw refused()
                if(task.status==='failed'||task.status==='timeouted'||task.status==='cancelled')
                    throw fail(502,'Mureka 任务未完成。请检查音频、任务状态与用量，未自动重试。')
                throw unusable()
            }
            progress?.({phase:'download'})
            const choice=task.choices?.[0]
            const rendered=await output(post,choice,body.hifi===true,signal)
            // A downloaded file need not contain the words from a separate
            // lyrics/generate step. Do not ship task identifiers or URLs.
            const words=[params.lyrics,choice?.lyrics,task.lyrics].find(s=>typeof s==='string'&&s.trim())
            return words?{...rendered,songInfo:{lyrics:words.slice(0,24000)}}:rendered
        }
    }
}
