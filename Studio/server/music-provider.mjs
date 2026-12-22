import {branchCache,fail,protocol,recipient,sendLyria} from './lyria-session.mjs'
import {openPart,sealPart} from './lyria-project.mjs'
import {songText} from './song-text.mjs'
import {musicExtensions} from './music-extensions.mjs'
import {createMurekaSeparator,createMurekaMusic,readMurekaKey} from './mureka.mjs'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const prefix='/api/flowtu/music/'
const maxBytes=10*1024**2
const supported=['stem','sample','arrange','isolate','separate','remove','swap','extend','replace','inspire','edit','song-gen','add-part']
const reserved=['voice','amp','voice-training','amp-training','mastering','transcription']
const instruments=['Drums','Bass','Guitar','Keys','Strings','Synth','Brass','Woodwinds','Percussion']
const vocalPart=/\b(?:voice|vocals?|singer|singing|choir|acapella)\b|人声|歌声|主唱|伴唱|合唱|和声/i
const text=(v,max=160)=>typeof v==='string' ? v.trim().slice(0,max) : ''
const number=(v,min,max,def)=>typeof v==='number'&&Number.isFinite(v) ? Math.max(min,Math.min(v,max)) : def
export const readLyriaKey=()=>{
    if(process.env.FLOWTU_LYRIA_KEY)return process.env.FLOWTU_LYRIA_KEY.trim()
    try{return readFileSync(join(homedir(),'.config/flowtu-workbench/lyria.key'),'utf8').trim()}catch{return ''}
}
function audioMime(buf) {
    if(buf.length<32)return ''
    if(buf.toString('ascii',0,4)==='RIFF' && buf.toString('ascii',8,12)==='WAVE')return 'audio/wav'
    if(buf.toString('ascii',0,3)==='ID3' || (buf[0]===255&&(buf[1]&224)===224))return 'audio/mpeg'
    return ''
}
// One separation target represents one paid edit. Each target starts with the original
// reference, so isolating drums cannot remove bass from the next request's source.
function separationTarget(body,parent){
    const value=typeof body.instrument==='string'?body.instrument.trim():''
    if(!value||value.length>80||!/^\p{L}[\p{L}\p{M}\p{N} .#♯♭'’-]*$/u.test(value)
        ||/\band\b|以及|^(?:other|others|all)$/i.test(value)
        ||body.instruments!=null||body.stems!=null)
        throw fail(400,'每次分轨请选择一种乐器。多个声部需要分别提交。')
    if(!parent&&(vocalPart.test(value)||/\bspeech\b|说话/i.test(value)))
        throw fail(422,'Lyria 的上传音频仅支持纯器乐，不能从含人声的文件中提取主唱。')
    const labels={drums:'drum kit',keys:'keyboard instruments',synth:'synthesizer',bass:'bass instrument'}
    const name=value.toLowerCase()
    return Object.hasOwn(labels,name)?labels[name]:value
}
async function audioDuration(bytes,source=false){
    const {Input,BufferSource,MP3,WAVE}=await import('mediabunny')
    const input=new Input({source:new BufferSource(bytes),formats:[MP3,WAVE]})
    try{
        const seconds=await input.computeDuration()
        if(!Number.isFinite(seconds)||seconds<=0)throw new Error()
        // MP3 frame padding can add a few hundredths of a second.
        const tolerance=audioMime(bytes)==='audio/mpeg' ? 0.08 : 0.00001
        if(source&&(seconds<3||seconds>307+tolerance))
            throw fail(400,'Lyria 参考音频需要 3 至 307 秒的纯器乐。')
        return seconds
    }catch(error){
        if(error.status)throw error
        throw source?fail(400,'参考音频无法读取，请选择完整的 WAV 或 MP3。'):fail(502,'Lyria 返回的音频损坏，未写入。')
    }finally{input.dispose()}
}
function stamp(seconds){
    const centiseconds=Math.round(seconds*100)
    return Math.floor(centiseconds/6000)+':'+(centiseconds%6000/100).toFixed(2).padStart(5,'0')
}
const rounded=seconds=>Number(seconds.toFixed(2))
// A selection may be a subrange of a signed parent or a short padded WAV.
// Its offset is always in the source clock, never in the project clock.
function layerWindow(body,seconds){
    if(body.layerRange==null)return ''
    const {offset,length}=body.layerRange
    if(!Number.isFinite(offset)||!Number.isFinite(length)||offset<0||length<.05||offset+length>seconds+.08)
        throw fail(400,'选区超出参考音频，请重新选取。')
    if(offset<.01&&Math.abs(seconds-length)<.09)return ''
    return 'Play the new part only from '+stamp(offset)+' to '+stamp(offset+length)+
        ' on the original timeline. Keep the new part silent outside that interval.'
}
function checkLayerDuration(actual,original,range,isolated=false){
    // A long take is valid. Its tail stays in the source file, initially
    // hidden behind the clip's right edge. Only insist on the requested
    // interval in the clock of the original (possibly a signed parent).
    const offset=range?.offset??0
    const end=range?Math.min(original,offset+range.length):original
    const tolerance=Math.max(.65,Math.min(1.5,(end-offset)*.035))
    if(actual-offset<.05||actual<end-tolerance){
        const stage=isolated?'提取声部':'添加声部'
        throw fail(422,stage+'返回的音频太短（'+actual.toFixed(2)+' 秒），选区结束于音源第 '+end.toFixed(2)+' 秒。')
    }
}
function extendInstruction(src,duration) {
    const join=src?' at '+stamp(src)+' for a total of '+rounded(src+duration)+' seconds':''
    return [
        'Extend the end of this track. Append about '+rounded(duration)+' seconds after the existing end'+join+'.',
        'Keep the entire source performance intact on its original timeline. Continue directly from its last phrase, matching the pulse, harmony, tone and room at the join.',
        'No count-in, new intro, gap or repeated opening. Apply the requested changes only after the join. Return the complete extended piece.'
    ].join(' ')
}
function referenceBytes(reference){
    if(typeof reference.data!=='string')throw fail(400,'请提供 WAV 或 MP3 的 Base64 音频。')
    if(reference.data.length>Math.ceil(maxBytes/3)*4)throw fail(413,'参考文件不能超过 10 MB。')
    const audio=Buffer.from(reference.data,'base64')
    if(audio.length>maxBytes)throw fail(413,'参考文件不能超过 10 MB。')
    if(!audioMime(audio)||audioMime(audio)!==reference.mimeType||audio.toString('base64')!==reference.data)
        throw fail(400,'参考文件必须是有效的 WAV 或 MP3。')
    return audio
}
export function requestForMusic(body,model='lyria-4',parent) {
    if(body?.reference)referenceBytes(body.reference)
    return musicPayload(body,model,parent)
}
function musicPayload(body,model,parent) {
    if(!body||typeof body!=='object'||Array.isArray(body))throw fail(400,'请提供音乐参数。')
    const kind=body.kind
    if(reserved.includes(kind))throw fail(501,'此功能已预留独立服务接口，尚未配置。')
    if(!supported.includes(kind)||model!=='lyria-4')throw fail(400,'未知的音乐操作。')
    const separating=kind==='separate'
    const prompt=separating?'':text(body.prompt,12000),style=separating?'':text(body.style)
    const instrument=separating?separationTarget(body,parent):text(body.instrument,80)
    const bpm=number(body.bpm,30,1000,120)
    const duration=number(body.duration,.1,307,30),start=number(body.start,0,307,0)
    const tracks=Array.isArray(body.tracks)?body.tracks.slice(0,24).map(t=>text(t,50)).filter(Boolean).join(', '):''
    const reference=body.reference,history=body.history??parent?.history??'off'
    if(!['off','cloud','signed'].includes(history)||parent&&history!==parent.history)throw fail(400,'续编协议与原版本不一致。')
    if(body.parent&&!parent||body.previous_interaction_id||body.thoughtSignature||reference&&parent)throw fail(400,'请使用一个本地续编版本或一个参考文件。')
    if(!prompt&&!style&&!instrument&&!(kind==='song-gen'&&text(body.lyrics,12000))&&kind!=='extend'&&!(parent&&kind==='arrange')&&!body.lyricEdit)throw fail(400,'请先选择乐器或写出指令。')
    if(!reference&&!parent&&!['stem','sample','song-gen'].includes(kind))throw fail(400,'此操作需要纯器乐参考音频或可续编版本。')
    if((reference||parent)&&kind==='song-gen')throw fail(400,'原创歌曲不接收音源，请使用参考创作。')
    if(reference&&['isolate','remove','swap'].includes(kind)&&vocalPart.test(instrument))
        throw fail(422,'人声编辑需要选择可续编的 Lyria 版本。上传音源仅允许纯器乐。')
    const target=instrument||'the requested instrument'
    const src=parent?.duration??number(body.sourceDuration,0,307,0)
    if(body.lyricEdit){
        if(body.lyricEdit!==true||kind!=='replace'||!parent||history==='off')
            throw fail(400,'局部改词需要可续编的 Lyria 原版。')
        const words=text(body.lyrics,3001)
        if(!words||words.length>3000)throw fail(400,'请填写 1 至 3000 字的替换歌词。')
        if(!Number.isFinite(body.start)||body.start<0||!Number.isFinite(body.duration)||
            body.duration<.09999||body.start+body.duration>src+.01)
            throw fail(400,'局部重绘范围超出音源。')
        const edit=['Change only the sung words from '+stamp(start)+' to '+stamp(Math.min(src,start+duration))+'.',
            'Keep the original vocal melody, singer, rhythm, backing and phrasing. Sing the new lyrics verbatim in the supplied language within that interval.',
            'Return the full song at the original duration. Do not change anything outside that interval.',
            'Replacement lyrics:',words].join('\n')
        return protocol(edit,history,undefined,parent,body.hifi===true)
    }
    // A signed audio Part is immutable. Describe a selected phrase on the
    // original's clock; slicing it locally would strip its vocal provenance.
    let range='',join=src
    if(body.sourceRange!==undefined){
        const {offset,length}=body.sourceRange??{}
        if(!parent||!['extend','inspire','edit','arrange'].includes(kind)||
            !Number.isFinite(offset)||offset<0||!Number.isFinite(length)||length<.05||offset+length>src+.08)
            throw fail(400,'选区超出参考音频，请重新选取。')
        join=Math.min(src,offset+length)
        const phrase=stamp(offset)+' to '+stamp(join)
        if(kind==='inspire')range='Use only the phrase from '+phrase+' as the reference. Start the new piece at zero.'
        else if(kind==='extend')range='Continue the phrase from '+phrase+'.'
        else range='Edit only '+phrase+' on the original timeline. Return the entire song with all other sections intact.'
    }
    // Validate before the single paid request. Avoid coercing a zero or a bad
    // target into a different, billable tail via number()'s default or clamp.
    if(kind==='extend'){
        if(body.duration!==undefined&&(!Number.isFinite(body.duration)||body.duration<.09999||body.duration>307))
            throw fail(400,'请指定有效的追加时长。')
        if(join+duration>307.08)throw fail(400,'扩写后总长须在 307 秒以内。')
    }
    const layer=(kind==='stem'||kind==='add-part')&&!!(reference||parent)
    if(layer&&kind==='stem'&&!instrument)throw fail(400,'请选择乐器或填写创作描述。')
    // Only the requested part determines what to sing. A track label or a
    // lyric fragment in the project context never changes an instrument edit.
    const vocal=vocalPart.test(instrument)
    const newVocals=vocal&&(kind==='stem'||kind==='add-part')
    const lyrics=newVocals||kind==='song-gen'&&body.instrumental!==true?text(body.lyrics,12000):''
    // A text-only original has no implicit 30-second or 120 BPM target.
    const fullSong=kind==='song-gen'&&body.duration==null
    const context=!fullSong&&body.contextual!==false&&!['separate','isolate','remove'].includes(kind)
    const instructions={
        'song-gen':(fullSong?'Write a complete original song or instrumental with a natural ending.':
            'Write an original song or instrumental as requested.')+' Preserve any lyrics and section labels supplied by the user.',
        inspire:'Use the supplied audio excerpt as the primary musical reference. Match its groove, phrasing, harmonic rhythm and style. Follow the project chord and beat grid where supplied. Treat any trailing silence as padding. Use new melodies and a new arrangement.',
        stem:newVocals?'Create a dry, unaccompanied sung vocal part ('+target+'). No instruments.':
            'Compose a fresh isolated '+target+' layer. Return only this new dry part. Silence all original instruments. Keep rests and the full timeline, starting on the downbeat.',
        sample:'Make a loopable '+target+' sample with a clean attack, seamless rhythmic repeats and no fade in.',
        arrange:parent?'Rearrange the accompaniment of this song. Preserve its vocal performance, lyrics, melody, harmony, tempo, structure and full duration. Return the complete song.':
            'Rearrange the supplied piece directly, retaining its timing, melody and harmony.',
        separate:'Isolate only the '+target+' stem in the supplied mix. Preserve its original performance, timbre, timing, silent gaps and full duration. Remove all other layers. Do not add, replace, extend or rearrange any material.',
        isolate:'Isolate only the existing '+target+'. Remove every other layer. Preserve exact timing and silent gaps. Do not recompose.',
        remove:'Remove only the '+target+'. Preserve all other layers and timing.',
        swap:'Replace the '+target+' layer as requested. Keep all other tracks and timings intact.',
        extend:src-join>.08?'Preserve the original through '+stamp(join)+'. Replace everything after that point with a new '+
            rounded(duration)+' second continuation, matching the last selected phrase without a gap. Return the complete piece from zero to '+stamp(join+duration)+'.':
            extendInstruction(src,duration),
        replace:'Replace only '+stamp(start)+' to '+stamp(start+duration)+'. Preserve the rest and original duration. Return the full piece.',
        edit:'Edit the original exactly as requested. Preserve all unmentioned elements. Return the resulting complete piece.'
    }
    // The output clock belongs to the reference, even when the selected bar
    // is much shorter. State this before the musical notes and project data.
    const message=[layer?'Keep the original '+(src?rounded(src)+'-second ':'')+
        'performance intact. '+(newVocals?'Add new sung vocals ('+target+')':'Add one complementary '+(instrument||'musical')+' part')+
        ' following its chords and pulse. Return the combined mix on the same timeline'+
        (src?' ('+rounded(src)+' seconds)':'')+'.':instructions[kind],
        range,layer&&layerWindow(body,src),
        newVocals||lyrics?'Sing any supplied lyrics verbatim in their original language. Do not sing instructions or section labels.':'',
        (kind==='song-gen'&&body.instrumental===true)||(!layer&&['stem','sample'].includes(kind)&&!vocal)?'Instrumental only.':'',
        !fullSong&&!layer&&['stem','sample','song-gen','inspire'].includes(kind)?'Aim for '+rounded(duration)+' seconds.':'',
        context?'Project grid: '+bpm+' BPM'+(text(body.key)?' in '+text(body.key,20):'')+'.':'',
        context&&tracks?'Context tracks, for reference only: '+tracks:'',
        context?text(body.guide,kind==='replace'||layer?24000:3000):'',style?'Style: '+style:'',prompt,
        lyrics&&!prompt.includes(lyrics)?'Lyrics:\n'+lyrics:''].filter(Boolean).join('\n')
    return protocol(message,history,reference&&{mimeType:reference.mimeType,data:reference.data},parent,body.hifi===true)
}
export const createLyriaProvider=(readSecret=readLyriaKey,post=fetch)=>{
    const cache=branchCache()
    return {
        name:'Lyria',model:'lyria-4',recipient,instrumentalOnly:true,
        capabilities:[...supported,'hifi'],
        configured:ctx=>!!(ctx?.secret||readSecret()),
        async generate(params,signal,ctx={}){
            signal?.throwIfAborted()
            const secret=ctx.secret||readSecret()
            if(!secret)throw fail(503,'尚未配置 Lyria 密钥，请打开模型设置。')
            const keep=params.parent||['signed','cloud'].includes(params.history)
            const owner=keep&&cache.owner(ctx.session,secret)
            const parent=typeof params.parent==='string'&&params.parent.startsWith('p1-')
                ?openPart(secret,params.parent,ctx.asset)
                :params.parent?cache.get(owner,params.parent):undefined
            const isolateNew=params.kind==='stem'&&!!(params.reference||parent)
            // Even a non-persistent request needs a private, in-memory parent
            // between the two calls. Never enable cloud history implicitly.
            const requested=params.history??parent?.history??'off'
            const history=isolateNew&&!keep&&requested==='off'?'signed':requested
            const src=parent?.duration??(params.reference?await audioDuration(referenceBytes(params.reference),true):0)
            const payload=musicPayload({...params,history,sourceDuration:src},this.model,parent)
            if(params.kind==='replace'&&(number(params.start,0,307,0)+number(params.duration,.1,307,30)>src+.08))
                throw fail(400,'局部重绘范围超出音源。')
            let result=await sendLyria(post,secret,payload,history,signal)
            let audioResult=readAudio(result)
            if(isolateNew){
                const mix=audioResult
                checkLayerDuration(await audioDuration(mix.bytes),src,params.layerRange)
                const part=result.candidates?.[0]?.content?.parts?.find(p=>p.inlineData?.data&&p.thoughtSignature)
                const cloud=history==='cloud'
                if(cloud?typeof result.id!=='string'||!result.id:!part)
                    throw fail(502,'Lyria 未返回可提取的混音版本，已停止。')
                const instrument=text(params.instrument,80)
                const isolate=vocalPart.test(instrument)?
                    'Isolate only the newly added sung vocals ('+instrument+'). Remove every instrument and all pre-existing vocals. Keep the exact words, voice, timing, rests and full duration. Do not re-sing or trim silence.':
                    'Isolate only the newly added '+instrument+
                    ' part in this mix. Remove all pre-existing layers. Preserve its performance, exact timing, rests and the entire original timeline. Do not recompose or trim silence.'
                const next=protocol(isolate,history,undefined,cloud?{id:result.id}:{part},params.hifi===true)
                signal?.throwIfAborted()
                result=await sendLyria(post,secret,next,history,signal)
                audioResult=readAudio(result)
                if(audioResult.bytes.equals(mix.bytes))
                    throw fail(422,'Lyria 返回了原混音，未能提取新增声部。')
            }
            const {mime,bytes}=audioResult
            const duration=await audioDuration(bytes)
            if(isolateNew||params.kind==='add-part')checkLayerDuration(duration,src,params.layerRange,isolateNew)
            const audio=result?.candidates?.[0]?.content?.parts?.find(p=>p?.inlineData?.data)
            const songInfo=songText(result)
            if(ctx.portable&&history==='signed'&&keep&&audio?.thoughtSignature)
                return {mime,bytes,songInfo,...sealPart(secret,audio,duration)}
            const version=keep?cache.remember(owner,history,result,audio,duration,params.parent):undefined
            return {mime,bytes,version,...songInfo?{songInfo}:{}}
        }
    }
}
export const lyriaProvider=createLyriaProvider()
export function readAudio(result){
    const chunks=(result?.steps??[]).filter(s=>s.type==='model_output').flatMap(s=>s.content??[])
    const parts=result?.candidates?.[0]?.content?.parts??[]
    const audio=[...chunks,...(result?.outputs??[])].filter(item=>item?.type==='audio'&&typeof item.data==='string')
    for(const part of parts)if(part?.inlineData?.data)audio.push(part.inlineData)
    if(!audio.length)throw fail(502,'Lyria 未返回音频，工程未改变。')
    if(audio.length!==1)throw fail(502,'收到多个音频结果，无法确定本次版本。')
    const {data,mimeType,mime_type}=audio[0]
    const bytes=Buffer.from(data,'base64')
    const mime=audioMime(bytes),declared=(mimeType||mime_type||'').split(';')[0].replace('audio/mp3','audio/mpeg').replace('audio/x-wav','audio/wav')
    if(!mime||declared&&declared!==mime||bytes.toString('base64')!==data)throw fail(502,'Lyria 返回了无法识别的音频格式。')
    return {mime,bytes}
}
async function readBody(req,ctx){
    const packed=req.headers['content-type']==='application/x-flowtu-lyria'
    if(!packed&&!/^application\/json\b/i.test(req.headers['content-type']??''))throw fail(415,'需要 JSON 请求。')
    ctx.portable=req.headers.accept==='application/vnd.flowtu.lyria'
    if(packed&&!ctx.portable)throw fail(415,'请使用工程续编接口。')
    const chunks=[]
    let total=0
    for await(const chunk of req){
        total+=chunk.length
        if(total>(packed?160:14)*1024**2)throw fail(413,'请求过大。')
        chunks.push(chunk)
    }
    try{
        const bytes=Buffer.concat(chunks)
        if(!packed)return JSON.parse(bytes.toString('utf8'))
        const end=4+bytes.readUInt32BE()
        if(end>14*1024**2+4||end>=bytes.length)throw Error()
        const body=JSON.parse(bytes.toString('utf8',4,end))
        if(typeof body.parent!=='string'||!body.parent.startsWith('p1-')||body.history!=='signed')throw Error()
        ctx.asset=bytes.subarray(end)
        return body
    }catch{throw fail(400,'无法解析音乐参数。')}
}
// Each operation can be routed to another server-only adapter, without exposing provider credentials.
export function musicMiddleware(primary=lyriaProvider,extensions={},localStems=createMurekaSeparator(()=>''),mureka=createMurekaMusic(()=>'')){
    const busy=new Set()
    const splitting=new Map()
    return async (req,res,next)=>{
        if(!req.url.startsWith(prefix))return next()
        res.setHeader('Cache-Control','no-store')
        res.setHeader('Cross-Origin-Resource-Policy','same-origin')
        res.setHeader('X-Content-Type-Options','nosniff')
        const json=(status,obj)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
        const host=req.headers.host||'',origin=req.headers.origin
        if(!/^(?:localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)||(origin&&origin!=='http://'+host&&origin!=='https://'+host)||
            !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
            req.headers.forwarded||req.headers['x-forwarded-for']||req.headers['x-forwarded-host'])
            return json(403,{error:'只允许本机同源请求。'})
        const route=req.url.slice(prefix.length).split('?')[0]
        // The personal gateway can rewrite Host and Origin as loopback. Its
        // header allowlist deliberately does not relay this direct-client header.
        const direct=req.headers['x-flowtu-local-stems']==='1'&&['status','separate','generate','stem-progress'].includes(route)
        const personal={secret:req.flowtuKeys?.mureka,sessionOnly:!direct}
        const localAllowed=direct||!!personal.secret
        const providers=localAllowed&&localStems?.configured(personal)?{...extensions,separate:localStems}:extensions
        const ctx={secret:req.flowtuKeys?.lyria,session:req.flowtuSessionId}
        const session=ctx.session??'local'
        // Only transient progress counters cross this boundary, never task URLs or audio.
        const requestId=req.headers['x-flowtu-stem-id']
        const progressId=direct&&typeof requestId==='string'&&/^[a-f0-9-]{36}$/.test(requestId)?session+'_'+requestId:null
        if(req.method==='GET'&&route==='stem-progress'&&progressId)
            return json(200,splitting.get(progressId)??{phase:'idle'})
        if(req.method==='GET'&&route==='status'){
            const capabilities=[...new Set([...primary.capabilities,...Object.keys(providers).filter(op=>providers[op].configured(providers[op]===localStems?personal:undefined))])]
            const recipients=Object.fromEntries(Object.entries(providers).map(([id,p])=>[id,p.recipient]))
            const adapter=providers.separate??primary
            const separation={
                provider:adapter.name??'External',model:adapter.model??'separate',
                recipient:adapter.recipient,configured:adapter.capabilities.includes('separate')&&adapter.configured(adapter===primary?ctx:adapter===localStems?personal:undefined),
                instrumentalOnly:!!adapter.instrumentalOnly,oneStemPerRequest:adapter.name!=='Mureka',
                instruments:adapter.instruments??instruments,maxBytes
            }
            const music=localAllowed?{configured:mureka.configured(personal),model:mureka.model,capabilities:mureka.capabilities}:undefined
            return json(200,{recipients,separation,mureka:music,projectOriginals:true,configured:primary.configured(ctx),provider:primary.name,model:primary.model,capabilities,reserved:reserved.filter(op=>!capabilities.includes(op))})
        }
        if(req.method!=='POST'||!['generate',...supported].includes(route))return json(404,{error:'未找到音乐操作。'})
        if(!origin)return json(403,{error:'缺少同源标识。'})
        if(busy.has(session))return json(409,{error:'已有音乐任务正在运行。'})
        busy.add(session)
        const controller=new AbortController()
        let timeout=setTimeout(()=>controller.abort(),route==='separate'&&providers.separate?.name==='Mureka'?1800000:320000)
        res.on('close',()=>{if(!res.writableEnded)controller.abort()})
        try{
            const body=await readBody(req,ctx)
            if(!body||typeof body!=='object'||Array.isArray(body))throw fail(400,'请提供音乐参数。')
            if(route!=='generate'){
                if(body.kind!==undefined&&body.kind!==route)throw fail(400,'操作与接口不匹配。')
                body.kind=route
            }
            if(typeof body.kind!=='string')throw fail(400,'请选择音乐操作。')
            if(body.kind==='stem'&&body.provider!=='Mureka'&&(body.reference||body.parent)){
                clearTimeout(timeout)
                timeout=setTimeout(()=>controller.abort(),540000)
            }
            // Session-bound signed edits must stay with their issuer. Never downgrade
            // a stale batch request into individual Lyria calls or send it elsewhere.
            const nativeStem=body.kind==='separate'&&(
                body.parent&&(body.provider===undefined||body.provider===primary.name)||
                providers.separate?.name==='Mureka'&&body.provider==='Lyria'&&body.instrumentalReference===true&&body.reference&&
                    typeof body.instrument==='string'&&body.instruments==null)
            const useMureka=body.provider==='Mureka'&&body.kind!=='separate'
            if(useMureka){
                if(route!=='generate'||!localAllowed||!mureka.configured(personal))throw fail(409,'请先在模型与账号中配置 Mureka。')
                clearTimeout(timeout)
                timeout=setTimeout(()=>controller.abort(),900000)
            }else if(body.kind!=='separate'&&body.provider!=null&&body.provider!==primary.name)
                throw fail(400,'音乐服务不匹配，请重新选择。')
            const adapter=useMureka?mureka:!nativeStem&&Object.hasOwn(providers,body.kind)?providers[body.kind]:primary
            if(body.kind==='separate'&&body.provider!==undefined&&body.provider!==(adapter.name??'External'))
                throw fail(409,'分轨服务已变化，请重新选择音源并确认。')
            if(body.kind==='separate'&&body.instruments!=null&&adapter.name!=='Mureka')
                throw fail(400,'批量分轨仅可用于本机 Mureka 服务。')
            if(!adapter.capabilities.includes(body.kind))throw fail(501,'此操作已预留服务接口，尚未接入。')
            if(adapter!==primary&&(body.parent||body.history&&body.history!=='off'))throw fail(400,'外部分轨服务不能读取 Lyria 续编版本。')
            const progress=(adapter===localStems||useMureka)&&progressId?state=>splitting.set(progressId,state):undefined
            const result=await adapter.generate(body,controller.signal,adapter===primary?ctx:progress,adapter===localStems||useMureka?personal:undefined)
            if(result.stems){
                const response=new Response(result.stems)
                if(adapter===localStems&&Array.isArray(result.available)){
                    res.setHeader('X-FlowTU-Stems-Available',result.available.filter(name=>adapter.instruments.includes(name)).join(','))
                    res.setHeader('X-FlowTU-Stems-Cache',result.cached?'hit':'miss')
                }
                res.writeHead(200,{'content-type':response.headers.get('content-type')})
                await pipeline(Readable.fromWeb(response.body),res,{signal:controller.signal})
                return
            }
            if(result.version&&adapter===primary)res.setHeader('X-Flowtu-Version',result.version)
            if(result.jobId)return json(202,{jobId:result.jobId})
            const {mime,bytes}=result
            const wantsText=(adapter===primary||useMureka)&&result.songInfo&&req.headers['x-flowtu-song-info']==='1'
            if((result.asset&&adapter===primary||wantsText)&&!res.destroyed){
                const form=new FormData()
                form.set('audio',new Blob([bytes],{type:mime}),'audio')
                if(adapter===primary&&result.asset)form.set('asset',new Blob([result.asset]),'part')
                if(result.songInfo)form.set('songInfo',JSON.stringify(result.songInfo))
                const response=new Response(form)
                res.writeHead(200,{'content-type':response.headers.get('content-type'),'cache-control':'no-store'})
                await pipeline(Readable.fromWeb(response.body),res,{signal:controller.signal})
                return
            }
            if(!res.destroyed){res.writeHead(200,{'content-type':mime,'content-length':bytes.length});res.end(bytes)}
        }catch(err){
            if(!res.destroyed&&!res.headersSent){
                const status=controller.signal.aborted?504:err.status||502
                const missing=direct&&status===422&&Array.isArray(err.available)
                json(status,{error:err.status?err.message:status===504?'生成超时。请先核对用量再重试。':'连接生成服务失败，请检查网络。',
                    ...missing?{available:err.available.filter(name=>localStems.instruments.includes(name)),cached:!!err.cached}:{}})
            }
        }finally{clearTimeout(timeout);busy.delete(session);if(progressId)splitting.delete(progressId)}
    }
}
export function musicPlugin(){
    // This credential is only available to the loopback Vite plugin. Neither
    // musicMiddleware() nor any public/guest server loads owner credentials here.
    const install=server=>{
        const providers=musicExtensions()
        const local=createMurekaSeparator(readMurekaKey)
        server.middlewares.use(musicMiddleware(lyriaProvider,providers,local,createMurekaMusic(readMurekaKey)))
    }
    return {name:'flowtu-music',configureServer:install,configurePreviewServer:install}
}
