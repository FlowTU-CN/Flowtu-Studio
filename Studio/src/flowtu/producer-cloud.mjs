// Local producer → Studio only. The model never controls credentials, the
// destination, waveform, source range, session, or paid download permissions.
const routes = {
    lyria:{layer:'stem',separate:'separate',extend:'extend',replace:'replace',inspire:'inspire',song:'song-gen',
        remix:'arrange',sample:'sample',isolate:'isolate',swap:'swap',remove:'remove','add-part':'add-part',edit:'edit'},
    mureka:{layer:'stem',separate:'separate',extend:'extend',replace:'replace',inspire:'inspire',song:'song-gen',
        remix:'arrange',melody:'melody'},
    suno:{layer:'stem',song:'song'}
}
export const cloudCapabilities=Object.freeze(Object.fromEntries(
    Object.entries(routes).map(([provider,r])=>[provider,Object.freeze(Object.keys(r))])
))
const splitParts={
    lyria:['Drums','Bass','Guitar','Keys','Strings','Synth','Brass','Woodwinds','Percussion'],
    mureka:['Vocals','Drums','Bass','Guitar','Piano','Keys','Strings','Synth','Flute','Brass','FX','Other']
}
const parts=[...splitParts.lyria,'Piano','FX','Vocals','Instrumental']
const text=(s,n)=>typeof s==='string'?s.trim().slice(0,n):''
const valid=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max
const failure=(message,status=400)=>Object.assign(new Error(message),{status})
function requireThat(ok,message){if(!ok)throw failure(message)}

// Consent is scoped to the current user instruction. Mentioning a singer in
// project context, requesting a protected voice, or asking for vocal FX alone
// does not authorize a new vocal performance.
export function requestsVocalLayer(request){
    const phrase=String(request??'').slice(0,1800)
    if(/[?？]|为什么|能不能|如何|怎么|吗$|\b(?:why|how|can i|can you|what if)\b/i.test(phrase))return false
    const negative=/不要|别|不(?:用|许|需|要|加)|禁止|无需|请勿|无(?:人声|演唱)|\b(?:no|without|don['’]t|never|not|sin|sem|não)\b|なし|しない|하지\s*마/i
    const add=/(?:生成|增添|新增|加|新建|补|写|录|创作|配|叠)|\b(?:add|generate|create|write|record|layer|insert|overlay|añad\w+|agrega\w*|adicion\w*|gerar|generar)\b/i
    const vocal=/人声|主唱|唱段|伴唱|[男女童]声|合唱|歌声|演唱|歌手|\b(?:vocals?|singer|singing|choir|voces?|vocais|voz(?:es)?)\b/i
    const processing=/混响|效果|延迟|压缩|均衡|音量|分贝|伴奏|乐器|鼓|贝斯|吉他|\b(?:fx|reverb|delay|compression|eq|gain|db|accompaniment|guitar|drums?|bass)\b/i
    return phrase.split(/[，。；！？;,.!?\n]/).some(s=>{
        if(negative.test(s))return false
        if(/(?:ボーカル|歌声|보컬).{0,12}(?:追加|作成|入れ|추가|생성)/.test(s))return true
        const match=add.exec(s)
        if(!match)return false
        const after=s.slice(match.index+match[0].length)
        const target=vocal.exec(after)
        return !!target&&target.index<45&&!processing.test(after.slice(0,target.index))&&
            !/^(?:的)?(?:混响|延迟|压缩|效果)|^\s*(?:fx|reverb|delay|compression|eq|gain)\b/i.test(after.slice(target.index+target[0].length))
    })
}

async function encodeReference(blob,mureka,signal){
    requireThat(blob instanceof Blob&&blob.size>=32&&blob.size<=10*1024*1024,'请选择不超过 10 MB 的非空参考音频。')
    const bytes=new Uint8Array(await blob.arrayBuffer())
    signal.throwIfAborted()
    const head=String.fromCharCode(...bytes.subarray(0,12))
    const mimeType=head.startsWith('RIFF')&&head.slice(8)==='WAVE'?'audio/wav':
        head.startsWith('ID3')||bytes[0]===255&&(bytes[1]&224)===224?'audio/mpeg':
        mureka&&head.slice(4,8)==='ftyp'?'audio/mp4':undefined
    requireThat(mimeType,'无法读取参考音频，请重新选择。')
    // Multiples of three avoid base64 padding between chunks. This also
    // works in the Node runner, without browser FileReader or a Buffer shim.
    const blocks=[]
    for(let i=0;i<bytes.length;i+=24576)blocks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))))
    return {mimeType,data:blocks.join('')}
}

