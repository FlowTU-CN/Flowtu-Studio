// No user-supplied URLs. All upstream destinations and credentials are local server configuration.
const audioTasks=['voice','amp','mastering','separate']
const jobTasks=['voice-training','amp-training','transcription']
const fault=(status,message)=>Object.assign(new Error(message),{status})

export function musicExtensions(env=process.env) {
    const providers={}
    for(const kind of [...audioTasks,...jobTasks]){
        const prefix='FLOWTU_'+kind.toUpperCase().replaceAll('-','_')
        const location=env[prefix+'_URL']
        if(!location)continue
        const url=new URL(location)
        if(url.protocol!=='https:' && !(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))
            throw Error('Configure '+prefix+'_URL with HTTPS or a loopback server.')
        if(url.username||url.password)throw Error('Configure credentials through '+prefix+'_TOKEN.')
        const token=env[prefix+'_TOKEN']
        providers[kind]={
            configured:()=>true,capabilities:[kind],recipient:url.host,
            async generate(body,signal){
                if(!body.reference||!['audio/mpeg','audio/wav'].includes(body.reference.mimeType)||typeof body.reference.data!=='string')
                    throw fault(400,'请选择 WAV 或 MP3 文件。')
                if(Buffer.byteLength(body.reference.data,'base64')>10*1024**2)
                    throw fault(413,'素材不能超过 10 MB。')
                const headers={'content-type':'application/json'}
                if(token)headers.authorization='Bearer '+token
                // Older stem adapters read the chosen instrument from the model field.
                const params=kind==='separate'&&body.instrument&&!body.model ? {...body,model:body.instrument} : body
                const reply=await fetch(url,{method:'POST',headers,body:JSON.stringify(params),signal,redirect:'error'})
                if(!reply.ok)throw fault(502,'扩展服务处理失败。请核对模型与接口配置。')
                if(jobTasks.includes(kind)){
                    const result=await reply.json()
                    if(typeof result.jobId!=='string' || !result.jobId)throw fault(502,'模型服务未返回任务编号。')
                    return {jobId:result.jobId.slice(0,200)}
                }
                const mime=(reply.headers.get('content-type')||'').split(';')[0].trim()
                if(!['audio/mpeg','audio/wav'].includes(mime))throw fault(502,'扩展服务未返回 WAV 或 MP3。')
                const bytes=Buffer.from(await reply.arrayBuffer())
                if(!bytes.length)throw fault(502,'扩展服务返回了空音频。')
                return {bytes,mime}
            }
        }
    }
    return providers
}