function targets(tool,branch){
    const ids=tool.instruments??[tool.instrument]
    const allowed=branch?[...splitParts.lyria,'Vocals']:splitParts[tool.provider]
    requireThat(Array.isArray(ids)&&ids.length&&ids.length<=allowed.length&&
        new Set(ids).size===ids.length&&ids.every(id=>allowed.includes(id)),'请选择可分离的声部。')
    requireThat(tool.provider!=='lyria'||ids.length===1,'每次分轨请选择一种乐器。多个声部需要分别提交。')
    return [...ids]
}

function createRequest(tool,ctx){
    const {provider,action,instrument}=tool
    requireThat(typeof provider==='string'&&Object.hasOwn(routes,provider)&&typeof action==='string'&&
        Object.hasOwn(routes[provider],action),'当前服务暂不支持这项操作。')
    const {duration,bpm,reference,referenceDuration:seconds,editStart=0,branch}=ctx
    const suno=provider==='suno',mureka=provider==='mureka'
    const kind=routes[provider][action]
    const key=text(ctx.key,20),guide=text(ctx.guide,kind==='replace'?24000:3000)
    const prompt=text(tool.prompt,12000),lyrics=text(tool.lyrics,5001)
    requireThat(valid(duration,.1,suno?360:307)&&valid(bpm,30,1000),'请选择有效的时长和速度。')
    if(['layer','swap','remove','isolate','add-part'].includes(action))
        requireThat(parts.includes(instrument),'请选择乐器或填写创作描述。')
    requireThat(!lyrics||!tool.instrumental,'纯音乐不接受歌词。')
    const body={kind,bpm,duration,key}
    if(branch){
        requireThat(provider==='lyria'&&!reference&&['layer','separate','add-part'].includes(action)&&
            typeof branch.version==='string'&&branch.version.length>0&&['signed','cloud'].includes(branch.history)&&
            valid(branch.duration,.1,307.08)&&valid(branch.cutAt,0,branch.duration)&&
            branch.cutAt+duration<=branch.duration+.012,'音源已变化，请重新选择。')
        body.parent=branch.version
        body.history=branch.history
        if(action!=='separate')body.layerRange={offset:branch.cutAt,length:duration}
    }
    if(suno){
        requireThat(['key','oauth'].includes(ctx.sunoMode),'请先登录 Suno 或配置 Suno Platform Key。')
        requireThat(prompt&&!lyrics,'Suno 目前只接受文字与选区音乐参数。')
        const role=action==='layer'?'Only a new isolated '+instrument+' part. No other parts.':''
        const description=[role,prompt,guide].filter(Boolean).join('\n')
        return {path:'suno/generate',body:{...body,prompt:description.slice(0,3000),mode:ctx.sunoMode,
            instrumental:tool.instrumental??(instrument!=='Vocals')},offset:0}
    }
    if(reference){
        requireThat(action!=='song','原创歌曲不接收音源，请使用参考创作。')
        requireThat(valid(seconds,mureka?2.999:3,307.08),'参考音频时长需在 3 至 307 秒内。')
        requireThat(mureka||ctx.instrumentalReference===true,'Lyria 只接受纯器乐参考。')
    }else requireThat(branch||['layer','sample','song'].includes(action),'请先选中有音频的片段。')
    if(action==='separate'){
        const ids=targets(tool,branch)
        return {path:'music/separate',body:mureka?{provider:'Mureka',instruments:ids}:
            {provider:'Lyria',instrument:ids[0],hifi:ctx.hifi===true,...(branch?
                {parent:body.parent,history:body.history}:{instrumentalReference:true})},offset:branch?.cutAt??0,ids}
    }
    requireThat(prompt||lyrics||action==='extend'||action==='layer'||instrument,'请先填写创作描述。')
    const offset=action==='extend'?seconds:action==='replace'?editStart:branch?.cutAt??0
    if(action==='replace')requireThat(valid(editStart,0,seconds)&&editStart+duration<=seconds+.001,'局部重绘范围超出音源。')
    const hifi=ctx.hifi===true
    if(!mureka){
        if(action==='extend')requireThat(seconds+duration<=307.08,'扩写后总长须在 307 秒以内。')
        if(reference&&['isolate','remove','swap'].includes(action))
            requireThat(instrument!=='Vocals','人声编辑需要选择可续编的 Lyria 版本。上传音源仅允许纯器乐。')
        // "Instrumental only" on a signed song would ask the first pass to
        // remove existing vocals before adding the requested new instrument.
        const description=[tool.instrumental&&!branch?'Instrumental only.':'',prompt,lyrics].filter(Boolean).join('\n')
        requireThat(description.length<=12000,'请缩短创作描述。')
        // ProducerLayers pads sub-3s selections on the right. Constrain the
        // added notes to the actual selection, never the padded tail.
        if(reference&&duration<3&&(action==='layer'||action==='add-part'))
            body.layerRange={offset:0,length:duration}
        return {path:'music/'+kind,offset,body:{...body,provider:'Lyria',history:branch?.history??(action==='song'?'signed':'off'),guide,
            prompt:description,start:action==='replace'?editStart:0,instrument:parts.includes(instrument)?instrument:undefined,
            tracks:(ctx.tracks??[]).filter(t=>parts.includes(t)||t==='Audio'||t==='MIDI').slice(0,24),hifi}}
    }
    if(action==='melody')requireThat(valid(seconds,4.999,60.08),'哼唱成歌需要 5 至 60 秒旋律，请调整选区。')
    if(action==='remix')requireThat(seconds>=9.999,'Mureka Remix 至少需要 10 秒音频。')
    if(action==='inspire')requireThat(seconds>=29.999,'Mureka 风格参考需要 30 秒音频。')
    if(action==='replace'){
        requireThat(duration>=3,'Mureka 局部歌词编辑至少需要 3 秒选区。')
        requireThat(lyrics,'请填写所选区间的新歌词。')
    }
    if(['extend','melody'].includes(action)&&!lyrics)
        requireThat(ctx.allowAutoLyrics===true,'请填写歌词。自动写词与音乐生成分别计费。')
    requireThat(lyrics.length<= (['replace','extend'].includes(action)?3000:5000),'歌词超出长度限制，请缩短后再试。')
    const input={kind,provider:'Mureka',hifi,lyrics,prompt}
    if(action==='replace')Object.assign(input,{start:editStart,end:editStart+duration,prompt:''})
    if(action==='layer')input.instrument=instrument
    if(['song','inspire'].includes(action)&&tool.instrumental)input.instrumental=true
    if(['inspire','extend','melody'].includes(action)&&(lyrics||input.instrumental))input.prompt=''
    if(['layer','remix','song'].includes(action)){
        const request=prompt||(action==='layer'?'Play only the '+instrument+' part in sync with this music.':'')
        requireThat(request||action==='song'&&lyrics,'请填写 Mureka 创作提示词。')
        input.prompt=[request,bpm+' BPM',key,guide].filter(Boolean).join('\n').slice(0,1024)
    }
    requireThat(input.prompt.length<=1024,'请将创作描述缩短至 1024 字以内。')
    return {path:'music/generate',body:input,offset}
}

async function readStems(response,ids){
    if(!response.headers.get('content-type')?.startsWith('multipart/form-data'))
        throw failure('没有收到 Mureka 分轨包，请先核对用量。',502)
    const stems=new Map()
    for(const [id,part] of await response.formData()){
        if(!ids.includes(id)||stems.has(id)||!(part instanceof Blob)||part.type!=='audio/wav'||!part.size)
            throw failure('Mureka 分轨包中存在异常音轨，未导入。',502)
        stems.set(id,part)
    }
    // A missing lead vocal must never silently turn into e.g. a bass track.
    if(ids.some(id=>!stems.has(id)))throw failure('未检测到所选声部，未导入。',422)
    return {file:stems.get(ids[0]),stems,offset:0}
}

export async function runCloudTool(tool,ctx){
    const {signal=AbortSignal.timeout(1800000),send=fetch}=ctx
    signal.throwIfAborted()
    const {path,body,offset,ids}=createRequest(tool,ctx)
    const mureka=tool.provider==='mureka',suno=tool.provider==='suno'
    if(!suno&&ctx.reference)body.reference=await encodeReference(ctx.reference,mureka,signal)
    signal.throwIfAborted()
    const headers={'Content-Type':'application/json'}
    if(mureka||ids)headers['X-FlowTU-Local-Stems']='1'
    // Exactly one same-origin Studio submission, never an automatic fallback
    // after an ambiguous timeout, review refusal, or extra download charge.
    const response=await send('/api/flowtu/'+path,{method:'POST',headers,body:JSON.stringify(body),
        signal,credentials:'same-origin',mode:'same-origin',redirect:'error'})
    signal.throwIfAborted()
    if(!response.ok||response.status===202){
        const info=await response.json().catch(()=>null)
        if(suno&&response.status===202)throw failure(info?.ticket?
            'Suno 已生成，导入首个结果需要 1 次下载额度。请到 Suno 查看，勿重复生成。':
            'Suno 尚未提供可下载音频。请在曲库查看后导入，勿重复生成。',202)
        const msg=text(info?.error,420)||'没有收到可播放的音频，请检查音乐生成服务。'
        throw failure(msg,response.status)
    }
    if(mureka&&ids){
        const result=await readStems(response,ids)
        signal.throwIfAborted()
        return result
    }
    const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if(!['audio/mpeg','audio/wav'].includes(mime))throw failure('没有收到可播放的音频，请检查音乐生成服务。',502)
    const file=await response.blob()
    signal.throwIfAborted()
    if(!file.size)throw failure('收到空音频，无法试听。',502)
    const result={file,offset}
    if(ids)result.stems=new Map([[ids[0],file]])
    const version=response.headers.get('X-Flowtu-Version')
    if(version)result.version=version
    return result
}
